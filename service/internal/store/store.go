// Package store keeps creatures in one DynamoDB table (521-architect
// docs/architecture/monster-lab.md §5). Each creature is two rows, always
// written together, and one more while it's shared or hidden:
//
//	LABCREATURE#<id> / CREATURE              the creature, and its finished block gzipped
//	LAB#<sub>        / LABCREATURE#<id>      its row in the owner's list
//	LABSHARED        / LABCREATURE#<id>      its row in the community's list
//	LABHIDDEN        / LABCREATURE#<id>      the same, once a moderator has hidden it
//	LABREPORTS       / LABCREATURE#<id>#<n>  one report about it, n from 00 to 19
//
// And, until its ttl, THROTTLE#ip#<ip> / W#<window>: the replays an address has asked for.
package store

import (
	"bytes"
	"compress/gzip"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"slices"
	"strconv"
	"time"

	"github.com/521studios/monster-lab/internal/lab"
	"github.com/521studios/monster-lab/internal/ulid"
	"github.com/aws/aws-sdk-go-v2/aws"
	"github.com/aws/aws-sdk-go-v2/service/dynamodb"
	"github.com/aws/aws-sdk-go-v2/service/dynamodb/types"
)

var (
	// ErrNotFound: no such creature, or it is someone else's.
	ErrNotFound = errors.New("creature not found")
	// ErrBusy: other writes to the creature kept winning.
	ErrBusy = errors.New("creature is being changed by another request")
	// ErrTooBig: the creature would pass DynamoDB's 400 KB item limit.
	ErrTooBig = errors.New("creature is too big")
)

const (
	maxPayload = 380_000
	attempts   = 5
)

// DynamoAPI is the part of the DynamoDB client the store uses, so tests can
// inject a fake.
type DynamoAPI interface {
	GetItem(context.Context, *dynamodb.GetItemInput, ...func(*dynamodb.Options)) (*dynamodb.GetItemOutput, error)
	Query(context.Context, *dynamodb.QueryInput, ...func(*dynamodb.Options)) (*dynamodb.QueryOutput, error)
	TransactWriteItems(context.Context, *dynamodb.TransactWriteItemsInput, ...func(*dynamodb.Options)) (*dynamodb.TransactWriteItemsOutput, error)
	UpdateItem(context.Context, *dynamodb.UpdateItemInput, ...func(*dynamodb.Options)) (*dynamodb.UpdateItemOutput, error)
}

type Store struct {
	db    DynamoAPI
	table string
}

func New(db DynamoAPI, table string) *Store { return &Store{db: db, table: table} }

type row = map[string]types.AttributeValue

func str(s string) types.AttributeValue { return &types.AttributeValueMemberS{Value: s} }
func num(n int) types.AttributeValue {
	return &types.AttributeValueMemberN{Value: strconv.Itoa(n)}
}

const creaturePrefix = "LABCREATURE#"

func creatureKey(id string) row { return row{"pk": str(creaturePrefix + id), "sk": str("CREATURE")} }
func listKey(sub, id string) row {
	return row{"pk": str("LAB#" + sub), "sk": str(creaturePrefix + id)}
}

func (s *Store) Create(ctx context.Context, c lab.Creature) (lab.Creature, error) {
	c.Updated = now()
	err := s.put(ctx, &c, 0)
	return c, err
}

func (s *Store) Get(ctx context.Context, owner, id string) (lab.Creature, error) {
	c, _, err := s.owned(ctx, owner, id)
	return c, err
}

// Find gets a creature whoever owns it: the caller decides who may see it.
func (s *Store) Find(ctx context.Context, id string) (lab.Creature, error) {
	c, _, err := s.get(ctx, id)
	return c, err
}

// List returns the owner's creatures, last changed first.
func (s *Store) List(ctx context.Context, owner string) ([]lab.Summary, error) {
	return s.list(ctx, "LAB#"+owner)
}

// Community returns the shared creatures, last changed first.
// ponytail: one partition, read whole each time; an index when it reaches thousands.
func (s *Store) Community(ctx context.Context) ([]lab.Summary, error) { return s.list(ctx, shared) }

// Hidden returns the creatures a moderator has hidden.
func (s *Store) Hidden(ctx context.Context) ([]lab.Summary, error) { return s.list(ctx, hidden) }

