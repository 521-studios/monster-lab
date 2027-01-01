package replay

import (
	"bytes"
	"cmp"
	"context"
	"encoding/json"
	"maps"
	"math"
	"slices"
	"strings"

	"github.com/521studios/monster-lab/internal/lab"
)

// under is the part of a mixed creature's licence that says what is under which one, a part for each. It has no
// license of its own, so nothing takes it for a whole one.
const under = "What is under which licence"

type licenceName struct{ notice, name, mark string }

var licenceNames = []licenceName{
	{"ORC Notice", "Under the ORC License", "ORC"},
	{"OPEN GAME LICENSE Version 1.0a", "Under the Open Game License", "OGL"},
}

// piece is what an entry says about where it's from.
type piece struct {
	Name    string          `json:"name"`
	Licence *licence        `json:"license"`
	Sources json.RawMessage `json:"sources"` // any shape, in another app's creature
}

// book is the first of its sources. "" if it has none.
func (p piece) book() string {
	var sources []struct {
		Name string `json:"name"`
	}
	if json.Unmarshal(p.Sources, &sources) != nil || len(sources) == 0 {
		return ""
	}
	return sources[0].Name
}

// has reports whether l is the licence of that name, or has it whole inside it.
func (l *licence) has(notice string) bool {
	return l != nil && (l.Name == notice || slices.ContainsFunc(l.Sections, func(s licence) bool { return s.Name == notice }))
}

// attribute says in doc's licence what is under which one, if it's under both: what c starts from, and what each applied
// step brings in. It's written afresh each time, but a creature of another app's keeps what its own says.
func (r *Replayer) attribute(ctx context.Context, c *lab.Creature, results []lab.Result, doc json.RawMessage) (json.RawMessage, error) {
	var fields map[string]json.RawMessage
	var l *licence
	if err := json.Unmarshal(doc, &fields); err != nil {
		return nil, err
	}
	if raw := fields["license"]; raw != nil {
		if err := json.Unmarshal(raw, &l); err != nil {
			return nil, err
		}
	}
	for _, n := range licenceNames {
		if !l.has(n.notice) {
			return doc, nil
		}
	}

	names := make([][]string, len(licenceNames))
	add := func(p piece, name, on string) { // on: the one its mark says, or "" for all of p's
		if book := p.book(); book != "" {
			name += " (" + book + ")"
		}
		name = plain(name)
		for i, n := range licenceNames {
			if (on == n.mark || on == "" && p.Licence.has(n.notice)) && !slices.Contains(names[i], name) {
				names[i] = append(names[i], name)
			}
		}
	}
	read := func(b lab.Base) (p piece, err error) {
		d, err := r.entry(ctx, b)
		if err == nil {
			err = json.Unmarshal(d, &p)
		}
		return p, err
	}

	said := map[mark]int{} // the marked parts that are listed already
	was := slices.IndexFunc(l.Sections, func(s licence) bool { return s.Name == under })
	switch {
	case was >= 0:
		for i, n := range licenceNames {
			for _, s := range l.Sections[was].Sections {
				if s.Name == n.name && s.Text != "" {
					names[i] = append(names[i], s.Text)
				}
			}
		}
		l.Sections = slices.Delete(l.Sections, was, was+1)
		all := marks(c.Custom)
		for i, n := range licenceNames {
			text := ", " + strings.Join(names[i], ", ") + ", "
			for _, m := range all { // the app may have added one since
				name := ", " + plain(m.name)
				if n.mark == m.licence && (strings.Contains(text, name+", ") || strings.Contains(text, name+" from ") || strings.Contains(text, name+" (")) {
					said[m]++
				}
			}
		}
	case c.Base != nil:
		p, err := read(*c.Base)
		if err != nil {
			return nil, err
		}
		add(p, p.Name, "")
	case c.Custom != nil:
		var p piece
		if err := json.Unmarshal(c.Custom, &p); err != nil {
			return nil, err
		}
		add(p, p.Name, "")
	}
	for i, res := range results {
		s := c.Steps[i]
		if res.Status != lab.Applied {
			continue
		}
		if s.Kind == "roadmap" {
			from, book := orc, "GM Core"
			if s.Edition() == "legacy" {
				from, book = ogl, "Gamemastery Guide"
			}
			var p piece
			if err := json.Unmarshal(from, &p.Licence); err != nil {
				return nil, err
			}
			add(p, "the creature-building rules ("+book+")", "")
			continue
		}
		for i, b := range s.Brings() {
			if b == (lab.Base{}) {
				continue
			}
			p, err := read(b)
			if err != nil {
				return nil, err
			}
			name, on := p.Name, "" // a deity's
			if i == 0 {
				name = pieceName(s, p.Name)
				if s.Kind == "add" {
					on = markOf(s)
					for _, m := range marks(s.Params) {
						if m.licence == on {
							said[m]++
						}
					}
				}
			}
			add(p, name, on)
		}
	}

	// Parts of the creature that their book says are under one of them.
	for _, m := range marks(doc) {
		i := slices.IndexFunc(licenceNames, func(n licenceName) bool { return n.mark == m.licence })
		if said[m]--; said[m] < 0 && i >= 0 && m.name != "" {
			said[m] = math.MaxInt // once is enough
			names[i] = append(names[i], plain(m.name))
		}
	}

	section := licence{Name: under, Type: "section"}
	for i, n := range licenceNames {
		section.Sections = append(section.Sections, licence{Name: n.name, Type: "section", Text: strings.Join(names[i], ", ")})
	}
	l.Sections = append(l.Sections, section)
	var err error
	if fields["license"], err = json.Marshal(l); err != nil {
		return nil, err
	}
	return json.Marshal(fields)
}

