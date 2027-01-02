// Package replay works out a finished creature: its base with its steps applied
// in order (521-architect docs/architecture/monster-lab.md §2). Template steps go
// to the rules API and every other kind to 521-engine.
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

// version is part of every key, as is engine.Sum. Raise it when a change here, not in
// the engine, makes a replay come out differently: stored results are worked out again as they're read.
const version = 14

const maxCached = 200 // states, up to about 270 KB each

const (
	down       = "the rules service couldn't be reached"
	notTried   = "not tried yet"
	noCreature = "there is no creature to apply it to yet"
	broke      = "the Lab had a problem with it"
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
	// cache holds states by the hash of everything that led to them: both ids of an entry, as either can have found it. Whoever has
	// received the map owns it.
	cache chan map[string]state
	watch *watch // of the rules data and code, during a run
}

func New(rules *Rules) *Replayer {
	r := &Replayer{rules: rules, cache: make(chan map[string]state, 1)}
	r.cache <- map[string]state{}
	return r
}

// Key identifies a creature's base and steps, but not a custom base: those creatures aren't stored. A stored result is current when it
// has the creature's key, and was made from the rules data now served (Current).
func Key(c *lab.Creature) string {
	b, _ := json.Marshal([]any{version, engine.Sum, c.Base, c.Steps}) // can't fail: params were checked on the way in
	return hash(string(b))
}

// Current reports whether c's stored result is what a replay would give now.
func (r *Replayer) Current(ctx context.Context, c *lab.Creature) bool {
	if c.Finished.Key != Key(c) || c.Finished.Retry {
		return false
	}
	build := r.rules.Build(ctx)
	return build == "" || build == c.Finished.Data
}

// Run replays c and returns the result. ctx limits how long it may take. If the rules service can't be reached,
// done is false and only Results and Error are set.
func (r *Replayer) Run(ctx context.Context, c *lab.Creature) (f lab.Finished, done bool) {
	r, ctx = r.begin(ctx)
	f, _, done = r.run(ctx, c, len(c.Steps))
	if !done || f.JSON == nil {
		return f, done
	}
	doc, err := engine.UntagItems(ctx, f.JSON)
	if err != nil {
		slog.Error("replay: untag", "creature", c.ID, "err", err)
		return lab.Finished{Results: f.Results, Error: broke}, false
	}
	if doc, err = r.attribute(ctx, c, f.Results, doc); err != nil {
		slog.Error("replay: attribute", "creature", c.ID, "err", err)
		return lab.Finished{Results: f.Results, Error: why(err)}, false
	}
	f.JSON = doc
	f.Retry = f.Retry || r.watch.other.Load()
	return f, true
}

// begin returns r and ctx for one run, which goes by one build.
func (r *Replayer) begin(ctx context.Context) (*Replayer, context.Context) {
	ctx, w := watching(ctx, r.rules.Build(ctx))
	return &Replayer{r.rules, r.cache, w}, ctx
}

// Row replays c up to and including step i.
func (r *Replayer) Row(ctx context.Context, c *lab.Creature, i int) (row Row, done bool) {
	r, ctx = r.begin(ctx)
	f, row, done := r.run(ctx, c, i+1)
	row.Result = f.Results[i]
	return row, done
}

