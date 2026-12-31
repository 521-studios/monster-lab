package lab

import (
	"encoding/json"
	"slices"
)

// Brings names the published entries whose content s puts on a creature, each with a licence of its own: a template
// first, then any deity picked in it; an item first, then its runes and material.
func (s Step) Brings() []Base {
	var p struct {
		Base
		From       *Base             `json:"from"`
		Selections []json.RawMessage `json:"selections"`
		Runes      []Base            `json:"runes"`
		Material   *Base             `json:"material"`
	}
	if json.Unmarshal(s.Params, &p) != nil {
		return nil
	}
	switch {
	case s.Kind == "template":
		all := []Base{p.Base}
		for _, a := range p.Selections {
			var pick struct {
				Record *Base `json:"record"`
			}
			if json.Unmarshal(a, &pick) == nil && pick.Record != nil {
				all = append(all, *pick.Record)
			}
		}
		return all
	case s.Kind == "equip":
		all := append([]Base{p.Base}, p.Runes...)
		if p.Material != nil {
			all = append(all, *p.Material)
		}
		return all
	case s.Kind == "add" && p.From != nil:
		return []Base{*p.From}
	}
	return nil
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
