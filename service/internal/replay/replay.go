// Package replay works out a finished creature: its base with its steps applied
// in order (521-architect docs/architecture/monster-lab.md §2). Template steps go
// to the rules API. The other kinds wait for 521-engine to be able to apply them.
package replay

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"log/slog"
	"time"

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
		case s.Kind != "template":
			res.Status, res.Reason = lab.Failed, unsupported
		case doc == nil:
			res.Status, res.Reason = lab.Waiting, noCreature
		default:
			next := hash(key, string(s.Params))
			before := doc
			st, err := r.cached(next, func() (state, error) {
				after, patches, err := r.rules.Apply(ctx, before, s.Params)
				return state{after, patches}, err
			})
			var no Refused
			switch {
			case err == nil:
				res.Status, doc, key, last.Patches = lab.Applied, st.creature, next, st.patches
			case errors.As(err, &no):
				res.Status, res.Reason = lab.Failed, no.Reason
				f.Retry = f.Retry || no.Again
			default:
				slog.Error("replay: template", "creature", c.ID, "step", s.ID, "err", err)
				res.Status, res.Reason, done = lab.Pending, down, false
				f.Error = down
			}
		}
		last.After = doc
		f.Results = append(f.Results, res)
	}
	if done {
		f.Key, f.JSON, f.Level = Key(c), doc, level(doc)
		var err error
		if f.Reads, err = readLevel(ctx, doc); err != nil {
			slog.Error("replay: read level", "creature", c.ID, "err", err)
			f.Retry = true
		}
	}
	return f, last, done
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

// readLevel is the level the block's numbers read as (§3). It's advice, so a block
// it can't be worked out for is still good, and it's tried again on the next read.
func readLevel(ctx context.Context, doc json.RawMessage) (*int, error) {
	if doc == nil {
		return nil, nil
	}
	// Its own time: the rules service may have used up the request's.
	ctx, cancel := context.WithTimeout(context.WithoutCancel(ctx), 2*time.Second)
	defer cancel()
	return engine.ReadLevel(ctx, doc)
}

func hash(parts ...string) string {
	b, _ := json.Marshal(parts) // can't fail; keeps the parts apart
	sum := sha256.Sum256(b)
	return hex.EncodeToString(sum[:])
}
