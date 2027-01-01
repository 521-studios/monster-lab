// Package lab is the creature model: a base plus an ordered stack of steps
// (521-architect docs/architecture/monster-lab.md §1). The steps are the source
// of truth. The finished block and its level come from replaying them
// (package replay) and are kept in Finished.
package lab

import (
	"bytes"
	"cmp"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"slices"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/521studios/monster-lab/internal/ulid"
)

// Base is a pristine catalog ref, pinned to a schema version (content-ref.md).
type Base struct {
	EntryID string `json:"entry_id,omitempty"` // refs kept before there were any have none
	GameID  string `json:"game_id"`
	Version string `json:"version"`
}

// Key is what to look the entry up by. Two entries can share a game_id.
func (b Base) Key() string { return cmp.Or(b.EntryID, b.GameID) }

type Creature struct {
	ID      string    `json:"id"`
	Owner   string    `json:"owner"`
	Name    string    `json:"name"`
	Base    *Base     `json:"base"` // nil = built from scratch
	Steps   []Step    `json:"steps"`
	Updated time.Time `json:"updated"`
	Share   *Share    `json:"share"` // nil = never shared

	// Only a copy of someone's shared creature has these, and nothing changes them later.
	Credits []Credit `json:"credits,omitempty"`
	Copied  []string `json:"copied,omitempty"` // the marks of the steps it was made with

	Finished Finished `json:"-"` // stored and returned apart from the rest

	Custom     json.RawMessage `json:"-"` // a whole creature to start from in place of Base, which only another app keeps
	customName string
}

type Summary struct {
	ID      string    `json:"id"`
	Name    string    `json:"name"`
	Base    *Base     `json:"base"`
	Updated time.Time `json:"updated"`

	// From the finished block. Level is nil if there is none.
	Level  *int     `json:"level"`
	Traits []string `json:"traits"`
	Size   string   `json:"size"`
	Mixed  bool     `json:"mixed"` // under both licences

	Share  *Share `json:"share,omitempty"`       // in your own list
	Author string `json:"author_name,omitempty"` // in the community's

	Behind bool `json:"-"` // stored before it had what's above
}

// Step is one change: a ContentRef Mod plus the On switch.
type Step struct {
	Kind   string          `json:"kind"`
	ID     string          `json:"id"`
	On     bool            `json:"on"`
	V      int             `json:"v"`
	Params json.RawMessage `json:"params"`
	// Group is shared by steps that are one change: they stay next to each other, and are
	// switched, moved and removed together. Replay ignores it.
	Group string `json:"group,omitempty"`
}

// StepVersion is the only version of a step's shape so far.
const StepVersion = 1

const (
	maxText   = 200
	maxTraits = 20 // in a list; the published most is 10
	maxDepth  = 100
)

// ErrStepNotFound and ErrStepExists are the failures that aren't bad input.
var (
	ErrStepNotFound = errors.New("no such step")
	ErrStepExists   = errors.New("a step with this id already exists")
)

// InvalidError is bad input, with text fit to return to the caller.
type InvalidError string

func (e InvalidError) Error() string { return string(e) }

func invalid(format string, a ...any) error { return InvalidError(fmt.Sprintf(format, a...)) }

func New(owner, name string, base *Base) (Creature, error) {
	c := Creature{ID: ulid.New(), Owner: owner, Base: base, Steps: []Step{}}
	if base != nil {
		if err := base.validate(); err != nil {
			return c, err
		}
	}
	return c, c.Rename(name)
}

func (b Base) validate() error {
	if !shortText(b.GameID) || !shortText(b.Version) || b.EntryID != "" && !shortText(b.EntryID) {
		return invalid("base needs a game_id and a version, and entry_id (if sent) of at most %d characters", maxText)
	}
	return nil
}