// mark is a part's licensed_under, and its name if it has one, as pieceName has it.
type mark struct{ name, licence string }

// marks is each one in doc, in order.
func marks(doc json.RawMessage) (all []mark) {
	if !bytes.Contains(doc, []byte(`"licensed_under"`)) {
		return nil
	}
	var v any
	_ = json.Unmarshal(doc, &v) // it has been read before
	var walk func(any)
	walk = func(v any) {
		switch x := v.(type) {
		case []any:
			for _, e := range x {
				walk(e)
			}
		case map[string]any:
			name, _ := x["name"].(string)
			if w, _ := x["weapon"].(string); w != "" { // a Strike's name is only Melee or Ranged
				name = w
			}
			if on, _ := x["licensed_under"].(string); on != "" {
				all = append(all, mark{name, on})
			}
			for _, k := range slices.Sorted(maps.Keys(x)) {
				walk(x[k])
			}
		}
	}
	walk(v)
	return all
}

// markOf is the licence that what an add step brings is marked with, or "".
func markOf(s lab.Step) string {
	type part struct {
		On string `json:"licensed_under"`
	}
	var p struct {
		Item struct {
			part
			Ability, Attack part
		} `json:"item"`
	}
	_ = json.Unmarshal(s.Params, &p)
	on := cmp.Or(p.Item.On, p.Item.Ability.On, p.Item.Attack.On)
	if !slices.ContainsFunc(licenceNames, func(n licenceName) bool { return n.mark == on }) {
		return ""
	}
	return on
}

// pieceName is what s brings from the entry of that name: "Ghoul template", "Longsword", "Rend from Troll".
func pieceName(s lab.Step, entry string) string {
	var p struct {
		Type string `json:"type"`
		Item struct {
			Name    string                        `json:"name"`
			Ability struct{ Name string }         `json:"ability"`
			Attack  struct{ Name, Weapon string } `json:"attack"`
		} `json:"item"`
	}
	_ = json.Unmarshal(s.Params, &p) // with no name to give, it's the entry's
	switch {
	case s.Kind == "template" && p.Type == "monster_families":
		return entry + " family"
	case s.Kind == "template":
		return entry + " template"
	case s.Kind != "add":
		return entry
	}
	for _, name := range []string{p.Item.Attack.Weapon, p.Item.Attack.Name, p.Item.Ability.Name, p.Item.Name} {
		if name != "" && !strings.EqualFold(name, entry) {
			return name + " from " + entry
		} else if name != "" {
			break
		}
	}
	return entry
}
