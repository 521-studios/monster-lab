package lab

import (
	"encoding/json"
	"errors"
	"slices"
)

// A creature may have both ORC and OGL content, but then only its owner may have it (521-architect monster-lab.md §5;
// Devon, 2026-12-24). It goes by the licence each book prints, not by edition.
var (
	ErrMixed    = errors.New("this creature has content under both the ORC License and the Open Game License, so it can't be shared")
	ErrWouldMix = errors.New("this creature is shared, and that would put content under both the ORC License and the Open Game License in it: stop sharing it first")
	ErrUnsure   = errors.New("what this creature's licence would be couldn't be worked out just now, so it can't be shared yet: try again")
)

// brings names the published content that s puts on a creature, which has a licence of its
// own: an entry, or the rules of a road map's edition. "" if there is none.
func (s Step) brings() string {
	if s.Kind == "roadmap" {
		return "rules " + s.edition()
	}
	var p struct {
		Base
		From *Base `json:"from"`
	}
	if json.Unmarshal(s.Params, &p) != nil {
		return ""
	}
	from := p.Base
	switch {
	case s.Kind == "add" && p.From != nil:
		from = *p.From
	case s.Kind != "template" && s.Kind != "equip":
		return ""
	}
	return from.GameID + "@" + from.Version // entries that share a game_id share a book, and so a licence
}

// Brought lists the published content of the steps that results say were applied.
func (c *Creature) Brought(results []Result) []string {
	var all []string
	for i, r := range results {
		if b := c.Steps[i].brings(); b != "" && r.Status == Applied && !slices.Contains(all, b) {
			all = append(all, b)
		}
	}
	return all
}

// BothLicences reports whether the finished block is under both licences. Replay puts one
// inside the other when content of the second kind comes in.
func (c *Creature) BothLicences() bool {
	type part struct {
		Name string `json:"name"`
	}
	var doc struct {
		License *struct {
			part
			Sections []part `json:"sections"`
		} `json:"license"`
	}
	if json.Unmarshal(c.Finished.JSON, &doc) != nil || doc.License == nil {
		return false
	}
	parts := append(doc.License.Sections, doc.License.part)
	has := func(name string) bool { return slices.Contains(parts, part{name}) }
	return has("ORC Notice") && has("OPEN GAME LICENSE Version 1.0a")
}

// unknown reports whether a step that couldn't be tried brings in something the block
// shown meanwhile hasn't had, so its licence isn't known.
func (c *Creature) unknown() bool {
	return slices.ContainsFunc(c.Finished.Results, func(r Result) bool {
		i := c.Find(r.Step)
		if r.Status != Pending || i < 0 {
			return false
		}
		b := c.Steps[i].brings()
		return b != "" && !slices.Contains(c.Finished.Brought, b)
	})
}

// Mixed reports whether the creature is under both licences, or may be.
func (c *Creature) Mixed() bool { return c.BothLicences() || c.unknown() }