// Restore is a creature that another app keeps as its name, base and steps. The steps
// must be ones this package could have made.
func Restore(name string, base *Base, steps []Step) (Creature, error) {
	c, err := New("", name, base)
	if err != nil {
		return c, err
	}
	groups := map[string]bool{}
	for i, s := range steps {
		switch {
		case s.Group == "":
		case i > 0 && s.Group == steps[i-1].Group:
			if s.On != steps[i-1].On {
				return c, invalid("a group's steps are on or off together")
			}
		case !ulid.Valid(s.Group):
			return c, invalid("group must be a ULID")
		case groups[s.Group]:
			return c, invalid("a group's steps must be next to each other")
		case i+1 == len(steps) || steps[i+1].Group != s.Group:
			return c, invalid("a group needs at least 2 steps")
		default:
			groups[s.Group] = true
		}
	}
	err = c.insert(slices.Clone(steps), nil)
	if errors.Is(err, ErrStepExists) {
		err = invalid("two steps have the same id")
	}
	return c, err
}

func (c *Creature) Rename(name string) error {
	name = strings.TrimSpace(name)
	if !shortText(name) {
		return invalid("name must be 1 to %d characters", maxText)
	}
	c.Name = name
	return nil
}

// Switch puts the creature on its base's other edition, and gives the steps named in params new ones, as Elite and
// Weak move with it. Whether base is the other edition is for the caller to check. Steps that don't fit it stay.
func (c *Creature) Switch(base Base, params map[string]json.RawMessage) error {
	if c.Base == nil {
		return invalid("only a creature made from a published one has another edition")
	}
	if err := base.validate(); err != nil {
		return err
	}
	c.Base = &base
	for id, p := range params {
		if c.Find(id) < 0 {
			return invalid("params: no such step")
		}
		if p == nil {
			return invalid("params: a step's params can't be null")
		}
		if err := c.Edit(id, StepEdit{Params: p}); err != nil {
			return err
		}
	}
	return nil
}

func (c *Creature) Summary() Summary {
	s := Summary{ID: c.ID, Name: c.Name, Base: c.Base, Updated: c.Updated, Level: c.Finished.Level, Traits: []string{}, Mixed: c.Mixed(), Share: c.Share}
	// Read loosely: a set step can put anything here, and what it breaks is left out.
	var doc struct {
		StatBlock struct {
			Type map[string]json.RawMessage `json:"creature_type"`
		} `json:"stat_block"`
	}
	_ = json.Unmarshal(c.Finished.JSON, &doc)
	if json.Unmarshal(doc.StatBlock.Type["size"], &s.Size) != nil || !shortText(s.Size) {
		s.Size = ""
	}
	var traits []json.RawMessage
	_ = json.Unmarshal(doc.StatBlock.Type["traits"], &traits)
	for _, raw := range traits {
		var t struct {
			Name string `json:"name"`
		}
		if json.Unmarshal(raw, &t) == nil && shortText(t.Name) && len(s.Traits) < maxTraits {
			s.Traits = append(s.Traits, t.Name)
		}
	}
	return s
}

// Add puts a step at index, or at the end if index is nil.
func (c *Creature) Add(s Step, index *int) error {
	if s.Group != "" {
		return invalid("group is for steps added together")
	}
	return c.insert([]Step{s}, index)
}

// AddGroup adds steps next to each other as one change. They get a group unless they
// bring one, as when an undo puts them back.
func (c *Creature) AddGroup(steps []Step, index *int) error {
	if len(steps) < 2 {
		return invalid("a group needs at least 2 steps")
	}
	steps = slices.Clone(steps)
	group := steps[0].Group
	if group == "" {
		group = ulid.New()
	}
	if !ulid.Valid(group) {
		return invalid("group must be a ULID")
	}
	if slices.ContainsFunc(c.Steps, func(s Step) bool { return s.Group == group }) {
		return invalid("group is already on this creature")
	}
	for _, s := range steps {
		if s.Group != steps[0].Group {
			return invalid("the steps must share one group, or have none")
		}
		if s.On != steps[0].On {
			return invalid("a group's steps are on or off together")
		}
	}
	for i := range steps {
		steps[i].Group = group
	}
	return c.insert(steps, index)
}

