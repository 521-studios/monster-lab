// Package lab is the creature model: a base plus an ordered stack of steps
// (521-architect docs/architecture/monster-lab.md §1). The steps are the source
// of truth. The finished block and its level come from replaying them
// (package replay) and are kept in Finished.
package lab

import (
	"bytes"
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
	GameID  string `json:"game_id"`
	Version string `json:"version"`
}

type Creature struct {
	ID      string    `json:"id"`
	Owner   string    `json:"owner"`
	Name    string    `json:"name"`
	Base    *Base     `json:"base"` // nil = built from scratch
	Steps   []Step    `json:"steps"`
	Updated time.Time `json:"updated"`
	Share   *Share    `json:"share"` // nil = never shared

	Finished Finished `json:"-"` // stored and returned apart from the rest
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
	Mixed  bool     `json:"mixed"` // under both licences, or may be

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
	if base != nil && (!shortText(base.GameID) || !shortText(base.Version)) {
		return c, invalid("base needs a game_id and a version")
	}
	return c, c.Rename(name)
}

func (c *Creature) Rename(name string) error {
	name = strings.TrimSpace(name)
	if !shortText(name) {
		return invalid("name must be 1 to %d characters", maxText)
	}
	c.Name = name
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
	if !ulid.Valid(s.ID) {
		return invalid("id must be a ULID")
	}
	if c.Find(s.ID) >= 0 {
		return ErrStepExists
	}
	if err := s.validate(); err != nil {
		return err
	}
	at := len(c.Steps)
	if index != nil {
		if at = *index; at < 0 || at > len(c.Steps) {
			return invalid("index must be 0 to %d", len(c.Steps))
		}
	}
	c.Steps = slices.Insert(c.Steps, at, s)
	return c.checkRoadmap()
}

// StepEdit changes a step. Nil fields stay as they are. Index is the step's new
// place in the stack, counted from 0.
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
	s := c.Steps[i]
	if e.On != nil {
		s.On = *e.On
	}
	if e.Params != nil {
		s.Params = e.Params
	}
	if err := s.validate(); err != nil {
		return err
	}
	to := i
	if e.Index != nil {
		if to = *e.Index; to < 0 || to >= len(c.Steps) {
			return invalid("index must be 0 to %d", len(c.Steps)-1)
		}
	}
	c.Steps = slices.Insert(slices.Delete(c.Steps, i, i+1), to, s)
	return c.checkRoadmap()
}

func (c *Creature) Remove(id string) error {
	i := c.Find(id)
	if i < 0 {
		return ErrStepNotFound
	}
	c.Steps = slices.Delete(c.Steps, i, i+1)
	return nil
}

// Find returns the step's place in the stack, or -1.
func (c *Creature) Find(id string) int {
	return slices.IndexFunc(c.Steps, func(s Step) bool { return s.ID == id })
}

// edition is the one a road map starts a creature in, or "" for another kind of step.
func (s Step) edition() string {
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
		if s.Kind == "roadmap" && (i != 0 || c.Base != nil) {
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
		ok = filled[string](p, "game_id") && filled[string](p, "version") && filled[string](p, "name") && (p["selections"] == nil || is[[]json.RawMessage](p, "selections"))
		need = "game_id, version, name, and selections (if sent) as an array"
	case "bonus":
		ok = filled[string](p, "target") && is[float64](p, "amount") && filled(p, "on", "value", "roll") && (p["note"] == nil || is[string](p, "note"))
		need = "target, amount (a number), on (value or roll), and note (if sent) as text"
	case "set":
		ok, need = filled[string](p, "target") && p["value"] != nil, "target and value"
	case "add":
		ok = filled[string](p, "section") && is[map[string]json.RawMessage](p, "item") &&
			(p["from"] == nil || entry(p.in("from")))
		need = "section, item (an object), and from (if sent) as an object with game_id, version and name"
	case "equip":
		ok = entry(p) && (p["replaces"] == nil || filled[string](p, "replaces")) && (p["replaced"] == nil || p["replaces"] != nil && entry(p.in("replaced")))
		need = "game_id, version, name, replaces (if sent) as the lab_id of what it takes the place of, and replaced (with armor's or a shield's replaces) as an object with game_id, version and name"
	case "unequip":
		ok, need = entry(p) && filled[string](p, "target") && p["replaced"] == nil, "target, game_id, version and name (and no replaced)"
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
		return invalid("the edition, licence and sources can't be changed")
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

// entry reports whether p names a published entry.
func entry(p params) bool {
	return filled[string](p, "game_id") && filled[string](p, "version") && filled[string](p, "name")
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