func (s *Store) list(ctx context.Context, pk string) ([]lab.Summary, error) {
	list := []lab.Summary{}
	err := s.query(ctx, pk, creaturePrefix, func(it row) error {
		var sum lab.Summary
		if err := decode(it, &sum); err != nil {
			return err
		}
		if sum.Behind = it["block"] == nil; sum.Behind {
			sum.Traits = []string{}
		}
		list = append(list, sum)
		return nil
	})
	slices.SortFunc(list, func(a, b lab.Summary) int { return b.Updated.Compare(a.Updated) })
	return list, err
}

// query calls each with every row of pk whose sk starts with prefix, in sk order.
func (s *Store) query(ctx context.Context, pk, prefix string, each func(row) error) error {
	pages := dynamodb.NewQueryPaginator(s.db, &dynamodb.QueryInput{
		TableName:                 &s.table,
		ConsistentRead:            aws.Bool(true),
		KeyConditionExpression:    aws.String("pk = :pk AND begins_with(sk, :sk)"),
		ExpressionAttributeValues: row{":pk": str(pk), ":sk": str(prefix)},
	})
	for pages.HasMorePages() {
		page, err := pages.NextPage(ctx)
		if err != nil {
			return err
		}
		for _, it := range page.Items {
			if err := each(it); err != nil {
				return fmt.Errorf("list row %s: %w", it["sk"].(*types.AttributeValueMemberS).Value, err)
			}
		}
	}
	return nil
}

// Update applies change to the stored creature and saves it. If another write
// lands in between, change runs again on the newer creature, so neither is lost.
// An error from change is returned as it is, with nothing written.
func (s *Store) Update(ctx context.Context, owner, id string, change func(*lab.Creature) error) (lab.Creature, error) {
	return s.Refresh(ctx, owner, id, func(c *lab.Creature) error {
		c.Updated = now()
		return change(c)
	})
}

// Refresh is Update for what isn't the owner's change: Updated stays as it is.
func (s *Store) Refresh(ctx context.Context, owner, id string, change func(*lab.Creature) error) (lab.Creature, error) {
	return s.change(ctx, id, func(c *lab.Creature) error {
		if c.Owner != owner {
			return ErrNotFound
		}
		return change(c)
	})
}

func (s *Store) change(ctx context.Context, id string, change func(*lab.Creature) error) (lab.Creature, error) {
	var c lab.Creature
	err := retry(ctx, func() (err error) {
		var rev int
		if c, rev, err = s.get(ctx, id); err != nil {
			return err
		}
		if err := change(&c); err != nil {
			return err
		}
		return s.put(ctx, &c, rev)
	})
	return c, err
}

func (s *Store) Delete(ctx context.Context, owner, id string) error {
	return retry(ctx, func() error {
		if _, _, err := s.owned(ctx, owner, id); err != nil {
			return err
		}
		items := []types.TransactWriteItem{
			{Delete: &types.Delete{TableName: &s.table, Key: creatureKey(id), ConditionExpression: aws.String("attribute_exists(pk)")}},
			s.drop(listKey(owner, id)), s.drop(sharedKey(shared, id)), s.drop(sharedKey(hidden, id)),
		}
		for slot := range maxReports { // unread, so one that lands meanwhile goes too
			items = append(items, s.drop(slotKey(id, slot)))
		}
		return s.write(ctx, items...)
	})
}

func (s *Store) drop(key row) types.TransactWriteItem {
	return types.TransactWriteItem{Delete: &types.Delete{TableName: &s.table, Key: key}}
}

func (s *Store) owned(ctx context.Context, owner, id string) (lab.Creature, int, error) {
	c, rev, err := s.get(ctx, id)
	if err == nil && c.Owner != owner {
		return lab.Creature{}, 0, ErrNotFound
	}
	return c, rev, err
}

func (s *Store) get(ctx context.Context, id string) (c lab.Creature, rev int, err error) {
	if !ulid.Valid(id) { // DynamoDB refuses a very long key
		return c, 0, ErrNotFound
	}
	out, err := s.db.GetItem(ctx, &dynamodb.GetItemInput{TableName: &s.table, Key: creatureKey(id), ConsistentRead: aws.Bool(true)})
	if err != nil {
		return c, 0, err
	}
	if out.Item == nil {
		return c, 0, ErrNotFound
	}
	if err := decode(out.Item, &c); err != nil {
		return c, 0, err
	}
	if b, ok := out.Item["finished"].(*types.AttributeValueMemberB); ok {
		if c.Finished, err = unpack(b.Value); err != nil {
			return c, 0, fmt.Errorf("store: finished block: %w", err)
		}
	}
	n, ok := out.Item["rev"].(*types.AttributeValueMemberN)
	if !ok {
		return c, 0, errors.New("store: row has no rev")
	}
	rev, err = strconv.Atoi(n.Value)
	return c, rev, err
}

