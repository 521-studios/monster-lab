package store

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"

	"github.com/521studios/monster-lab/internal/lab"
)

// PersonCreature is one creature with everything kept about it.
type PersonCreature struct {
	lab.Creature
	Block   json.RawMessage `json:"json"` // the finished stat block
	Reports []Report        `json:"reports"`
}

// Person returns everything the table holds of one person: their creatures, shared and
// hidden ones too, and the reports about those (cmd/forget). Nothing else names them:
// a report doesn't say who sent it. A new kind of row that does must be found here.
func (s *Store) Person(ctx context.Context, sub string) ([]PersonCreature, error) {
	if sub == "" {
		return nil, errors.New("store: no sub")
	}
	list, err := s.List(ctx, sub)
	if err != nil {
		return nil, err
	}
	all := []PersonCreature{}
	for _, sum := range list {
		c, err := s.Get(ctx, sub, sum.ID)
		if err != nil {
			return nil, fmt.Errorf("creature %s: %w", sum.ID, err)
		}
		about, err := s.reports(ctx, creaturePrefix+c.ID+"#")
		if err != nil {
			return nil, err
		}
		all = append(all, PersonCreature{c, c.Finished.JSON, about})
	}
	return all, nil
}
