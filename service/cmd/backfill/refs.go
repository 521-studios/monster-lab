package main

import (
	"bytes"
	"encoding/json"
	"fmt"
	"maps"
	"slices"
	"strings"

	"github.com/521studios/monster-lab/internal/lab"
)

const (
	ambiguous = "ambiguous"
	entryGone = "the entry is gone"
	noMatch   = "no match"
)

// The entry types each kind of ref can name.
var (
	creatureTypes = []string{"monsters", "npcs"}
	itemTypes     = []string{"equipment", "weapons", "armor", "shields"}
	stepTypes     = map[string][]string{
		"template": {"monster_templates"},
		"equip":    itemTypes,
		"unequip":  itemTypes,
		"add":      slices.Concat(creatureTypes, itemTypes), // from: who it's borrowed from, or a Strike's weapon
	}
)

// left is a game_id that stays without an entry id, and where it is.
type left struct {
	path, name, gameID, reason string
	candidates                 []candidate
}

// result counts one creature's ids. filled is how many this pass gave an entry id.
type result struct {
	had, filled int
	left        []left
}

// fill gives each of c's refs the entry id that answers settle. It replaces what it
// changes, so a shallow copy of c keeps the original as it was.
func fill(c *lab.Creature, answers map[string]answer) (result, error) {
	var res result
	if c.Base != nil {
		b := *c.Base
		if b.EntryID != "" {
			res.had++
		} else {
			b.EntryID = res.pick("base", "", b.GameID, creatureTypes, answers)
		}
		c.Base = &b
	}
	c.Steps = slices.Clone(c.Steps)
	for i, s := range c.Steps {
		path := fmt.Sprintf("steps[%d] %s", i, s.Kind)
		dec := json.NewDecoder(bytes.NewReader(s.Params))
		dec.UseNumber() // keep numbers exactly as stored
		var p map[string]any
		if err := dec.Decode(&p); err != nil {
			return res, fmt.Errorf("%s: %w", path, err)
		}
		before := res.filled
		res.walk(p, path, stepTypes[s.Kind], answers)
		if res.filled == before {
			continue // not even its spacing changes
		}
		b, err := json.Marshal(p)
		if err != nil {
			return res, fmt.Errorf("%s: %w", path, err)
		}
		c.Steps[i].Params = b
	}
	return res, nil
}

// snapshots are the params that hold a copy of published JSON, or anything a GM typed.
var snapshots = []string{"item", "value", "json"}

// walk fills v in place, at any depth outside a snapshot.
func (r *result) walk(v any, path string, types []string, answers map[string]answer) {
	switch v := v.(type) {
	case []any:
		for i, e := range v {
			r.walk(e, fmt.Sprintf("%s[%d]", path, i), types, answers)
		}
	case map[string]any:
		for _, k := range slices.Sorted(maps.Keys(v)) { // sorted: the same report every run
			if slices.Contains(snapshots, k) {
				continue
			}
			id, ok := v[k].(string)
			if !ok {
				r.walk(v[k], path+"."+k, types, answers)
				continue
			}
			entryKey, want := "entry_id", types
			switch k {
			case "game_id":
			case "replacement_game_id": // a template's spell swap
				entryKey, want = "replacement_entry_id", []string{"spells"}
			default:
				continue
			}
			if have, _ := v[entryKey].(string); have != "" {
				r.had++
				continue
			}
			name, _ := v["name"].(string)
			if got := r.pick(path+"."+k, name, id, want, answers); got != "" {
				v[entryKey] = got
			}
		}
	}
}

// pick returns the entry id for gameID, or "" after noting why there is none. The index
// settles an id that only one entry has; types choose between several.
func (r *result) pick(path, name, gameID string, types []string, answers map[string]answer) string {
	a := answers[gameID]
	id := a.EntryID
	if id == "" {
		id = choose(a.Candidates, types)
	}
	if id != "" {
		r.filled++
		return id
	}
	l := left{path: path, name: name, gameID: gameID, reason: noMatch, candidates: a.Candidates}
	if a.Gone {
		l.reason = entryGone
	} else if len(a.Candidates) > 0 {
		l.reason = ambiguous
	}
	r.left = append(r.left, l)
	return ""
}

// choose returns the one candidate that types allow, or "". Of an equipment and a weapon it
// takes the weapon, the record the API has always served for that id.
func choose(all []candidate, types []string) string {
	fit := slices.DeleteFunc(slices.Clone(all), func(c candidate) bool { return !slices.Contains(types, c.Type) })
	slices.SortFunc(fit, func(a, b candidate) int { return strings.Compare(b.Type, a.Type) }) // weapons before equipment
	if len(fit) == 1 || len(fit) == 2 && fit[0].Type == "weapons" && fit[1].Type == "equipment" {
		return fit[0].EntryID
	}
	return ""
}
