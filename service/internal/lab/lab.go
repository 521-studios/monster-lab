// Package lab is the creature model: a base plus an ordered stack of steps
// (521-architect docs/architecture/monster-lab.md §1). The steps are the source
// of truth. The finished block, its level and read_level come from replaying
// them, which isn't built yet, so they aren't on Creature.
package lab

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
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
}

type Summary struct {
	ID      string    `json:"id"`
	Name    string    `json:"name"`
	Base    *Base     `json:"base"`
	Updated time.Time `json:"updated"`
}

// Step is one change. It is a ContentRef Mod plus the On switch. The template's
// id and name sit beside Kind, where Encounter Builder writes them and lets-roll
// reads them.
type Step struct {
	Kind           string          `json:"kind"`
	ID             string          `json:"id"`
	On             bool            `json:"on"`
	V              int             `json:"v"`
	TemplateGameID string          `json:"template_game_id,omitempty"`
	TemplateName   string          `json:"template_name,omitempty"`
	Params         json.RawMessage `json:"params"`
}

// StepVersion is the only params version so far.
const StepVersion = 1

const (
	maxText  = 200
	maxDepth = 100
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
	return Summary{ID: c.ID, Name: c.Name, Base: c.Base, Updated: c.Updated}
}

// Add puts a step at index, or at the end if index is nil.
func (c *Creature) Add(s Step, index *int) error {
	if !ulid.Valid(s.ID) {
		return invalid("id must be a ULID")
	}
	if c.find(s.ID) >= 0 {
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
	i := c.find(id)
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
		if err := s.validate(); err != nil {
			return err
		}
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
	i := c.find(id)
	if i < 0 {
		return ErrStepNotFound
	}
	c.Steps = slices.Delete(c.Steps, i, i+1)
	return nil
}

func (c *Creature) find(id string) int {
	return slices.IndexFunc(c.Steps, func(s Step) bool { return s.ID == id })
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
	if (s.Kind == "template") != (s.TemplateGameID != "") {
		return invalid("template_game_id is required on a template step, and only there")
	}
	if s.Kind != "template" && s.TemplateName != "" {
		return invalid("template_name is only for a template step")
	}
	if len(s.TemplateGameID) > maxText || utf8.RuneCountInString(s.TemplateName) > maxText {
		return invalid("template_game_id and template_name can be at most %d characters", maxText)
	}
	// Without a limit, params near encoding/json's own nesting limit could be
	// stored but never read back.
	if tooDeep(s.Params) {
		return invalid("params can be nested at most %d deep", maxDepth)
	}
	var p params
	if err := json.Unmarshal(s.Params, &p); err != nil || p == nil || !utf8.Valid(s.Params) {
		return invalid("params must be an object")
	}
	ok, need := false, ""
	switch s.Kind {
	case "template":
		ok = filled[string](p, "template_version") && (p["selections"] == nil || is[[]json.RawMessage](p, "selections"))
		need = "template_version, and selections (if sent) as an array"
	case "bonus":
		ok = filled[string](p, "target") && is[float64](p, "amount") && filled(p, "on", "value", "roll") && (p["note"] == nil || is[string](p, "note"))
		need = "target, amount (a number), on (value or roll), and note (if sent) as text"
	case "set":
		ok, need = filled[string](p, "target") && p["value"] != nil, "target and value"
	case "add", "remove":
		ok, need = filled[string](p, "section") && p["item"] != nil, "section and item"
	case "training":
		ok = filled[string](p, "skill") && filled(p, "rank", "untrained", "trained", "expert", "master", "legendary")
		need = "skill (or perception) and rank (untrained, trained, expert, master or legendary)"
	case "level":
		ok, need = filled[int](p, "by") && filled(p, "mode", "keep", "move"), "by (a whole number, not 0) and mode (keep or move)"
	case "roadmap":
		ok = filled[string](p, "road_map") && filled[string](p, "toughness") && is[int](p, "level")
		need = "road_map, toughness and level (a whole number)"
	default:
		return invalid("unknown kind %q", s.Kind)
	}
	if !ok {
		return invalid("a %s step's params need %s", s.Kind, need)
	}
	return nil
}

// params is read by exact key: a struct would match "Mode" for "mode", and would
// check the type of keys that belong to other kinds.
type params map[string]json.RawMessage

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

func tooDeep(raw []byte) bool {
	depth := 0
	for dec := json.NewDecoder(bytes.NewReader(raw)); ; {
		t, err := dec.Token()
		if err != nil {
			return false // the end, or bad JSON, which Unmarshal reports
		}
		switch t {
		case json.Delim('{'), json.Delim('['):
			if depth++; depth > maxDepth {
				return true
			}
		case json.Delim('}'), json.Delim(']'):
			depth--
		}
	}
}

func shortText(s string) bool { return s != "" && utf8.RuneCountInString(s) <= maxText }
