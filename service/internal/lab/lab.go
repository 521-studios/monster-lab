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

// Creature is one person's creature.
type Creature struct {
	ID      string    `json:"id"`
	Owner   string    `json:"owner"`
	Name    string    `json:"name"`
	Base    *Base     `json:"base"` // nil = built from scratch
	Steps   []Step    `json:"steps"`
	Updated time.Time `json:"updated"`
}

// Summary is a creature's row in its owner's list.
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

const maxText = 200

// ErrStepNotFound and ErrStepExists are the failures that aren't bad input.
var (
	ErrStepNotFound = errors.New("no such step")
	ErrStepExists   = errors.New("a step with this id already exists")
)

// InvalidError is bad input, with text fit to return to the caller.
type InvalidError string

func (e InvalidError) Error() string { return string(e) }

func invalid(format string, a ...any) error { return InvalidError(fmt.Sprintf(format, a...)) }

// New makes a creature with no steps.
func New(owner, name string, base *Base) (Creature, error) {
	c := Creature{ID: ulid.New(), Owner: owner, Base: base, Steps: []Step{}}
	if base != nil && (!shortText(base.GameID) || !shortText(base.Version)) {
		return c, invalid("base needs a game_id and a version")
	}
	return c, c.Rename(name)
}

// Rename sets the name.
func (c *Creature) Rename(name string) error {
	name = strings.TrimSpace(name)
	if !shortText(name) {
		return invalid("name must be 1 to %d characters", maxText)
	}
	c.Name = name
	return nil
}

// Summary is the creature's list row.
func (c *Creature) Summary() Summary {
	return Summary{ID: c.ID, Name: c.Name, Base: c.Base, Updated: c.Updated}
}

// Append adds a step at the end of the stack.
func (c *Creature) Append(s Step) error {
	if !ulid.Valid(s.ID) {
		return invalid("id must be a ULID")
	}
	if c.find(s.ID) >= 0 {
		return ErrStepExists
	}
	if err := s.validate(); err != nil {
		return err
	}
	c.Steps = append(c.Steps, s)
	return c.checkRoadmap()
}

// StepEdit changes a step. Nil fields stay as they are. Index is the step's new
// place in the stack, counted from 0.
type StepEdit struct {
	On     *bool           `json:"on"`
	Params json.RawMessage `json:"params"`
	Index  *int            `json:"index"`
}

// Edit applies e to the step with this id.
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

// Remove deletes the step with this id.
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
	if !bytes.HasPrefix(bytes.TrimSpace(s.Params), []byte("{")) {
		return invalid("params must be an object")
	}
	var p struct {
		TemplateVersion string            `json:"template_version"`
		Selections      []json.RawMessage `json:"selections"`
		Target          string            `json:"target"`
		Amount          *float64          `json:"amount"`
		On              string            `json:"on"`
		Note            string            `json:"note"`
		Value           json.RawMessage   `json:"value"`
		Section         string            `json:"section"`
		Item            json.RawMessage   `json:"item"`
		Skill           string            `json:"skill"`
		Rank            string            `json:"rank"`
		By              int               `json:"by"`
		Mode            string            `json:"mode"`
		RoadMap         string            `json:"road_map"`
		Toughness       string            `json:"toughness"`
		Level           *int              `json:"level"`
	}
	if err := json.Unmarshal(s.Params, &p); err != nil {
		var te *json.UnmarshalTypeError
		if errors.As(err, &te) {
			return invalid("params.%s has the wrong type", te.Field)
		}
		return invalid("params isn't valid JSON")
	}
	ok, need := false, ""
	switch s.Kind {
	case "template":
		ok, need = p.TemplateVersion != "", "template_version"
	case "bonus":
		ok, need = p.Target != "" && p.Amount != nil && (p.On == "value" || p.On == "roll"), "target, amount, and on (value or roll)"
	case "set":
		ok, need = p.Target != "" && p.Value != nil, "target and value"
	case "add", "remove":
		ok, need = p.Section != "" && p.Item != nil, "section and item"
	case "training":
		ranks := []string{"untrained", "trained", "expert", "master", "legendary"}
		ok, need = p.Skill != "" && slices.Contains(ranks, p.Rank), "skill (or perception) and rank ("+strings.Join(ranks, ", ")+")"
	case "level":
		ok, need = p.By != 0 && (p.Mode == "keep" || p.Mode == "move"), "by (not 0) and mode (keep or move)"
	case "roadmap":
		ok, need = p.RoadMap != "" && p.Toughness != "" && p.Level != nil, "road_map, toughness and level"
	default:
		return invalid("unknown kind %q", s.Kind)
	}
	if !ok {
		return invalid("a %s step's params need %s", s.Kind, need)
	}
	return nil
}

func shortText(s string) bool { return s != "" && utf8.RuneCountInString(s) <= maxText }
