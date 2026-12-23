// Package replay works out a finished creature: its base with its steps applied
// in order (521-architect docs/architecture/monster-lab.md §2). Template steps go
// to the rules API, bonus and set to 521-engine. It can't apply the others yet.
//
// While it's replayed, every list item in the creature has a lab_id, which later
// steps target it by. The finished block has none.
package replay

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"log/slog"

	"github.com/521studios/monster-lab/internal/engine"
	"github.com/521studios/monster-lab/internal/lab"
)

// version is part of every key. Raise it when a replay would come out
// differently, and stored results are worked out again as they're read.
const version = 2

const maxCached = 200 // states, up to about 270 KB each

const (
	down        = "the rules service couldn't be reached"
	notTried    = "waiting for the rules service"
	unsupported = "this kind of step can't be applied yet"
	noCreature  = "there is no creature to apply it to yet"
	broke       = "the Lab had a problem with it"
)

// Row is one step with the creature before and after it, for the change stack.
type Row struct {
	lab.Result
	Before  json.RawMessage `json:"before"`
	After   json.RawMessage `json:"after"`
	Patches json.RawMessage `json:"patches"`
}

type state struct{ creature, patches json.RawMessage }

type Replayer struct {
	rules *Rules
	// cache holds states by the hash of everything that led to them. Whoever has
	// received the map owns it.
	cache chan map[string]state
}

func New(rules *Rules) *Replayer {
	r := &Replayer{rules: rules, cache: make(chan map[string]state, 1)}
	r.cache <- map[string]state{}
	return r
}

// Key identifies a creature's base and steps. A stored result is current when it
// has the creature's key.
func Key(c *lab.Creature) string {
	b, _ := json.Marshal([]any{version, c.Base, c.Steps}) // can't fail: params were checked on the way in
	return hash(string(b))
}

// Run replays c and returns the result. ctx limits how long it may take. If the rules service can't be reached,
// done is false and only Results and Error are set.
func (r *Replayer) Run(ctx context.Context, c *lab.Creature) (f lab.Finished, done bool) {
	f, _, done = r.run(ctx, c, len(c.Steps))
	return f, done
}

// Row replays c up to and including step i.
func (r *Replayer) Row(ctx context.Context, c *lab.Creature, i int) (row Row, done bool) {
	f, row, done := r.run(ctx, c, i+1)
	row.Result = f.Results[i]
	return row, done
}

func (r *Replayer) run(ctx context.Context, c *lab.Creature, n int) (f lab.Finished, last Row, done bool) {
	f.Results = []lab.Result{}
	done = true
	var doc json.RawMessage
	key := ""
	if c.Base != nil {
		key = hash("base", c.Base.GameID, c.Base.Version)
		s, err := r.cached(key, func() (state, error) {
			d, err := r.rules.Creature(ctx, *c.Base)
			if err != nil {
				return state{}, err
			}
			d, err = tag(ctx, d, "base")
			return state{creature: d}, err
		})
		var no Refused
		switch {
		case errors.As(err, &no):
			f.Error, f.Retry = "the published creature this starts from: "+no.Reason, no.Again
		case err != nil:
			slog.Error("replay: base", "creature", c.ID, "err", err)
			f.Error, done = down, false
		}
		doc = s.creature
	}
	for _, s := range c.Steps[:n] {
		res := lab.Result{Step: s.ID}
		last = Row{Before: doc}
		switch {
		case !s.On:
			res.Status = lab.Off
		case !done:
			res.Status, res.Reason = lab.Pending, notTried
		case s.Kind != "template" && s.Kind != "bonus" && s.Kind != "set":
			res.Status, res.Reason = lab.Failed, unsupported
		case doc == nil:
			res.Status, res.Reason = lab.Waiting, noCreature
		default:
			next := hash(key, s.Kind, s.ID, string(s.Params)) // its id is in the lab_ids it adds
			before := doc
			st, err := r.cached(next, func() (state, error) {
				if s.Kind != "template" {
					return apply(ctx, before, s)
				}
				after, patches, err := r.rules.Apply(ctx, before, s.Params)
				if err != nil {
					return state{}, err
				}
				after, err = tag(ctx, after, s.ID)
				return state{after, patches}, err
			})
			var no Refused
			switch {
			case err == nil:
				res.Status, doc, key, last.Patches = lab.Applied, st.creature, next, st.patches
			case errors.As(err, &no):
				res.Status, res.Reason = lab.Failed, no.Reason
				if no.Waits {
					res.Status = lab.Waiting
				}
				f.Retry = f.Retry || no.Again
			default:
				slog.Error("replay: step", "creature", c.ID, "step", s.ID, "err", err)
				res.Status, res.Reason, done = lab.Pending, down, false
				f.Error = down
			}
		}
		last.After = doc
		f.Results = append(f.Results, res)
	}
	if done {
		if doc != nil {
			var err error
			if doc, err = engine.UntagItems(ctx, doc); err != nil {
				slog.Error("replay: untag", "creature", c.ID, "err", err)
				f.Error, done = down, false
				return f, last, done
			}
		}
		f.Key, f.JSON, f.Level = Key(c), doc, level(doc)
	}
	return f, last, done
}

func tag(ctx context.Context, doc json.RawMessage, origin string) (json.RawMessage, error) {
	doc, err := engine.TagItems(ctx, doc, origin)
	return doc, ours(ctx, err)
}

// apply applies a bonus or set step.
func apply(ctx context.Context, doc json.RawMessage, s lab.Step) (state, error) {
	step, err := json.Marshal(s)
	if err != nil {
		return state{}, err
	}
	a, err := engine.ApplyStep(ctx, doc, step)
	switch {
	case err != nil:
		return state{}, ours(ctx, err)
	case a.Status != lab.Applied:
		return state{}, Refused{Reason: a.Reason, Waits: a.Status == lab.Waiting}
	case !isCreature(a.Creature):
		return state{}, Refused{Reason: "it would leave no stat block"}
	}
	return state{a.Creature, a.Patches}, nil
}

// ours turns an engine error into a refusal, so one step that breaks it doesn't
// stop the rest. Running out of time stays an error.
func ours(ctx context.Context, err error) error {
	if err == nil || ctx.Err() != nil {
		return err
	}
	slog.Error("replay: engine", "err", err)
	return Refused{Reason: broke}
}

// cached returns the state at key, or makes and keeps it.
func (r *Replayer) cached(key string, make func() (state, error)) (state, error) {
	m := <-r.cache
	s, ok := m[key]
	r.cache <- m
	if ok {
		return s, nil
	}
	s, err := make()
	if err != nil {
		return s, err
	}
	m = <-r.cache
	if len(m) >= maxCached {
		clear(m) // ponytail: starts over when full; keep the recent ones if hit rate matters
	}
	m[key] = s
	r.cache <- m
	return s, nil
}

// level is the block's level (§3): templates change it as they're applied.
func level(doc json.RawMessage) *int {
	var c struct {
		StatBlock struct {
			CreatureType struct {
				Level *int `json:"level"`
			} `json:"creature_type"`
		} `json:"stat_block"`
	}
	_ = json.Unmarshal(doc, &c)
	return c.StatBlock.CreatureType.Level
}

func hash(parts ...string) string {
	b, _ := json.Marshal(parts) // can't fail; keeps the parts apart
	sum := sha256.Sum256(b)
	return hex.EncodeToString(sum[:])
}