// Replace puts steps where the change with the step called id is, all at once.
func (c *Creature) Replace(id string, steps []Step) error {
	i := c.Find(id)
	if i < 0 {
		return ErrStepNotFound
	}
	from, to := c.span(i)
	c.Steps = slices.Concat(c.Steps[:from], c.Steps[to:])
	if len(steps) == 1 {
		return c.Add(steps[0], &from)
	}
	return c.AddGroup(steps, &from)
}

func (c *Creature) insert(steps []Step, index *int) error {
	for i := range steps {
		if !ulid.Valid(steps[i].ID) {
			return invalid("id must be a ULID")
		}
		if c.Find(steps[i].ID) >= 0 || slices.ContainsFunc(steps[:i], func(s Step) bool { return s.ID == steps[i].ID }) {
			return ErrStepExists
		}
		if err := steps[i].validate(); err != nil {
			return err
		}
	}
	at := len(c.Steps)
	if index != nil {
		at = *index
	}
	return c.place(c.Steps, steps, at)
}

// place makes the stack rest with steps put in at at.
func (c *Creature) place(rest, steps []Step, at int) error {
	if at < 0 || at > len(rest) {
		return invalid("index must be 0 to %d", len(rest))
	}
	if at > 0 && at < len(rest) && rest[at].Group != "" && rest[at].Group == rest[at-1].Group {
		return invalid("index %d is inside a group", at)
	}
	c.Steps = append([]Step{}, slices.Concat(rest[:at], steps, rest[at:])...) // never null
	return c.checkRoadmap()
}

// span is where the step at i and the rest of its group are: c.Steps[from:to].
func (c *Creature) span(i int) (from, to int) {
	from, to = i, i+1
	if g := c.Steps[i].Group; g != "" {
		for from > 0 && c.Steps[from-1].Group == g {
			from--
		}
		for to < len(c.Steps) && c.Steps[to].Group == g {
			to++
		}
	}
	return from, to
}

// StepEdit changes a step. Nil fields stay as they are. Index is the step's new
// place in the stack, counted from 0. On and Index go for its whole group, whose first
// step gets that place.
type StepEdit struct {
	On     *bool           `json:"on"`
	Params json.RawMessage `json:"params"`
	Index  *int            `json:"index"`
}

func (c *Creature) Edit(id string, e StepEdit) error {
	i := c.Find(id)
	if i < 0 {
		return ErrStepNotFound
	}
	if e.On == nil && e.Params == nil && e.Index == nil {
		return invalid("send at least one of on, params and index")
	}
	from, to := c.span(i)
	steps := slices.Clone(c.Steps[from:to])
	s := &steps[i-from]
	if e.Params != nil {
		s.Params = e.Params
	}
	if err := s.validate(); err != nil {
		return err
	}
	if e.On != nil {
		for j := range steps {
			steps[j].On = *e.On
		}
	}
	at := from
	if e.Index != nil {
		at = *e.Index
	}
	return c.place(slices.Concat(c.Steps[:from], c.Steps[to:]), steps, at)
}

// Remove takes out a step, with its group.
func (c *Creature) Remove(id string) error {
	i := c.Find(id)
	if i < 0 {
		return ErrStepNotFound
	}
	from, to := c.span(i)
	c.Steps = slices.Delete(c.Steps, from, to)
	return nil
}

// Find returns the step's place in the stack, or -1.
func (c *Creature) Find(id string) int {
	return slices.IndexFunc(c.Steps, func(s Step) bool { return s.ID == id })
}

// Edition is the one a road map starts a creature in, or "" for another kind of step.
func (s Step) Edition() string {
	if s.Kind != "roadmap" {
		return ""
	}
	var p params
	e := "remastered"
	_ = json.Unmarshal(s.Params, &p)
	_ = json.Unmarshal(p["edition"], &e)
	return e
}

// checkRoadmap: a road map fills in the starting numbers, so it only makes sense
// as the first step of a creature with no base.
func (c *Creature) checkRoadmap() error {
	for i, s := range c.Steps {
		if s.Kind == "roadmap" && (i != 0 || c.Base != nil || c.Custom != nil) {
			return invalid("roadmap must be the first step of a creature built from scratch")
		}
	}
	return nil
}

