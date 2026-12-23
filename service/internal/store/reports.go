package store

import (
	"cmp"
	"context"
	"encoding/json"
	"fmt"
	"slices"
	"strconv"
	"strings"
	"time"

	"github.com/521studios/monster-lab/internal/lab"
	"github.com/521studios/monster-lab/internal/ulid"
	"github.com/aws/aws-sdk-go-v2/aws"
	"github.com/aws/aws-sdk-go-v2/service/dynamodb/types"
)

const (
	shared  = "LABSHARED"
	hidden  = "LABHIDDEN"
	reports = "LABREPORTS"

	// maxReports is how many reports a creature keeps. Anyone can send one without
	// signing in, and past this many another says nothing new.
	maxReports = 20
)

func sharedKey(pk, id string) row { return row{"pk": str(pk), "sk": str(creaturePrefix + id)} }

// slotKey is where one of a creature's reports is kept. A fixed number of slots
// holds the limit however many reports come at once, and lets Delete name them all.
func slotKey(id string, slot int) row {
	return row{"pk": str(reports), "sk": str(fmt.Sprintf("%s%s#%02d", creaturePrefix, id, slot))}
}

// Report is why someone thinks a shared creature should be hidden.
type Report struct {
	ID       string    `json:"id"`
	Creature string    `json:"creature"`
	Reason   string    `json:"reason"`
	At       time.Time `json:"at"`

	slot int
}

// Report keeps a report on a creature anyone can find, unless it has maxReports
// already.
func (s *Store) Report(ctx context.Context, creature, reason string) error {
	b, err := json.Marshal(Report{ID: ulid.New(), Creature: creature, Reason: reason, At: now()})
	if err != nil {
		return fmt.Errorf("store: encode: %w", err)
	}
	return retry(ctx, func() error {
		if c, _, err := s.get(ctx, creature); err != nil {
			return err
		} else if !c.Listed() {
			return ErrNotFound
		}
		have, err := s.reports(ctx, creaturePrefix+creature+"#")
		if err != nil {
			return err
		}
		slot := 0
		for slot < maxReports && slices.ContainsFunc(have, func(r Report) bool { return r.slot == slot }) {
			slot++
		}
		if slot == maxReports {
			return nil
		}
		item := slotKey(creature, slot)
		item["payload"] = str(string(b))
		return s.write(ctx,
			types.TransactWriteItem{ConditionCheck: &types.ConditionCheck{TableName: &s.table, Key: sharedKey(shared, creature), ConditionExpression: aws.String("attribute_exists(pk)")}},
			types.TransactWriteItem{Put: &types.Put{TableName: &s.table, Item: item, ConditionExpression: aws.String("attribute_not_exists(pk)")}})
	})
}

// Reports returns every report, oldest first for each creature.
func (s *Store) Reports(ctx context.Context) ([]Report, error) { return s.reports(ctx, creaturePrefix) }

func (s *Store) reports(ctx context.Context, prefix string) ([]Report, error) {
	list := []Report{}
	err := s.query(ctx, reports, prefix, func(it row) error {
		var r Report
		if err := decode(it, &r); err != nil {
			return err
		}
		sk := it["sk"].(*types.AttributeValueMemberS).Value
		slot, err := strconv.Atoi(sk[strings.LastIndex(sk, "#")+1:])
		r.slot = slot
		list = append(list, r)
		return err
	})
	slices.SortStableFunc(list, func(a, b Report) int {
		return cmp.Or(cmp.Compare(a.Creature, b.Creature), a.At.Compare(b.At))
	})
	return list, err
}

// Dismiss deletes one report. It's fine if it's gone already.
func (s *Store) Dismiss(ctx context.Context, creature, report string) error {
	if !ulid.Valid(creature) { // DynamoDB refuses a very long key
		return ErrNotFound
	}
	have, err := s.reports(ctx, creaturePrefix+creature+"#")
	if err != nil {
		return err
	}
	for _, r := range have {
		if r.ID == report {
			return s.write(ctx, s.drop(slotKey(creature, r.slot)))
		}
	}
	return nil
}

// Hide takes a creature that was shared out of the community, or lets it back in.
func (s *Store) Hide(ctx context.Context, id string, hide bool) error {
	_, err := s.change(ctx, id, func(c *lab.Creature) error {
		if c.Share == nil {
			return ErrNotFound
		}
		share := *c.Share
		share.Hidden = hide
		c.Share = &share
		return nil
	})
	return err
}
