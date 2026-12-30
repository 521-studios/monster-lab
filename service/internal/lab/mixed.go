package lab

import (
	"encoding/json"
	"slices"
)

// Brings names the published entry whose content s puts on a creature, which has a licence of its own. Zero if there is none.
func (s Step) Brings() (b Base) {
	var p struct {
		Base
		From *Base `json:"from"`
	}
	if json.Unmarshal(s.Params, &p) != nil {
		return b
	}
	switch {
	case s.Kind == "template", s.Kind == "equip":
		return p.Base
	case s.Kind == "add" && p.From != nil:
		return *p.From
	}
	return b
}

// Mixed reports whether the finished block is under both the ORC License and the OGL, which it may be, shared or not
// (521-architect monster-lab.md §5; Devon, 2026-12-30). It goes by the licence each book prints, not by edition. Replay
// puts one inside the other when content of the second kind comes in.
func (c *Creature) Mixed() bool {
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