// validate checks a step's shape only. Whether its target exists is replay's
// question, and a missing target makes the step wait rather than fail (§1).
// Params the kind doesn't know are kept.
func (s *Step) validate() error {
	if s.V != StepVersion {
		return invalid("v must be %d", StepVersion)
	}
	if !storable(s.Params) {
		return invalid("params must be UTF-8 and nested at most %d deep", maxDepth)
	}
	var p params
	if json.Unmarshal(s.Params, &p) != nil || p == nil {
		return invalid("params must be an object")
	}
	ok, need := false, ""
	switch s.Kind {
	case "template":
		ok = entry(p) && (p["selections"] == nil || is[[]json.RawMessage](p, "selections"))
		need = "game_id, version, name, selections (if sent) as an array" + entryNeed
	case "option":
		ok = filled[string](p, "option") && (p["picks"] == nil || is[map[string][]string](p, "picks"))
		need = "option (its id), and picks (if sent) as an object of a selection's id to an array of its options' ids"
	case "bonus":
		ok = filled[string](p, "target") && is[float64](p, "amount") && filled(p, "on", "value", "roll") && (p["note"] == nil || is[string](p, "note"))
		need = "target, amount (a number), on (value or roll), and note (if sent) as text"
	case "set":
		ok, need = filled[string](p, "target") && p["value"] != nil, "target and value"
	case "add":
		ok = filled[string](p, "section") && is[map[string]json.RawMessage](p, "item") &&
			(p["from"] == nil || entry(p.in("from")))
		need = "section, item (an object), and from (if sent) as an object with game_id, version and name" + entryNeed
	case "equip":
		if p["item"] != nil { // replay looks it up, so runes on one sent here would be lost without a word
			return invalid("an equip step names its item by game_id and version: it can't hold the item. Runes go in runes")
		}
		ok = entry(p) && (p["replaces"] == nil || filled[string](p, "replaces")) && (p["replaced"] == nil || p["replaces"] != nil && plain(p.in("replaced"))) && worn(p) && runed(p)
		need = "game_id, version, name, replaces (if sent) as the lab_id of what it takes the place of, and replaced (with armor's or a shield's replaces) as an object with game_id, version and name" + wornNeed + runeNeed + entryNeed
	case "unequip":
		ok, need = plain(p) && filled[string](p, "target") && p["replaced"] == nil && worn(p), "target, game_id, version and name (and no replaced, runes or material)"+wornNeed+entryNeed
	case "remove":
		ok, need = filled[string](p, "target"), "target"
	case "training":
		ok = filled[string](p, "skill") && filled(p, "rank", "untrained", "trained", "expert", "master", "legendary")
		need = "skill (or perception) and rank (untrained, trained, expert, master or legendary)"
	case "level":
		ok, need = filled[int](p, "by") && filled(p, "mode", "keep", "move"), "by (a whole number, not 0) and mode (keep or move)"
	case "roadmap":
		ok = filled[string](p, "road_map") && is[int](p, "level") && (p["toughness"] == nil || filled(p, "toughness", "high", "moderate", "low")) &&
			(p["edition"] == nil || filled(p, "edition", "remastered", "legacy"))
		need = "road_map, level (a whole number), toughness (if sent) as high, moderate or low, and edition (if sent) as remastered or legacy"
	default:
		return invalid("unknown kind %q", s.Kind)
	}
	if ok && s.changesCredits() {
		return invalid("the edition, license and sources can't be changed")
	}
	if !ok {
		return invalid("a %s step's params need %s", s.Kind, need)
	}
	return nil
}

// params is read by exact key: a struct would match "Mode" for "mode", and would
// check the type of keys that belong to other kinds.
type params map[string]json.RawMessage

// in is the object at key, or nil.
func (p params) in(key string) (v params) {
	_ = json.Unmarshal(p[key], &v)
	return v
}