// put writes the creature's rows if the creature is still at rev (0 = it doesn't exist).
func (s *Store) put(ctx context.Context, c *lab.Creature, rev int) error {
	full, err := json.Marshal(c)
	if err != nil {
		return fmt.Errorf("store: encode: %w", err)
	}
	finished, err := pack(c.Finished)
	if err != nil {
		return fmt.Errorf("store: encode: %w", err)
	}
	if len(full)+len(finished) > maxPayload {
		return ErrTooBig
	}
	sum, err := json.Marshal(c.Summary())
	if err != nil {
		return fmt.Errorf("store: encode: %w", err)
	}
	creature := &types.Put{TableName: &s.table, Item: creatureKey(c.ID), ConditionExpression: aws.String("attribute_not_exists(pk)")}
	creature.Item["payload"], creature.Item["rev"] = str(string(full)), num(rev+1)
	creature.Item["finished"] = &types.AttributeValueMemberB{Value: finished}
	if rev > 0 {
		creature.ConditionExpression = aws.String("rev = :rev")
		creature.ExpressionAttributeValues = row{":rev": num(rev)}
	}
	listing := &types.Put{TableName: &s.table, Item: listKey(c.Owner, c.ID)}
	listing.Item["payload"] = str(string(sum))
	listing.Item["block"] = num(1) // the payload has the block's level, traits and size
	items := []types.TransactWriteItem{{Put: creature}, {Put: listing}}
	if c.Share != nil {
		sum, err := json.Marshal(c.Listing())
		if err != nil {
			return fmt.Errorf("store: encode: %w", err)
		}
		for pk, on := range map[string]bool{shared: c.Listed(), hidden: c.Share.Hidden} {
			item := s.drop(sharedKey(pk, c.ID))
			if on {
				r := sharedKey(pk, c.ID)
				r["payload"], r["block"] = str(string(sum)), num(1)
				item = types.TransactWriteItem{Put: &types.Put{TableName: &s.table, Item: r}}
			}
			items = append(items, item)
		}
	}
	return s.write(ctx, items...)
}

// write runs one transaction, returning ErrBusy if it lost to another write.
func (s *Store) write(ctx context.Context, items ...types.TransactWriteItem) error {
	_, err := s.db.TransactWriteItems(ctx, &dynamodb.TransactWriteItemsInput{TransactItems: items})
	var canceled *types.TransactionCanceledException
	if errors.As(err, &canceled) {
		for _, r := range canceled.CancellationReasons {
			if code := aws.ToString(r.Code); code == "ConditionalCheckFailed" || code == "TransactionConflict" {
				return ErrBusy
			}
		}
	}
	return err
}

// retry runs f again while it returns ErrBusy, a few times.
func retry(ctx context.Context, f func() error) error {
	for i := 1; ; i++ {
		err := f()
		if !errors.Is(err, ErrBusy) || i == attempts {
			return err
		}
		select {
		case <-time.After(time.Duration(i) * 20 * time.Millisecond):
		case <-ctx.Done():
			return ctx.Err()
		}
	}
}

func decode(item row, v any) error {
	p, ok := item["payload"].(*types.AttributeValueMemberS)
	if !ok {
		return errors.New("store: row has no payload")
	}
	if err := json.Unmarshal([]byte(p.Value), v); err != nil {
		return fmt.Errorf("store: decode: %w", err)
	}
	return nil
}

func now() time.Time { return time.Now().UTC().Truncate(time.Millisecond) }

func pack(f lab.Finished) ([]byte, error) {
	var b bytes.Buffer
	z := gzip.NewWriter(&b)
	if err := json.NewEncoder(z).Encode(f); err != nil {
		return nil, err
	}
	err := z.Close()
	return b.Bytes(), err
}

func unpack(b []byte) (f lab.Finished, err error) {
	z, err := gzip.NewReader(bytes.NewReader(b))
	if err != nil {
		return f, err
	}
	return f, json.NewDecoder(z).Decode(&f)
}
