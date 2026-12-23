package store

import (
	"context"
	"encoding/json"
	"fmt"
	"time"

	"github.com/521studios/monster-lab/internal/lab"
	"github.com/521studios/monster-lab/internal/ulid"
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
func reportKey(id, report string) row {
	return row{"pk": str(reports), "sk": str(creaturePrefix + id + "#" + report)}
}

// Report is why someone thinks a shared creature should be hidden.
type Report struct {
	ID       string    `json:"id"`
	Creature string    `json:"creature"`
	Reason   string    `json:"reason"`
	At       time.Time `json:"at"`
}

// Report keeps a report, unless the creature has maxReports already.
func (s *Store) Report(ctx context.Context, creature, reason string) error {
	have, err := s.reports(ctx, creaturePrefix+creature+"#")
	if err != nil || len(have) >= maxReports {
		return err
	}
	r := Report{ulid.New(), creature, reason, now()}
	b, err := json.Marshal(r)
	if err != nil {
		return fmt.Errorf("store: encode: %w", err)
	}
	item := reportKey(creature, r.ID)
	item["payload"] = str(string(b))
	return s.write(ctx, types.TransactWriteItem{Put: &types.Put{TableName: &s.table, Item: item}})
}

// Reports returns every report, oldest first for each creature.
func (s *Store) Reports(ctx context.Context) ([]Report, error) { return s.reports(ctx, creaturePrefix) }

func (s *Store) reports(ctx context.Context, prefix string) ([]Report, error) {
	list := []Report{}
	err := s.query(ctx, reports, prefix, func(it row) error {
		var r Report
		err := decode(it, &r)
		list = append(list, r)
		return err
	})
	return list, err
}

// Dismiss deletes one report. It's fine if it's gone already.
func (s *Store) Dismiss(ctx context.Context, creature, report string) error {
	if !ulid.Valid(creature) || !ulid.Valid(report) {
		return ErrNotFound
	}
	return s.write(ctx, s.drop(reportKey(creature, report)))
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