func (r *Replayer) run(ctx context.Context, c *lab.Creature, n int) (f lab.Finished, last Row, done bool) {
	f.Results = []lab.Result{}
	done = true
	var doc json.RawMessage
	key := ""
	cached := r.cached
	if c.Custom != nil { // anyone can send one, so nothing made from it is kept
		cached = func(_ string, make func() (state, error)) (state, error) { return make() }
		d, err := engine.UntagItems(ctx, c.Custom)
		if err == nil {
			doc, err = engine.TagItems(ctx, d, "base")
		}
		if err != nil {
			slog.Error("replay: custom base", "err", err)
			f.Error, done = broke, false
		}
	}
	if c.Base != nil {
		key = hash("base", c.Base.EntryID, c.Base.GameID, c.Base.Version)
		s, err := r.cached(key, func() (state, error) {
			d, err := r.entry(ctx, *c.Base)
			if err != nil {
				return state{}, err
			}
			if !isCreature(d) {
				return state{}, Refused{Reason: "it isn't a creature"}
			}
			if d, err = engine.TagItems(ctx, d, "base"); err != nil {
				return state{}, engineError{err}
			}
			return state{creature: d}, nil
		})
		var no Refused
		switch {
		case errors.As(err, &no):
			f.Error, f.Retry = "the published creature this starts from: "+no.Reason, no.Again
		case err != nil:
			slog.Error("replay: base", "creature", c.ID, "err", err)
			f.Error, done = why(err), false
		}
		doc = s.creature
	}
	faults, first := 0, error(nil) // logged once a run: anyone can send hundreds of steps that break
	for _, s := range c.Steps[:n] {
		res := lab.Result{Step: s.ID}
		last = Row{Before: doc}
		switch {
		case !s.On:
			res.Status = lab.Off
		case !done:
			res.Status, res.Reason = lab.Pending, notTried
		case doc == nil && s.Kind != "roadmap":
			res.Status, res.Reason = lab.Waiting, noCreature
		default:
			next := hash(key, s.Kind, s.ID, string(s.Params)) // its id is in the lab_ids it adds
			before := doc
			st, err := cached(next, func() (state, error) {
				switch s.Kind {
				case "template":
				case "option":
					return r.option(ctx, c.Base, before, s)
				case "equip", "unequip":
					return r.equip(ctx, before, s)
				case "add":
					return r.add(ctx, before, s)
				default:
					return apply(ctx, before, s)
				}
				credits, err := r.credits(ctx, s.Params)
				if err != nil {
					return state{}, err
				}
				after, patches, err := r.rules.Apply(ctx, before, s.Params)
				if err != nil {
					return state{}, err
				}
				st, err := credited(ctx, state{after, patches}, credits)
				if err != nil {
					return state{}, err
				}
				for i, b := range s.Brings() {
					if i == 0 {
						continue // the template, credited above
					}
					entry, err := r.entry(ctx, b)
					if err != nil {
						return state{}, err
					}
					if credits, err = licenceOf(entry); err != nil {
						return state{}, err
					}
					if st, err = credited(ctx, st, credits); err != nil {
						return state{}, err
					}
				}
				st.creature, err = engine.TagItems(ctx, st.creature, s.ID)
				return st, ours(ctx, err)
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
				if no.fault != nil {
					if faults++; first == nil {
						first = no.fault
					}
				}
			default:
				slog.Error("replay: step", "creature", c.ID, "step", s.ID, "err", err)
				res.Status, res.Reason, done = lab.Pending, why(err), false
				f.Error = res.Reason
			}
		}
		last.After = doc
		f.Results = append(f.Results, res)
	}
	if first != nil {
		slog.Error("replay: broke", "creature", c.ID, "steps", faults, "first", first)
	}
	if done {
		f.Key, f.Data, f.JSON = Key(c), r.watch.build, doc
		f.Level, _ = level(doc) // the engine refuses a step that breaks it
	}
	return f, last, done
}

// apply applies a step the engine runs. doc is nil for a roadmap, which starts one.
func apply(ctx context.Context, doc json.RawMessage, s lab.Step) (state, error) {
	step, err := json.Marshal(s)
	if err != nil {
		return state{}, err
	}
	if doc == nil {
		doc = json.RawMessage("null")
	}
	a, err := engine.ApplyStep(ctx, doc, step)
	switch {
	case err != nil:
		return state{}, ours(ctx, err)
	case a.Status != lab.Applied:
		return state{}, Refused{Reason: a.Reason, Waits: a.Status == lab.Waiting}
	}
	// Only a book marks a part. One can go, when something else takes its place.
	if s.Kind == "set" {
		left := map[string]int{}
		for _, m := range marks(doc) {
			left[m.licence]++
		}
		for _, m := range marks(a.Creature) {
			if left[m.licence]--; left[m.licence] < 0 {
				return state{}, Refused{Reason: "it changes which license a part is under"}
			}
		}
	}
	if s.Kind == "roadmap" {
		var doc struct {
			Edition string `json:"edition"`
		}
		_ = json.Unmarshal(a.Creature, &doc) // the engine just wrote it
		from := orc
		if doc.Edition == "legacy" {
			from = ogl
		}
		if a.Creature, err = credit(a.Creature, from); err != nil {
			return state{}, ours(ctx, err)
		}
	}
	return state{a.Creature, a.Patches}, nil
}

// entry gets a published entry, and keeps it.
func (r *Replayer) entry(ctx context.Context, b lab.Base) (json.RawMessage, error) {
	st, err := r.cached(hash("item", b.EntryID, b.GameID, b.Version), func() (state, error) {
		d, err := r.rules.entry(ctx, b)
		return state{creature: d}, err
	})
	return st.creature, err
}

// Counterparts reports whether a and b are one creature in its two editions: either names the other as its
// alternate, as some published links go one way only. An entry that isn't there is nobody's.
func (r *Replayer) Counterparts(ctx context.Context, a, b lab.Base) (bool, error) {
	type ref struct {
		Obj   string `json:"game-obj"`
		AonID *int   `json:"aonid"`
	}
	type entry struct {
		ref
		Alternate ref `json:"alternate_link"`
	}
	r, ctx = r.begin(ctx) // links are corrected as data is published
	var both [2]entry
	for i, base := range []lab.Base{a, b} {
		doc, err := r.entry(ctx, base)
		if errors.As(err, new(Refused)) {
			return false, nil
		}
		if err != nil {
			return false, err
		}
		if err := json.Unmarshal(doc, &both[i]); err != nil {
			return false, err
		}
	}
	names := func(link, to ref) bool {
		return link.AonID != nil && to.AonID != nil && *link.AonID == *to.AonID && link.Obj == to.Obj
	}
	return names(both[0].Alternate, both[1].ref) || names(both[1].Alternate, both[0].ref), nil
}

// option applies one of the options that the creature's base prints. It's read from the base as published,
// so what it adds gets the step's id, and its licence is there already.
func (r *Replayer) option(ctx context.Context, base *lab.Base, doc json.RawMessage, s lab.Step) (state, error) {
	if base == nil {
		return state{}, Refused{Reason: "only a published creature has printed options"}
	}
	entry, err := r.entry(ctx, *base)
	if err != nil {
		return state{}, err
	}
	o, err := engine.OptionOf(ctx, entry, s.Params)
	if err != nil {
		return state{}, ours(ctx, err)
	}
	if o.Reason != "" {
		return state{}, Refused{Reason: o.Reason}
	}
	after, patches, err := r.rules.ApplyOption(ctx, doc, o)
	if err != nil {
		return state{}, err
	}
	after, err = engine.TagItems(ctx, after, s.ID)
	return state{after, patches}, ours(ctx, err)
}

// fitted is a published item with a step's runes and then its material on it.
func (r *Replayer) fitted(ctx context.Context, b lab.Base, on []Fitting) (json.RawMessage, error) {
	item, err := r.entry(ctx, b)
	key := hash("item", b.EntryID, b.GameID, b.Version)
	for _, f := range on {
		if err != nil {
			return nil, err
		}
		before := item
		key = hash(key, f.EntryID, f.GameID, f.Version, string(f.Grade), string(f.Choices))
		st, e := r.cached(key, func() (state, error) {
			after, err := r.rules.On(ctx, before, b, f)
			return state{creature: after}, err
		})
		item, err = st.creature, e
	}
	return item, err
}

// equip applies a step that gives the creature a published item, and credits its book and its runes', or
// one that takes it off. The engine also needs the entry of armor or a shield that goes,
// and of the creature's other suits, as its AC counts only one.
func (r *Replayer) equip(ctx context.Context, doc json.RawMessage, s lab.Step) (state, error) {
	var params map[string]json.RawMessage
	var from struct {
		lab.Base
		Replaced *lab.Base           `json:"replaced"`
		Worn     map[string]lab.Base `json:"worn"`
		Runes    []Fitting           `json:"runes"`
		Material *Fitting            `json:"material"`
	}
	if err := errors.Join(json.Unmarshal(s.Params, &params), json.Unmarshal(s.Params, &from)); err != nil {
		return state{}, err
	}
	if from.Material != nil {
		from.Runes = append(from.Runes, *from.Material)
	}
	item, err := r.fitted(ctx, from.Base, from.Runes)
	if err != nil {
		return state{}, err
	}
	params["item"] = item
	if from.Replaced != nil {
		if params["replaced"], err = r.entry(ctx, *from.Replaced); err != nil {
			return state{}, err
		}
	}
	if from.Worn != nil {
		worn := map[string]json.RawMessage{}
		for id, b := range from.Worn {
			if worn[id], err = r.entry(ctx, b); err != nil {
				return state{}, err
			}
		}
		if params["worn"], err = json.Marshal(worn); err != nil {
			return state{}, err
		}
	}
	if s.Params, err = json.Marshal(params); err != nil {
		return state{}, err
	}
	st, err := apply(ctx, doc, s)
	if err != nil {
		return state{}, err
	}
	if s.Kind == "unequip" {
		return st, nil
	}
	for _, b := range s.Brings() {
		entry, err := r.entry(ctx, b)
		if err != nil {
			return state{}, err
		}
		credits, err := licenceOf(entry)
		if err != nil {
			return state{}, err
		}
		if st, err = credited(ctx, st, credits); err != nil {
			return state{}, err
		}
	}
	return st, nil
}

// add applies a step that adds an item written by hand. If it was filled in from a published
// entry, from names that, and its book is credited.
func (r *Replayer) add(ctx context.Context, doc json.RawMessage, s lab.Step) (state, error) {
	st, err := apply(ctx, doc, s)
	if err != nil {
		return state{}, err
	}
	var params map[string]json.RawMessage
	if err := json.Unmarshal(s.Params, &params); err != nil {
		return state{}, err
	}
	if params["from"] == nil {
		return st, nil
	}
	credits, err := r.credits(ctx, params["from"])
	if err != nil {
		return state{}, err
	}
	return credited(ctx, st, credits)
}

// credited is st with the licence of what a step brought in. The licence's own parts have
// no lab_id after it: no step targets them.
func credited(ctx context.Context, st state, credits json.RawMessage) (state, error) {
	doc, err := credit(st.creature, credits)
	st.creature = doc
	return st, ours(ctx, err)
}

// credits is the licence of the published entry that params names, which goes with the creature.
func (r *Replayer) credits(ctx context.Context, params json.RawMessage) (json.RawMessage, error) {
	var t lab.Base
	if err := json.Unmarshal(params, &t); err != nil {
		return nil, err
	}
	entry, err := r.entry(ctx, t)
	if err != nil {
		return nil, err
	}
	return licenceOf(entry)
}

// engineError is a failure that isn't the rules service's.
type engineError struct{ error }

func why(err error) string {
	if errors.As(err, new(engineError)) {
		return broke
	}
	return down
}

// ours turns an engine error into a refusal, so one step that breaks it doesn't
// stop the rest. Running out of time stays an error.
func ours(ctx context.Context, err error) error {
	if err == nil {
		return nil
	}
	if ctx.Err() != nil {
		return engineError{err}
	}
	return Refused{Reason: broke, fault: err}
}

// cached returns the state at key, or makes and keeps it.
func (r *Replayer) cached(key string, make func() (state, error)) (state, error) {
	key = hash(r.watch.build, key)
	m := <-r.cache
	s, ok := m[key]
	r.cache <- m
	if ok {
		return s, nil
	}
	s, err := make()
	if err != nil || r.watch.other.Load() {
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
func level(doc json.RawMessage) (*int, error) {
	if doc == nil {
		return nil, nil
	}
	var c struct {
		StatBlock struct {
			CreatureType struct {
				Level *int `json:"level"`
			} `json:"creature_type"`
		} `json:"stat_block"`
	}
	if err := json.Unmarshal(doc, &c); err != nil {
		return nil, err
	}
	return c.StatBlock.CreatureType.Level, nil
}

func hash(parts ...string) string {
	b, _ := json.Marshal(parts) // can't fail; keeps the parts apart
	sum := sha256.Sum256(b)
	return hex.EncodeToString(sum[:])
}