const entryNeed = ", and entry_id (if sent) beside each game_id as text"

// entry reports whether p names a published entry.
func entry(p params) bool {
	return filled[string](p, "game_id") && filled[string](p, "version") && filled[string](p, "name") && (p["entry_id"] == nil || filled[string](p, "entry_id"))
}

// plain is entry, for an item whose runes the engine reads from its gear line.
func plain(p params) bool { return entry(p) && p["runes"] == nil && p["material"] == nil }

const (
	maxRunes   = 10 // each is a request; the most that fit one item is 5
	maxChoices = 8  // the rules API's limits
	maxAnswers = 20
	maxAnswer  = 100
	runeNeed   = ", runes (if sent) as an array of at most 10, each with game_id, version, name, grade (if sent) as a whole number and choices (if sent) as an object of 1 to 8 answers, each text or an array of 1 to 20 texts of 1 to 100 bytes, and material (if sent) as an object with game_id, version, name and grade (if sent) as low, standard or high"
)

// runed reports whether p's runes and material, if there are any, name published entries. It doesn't check that they fit
// the item: the rules API does, at replay.
func runed(p params) bool {
	var runes []params
	if p["runes"] != nil && (json.Unmarshal(p["runes"], &runes) != nil || runes == nil || len(runes) > maxRunes) {
		return false
	}
	for _, r := range runes {
		if !entry(r) || r["grade"] != nil && !is[int](r, "grade") || r["choices"] != nil && !answers(r.in("choices")) {
			return false
		}
	}
	m := p.in("material")
	return p["material"] == nil || entry(m) && (m["grade"] == nil || filled(m, "grade", "low", "standard", "high"))
}

func answers(choices params) bool {
	word := func(s string) bool { return strings.TrimSpace(s) != "" && len(s) <= maxAnswer }
	for key := range choices {
		var one string
		var all []string
		switch {
		case !word(key):
			return false
		case json.Unmarshal(choices[key], &one) == nil && word(one):
		case json.Unmarshal(choices[key], &all) == nil && len(all) > 0 && len(all) <= maxAnswers && !slices.ContainsFunc(all, func(s string) bool { return !word(s) }):
		default:
			return false
		}
	}
	return len(choices) > 0 && len(choices) <= maxChoices
}

const (
	maxWorn  = 10 // each is looked up; the published most is 2
	wornNeed = ", and worn (if sent) as the creature's other armor, at most 10: an object of lab_id to an object with game_id, version and name"
)

// worn reports whether p's worn, if there is one, names a published entry for each lab_id.
func worn(p params) bool {
	if p["worn"] == nil {
		return true
	}
	all := p.in("worn")
	for id := range all {
		if !plain(all.in(id)) {
			return false
		}
	}
	return all != nil && len(all) <= maxWorn
}

// is reports whether key holds a T.
func is[T any](p params, key string) bool {
	var v *T
	return p[key] != nil && json.Unmarshal(p[key], &v) == nil && v != nil
}

// filled reports whether key holds a T that isn't zero, and is one of allowed if
// any are given.
func filled[T comparable](p params, key string, allowed ...T) bool {
	var v, zero T
	return p[key] != nil && json.Unmarshal(p[key], &v) == nil && v != zero &&
		(len(allowed) == 0 || slices.Contains(allowed, v))
}

// storable reports whether raw can be written and read back. encoding/json gives
// up on deep nesting, and a creature it can't read can't even be deleted.
func storable(raw []byte) bool {
	dec := json.NewDecoder(bytes.NewReader(raw))
	dec.UseNumber() // else 1e999 is an error that ends the scan early
	for depth := 0; ; {
		t, err := dec.Token()
		if err != nil {
			return err == io.EOF && utf8.Valid(raw)
		}
		switch t {
		case json.Delim('{'), json.Delim('['):
			if depth++; depth > maxDepth {
				return false
			}
		case json.Delim('}'), json.Delim(']'):
			depth--
		}
	}
}

func shortText(s string) bool { return s != "" && utf8.RuneCountInString(s) <= maxText }
