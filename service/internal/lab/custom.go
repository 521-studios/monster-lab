package lab

import (
	"encoding/json"
	"math"
	"slices"
	"strings"
)

// newestSchema is the newest shape of a creature the Lab knows.
const newestSchema = 1.4

// numbers are what a whole stat block has, in the order and words that a missing one is named in.
// web/src/whole.js has the same list, for the app that asks: both pass api/testdata/whole.json.
var numbers = []struct {
	group string // its name if all of it is missing
	names []string
	paths []string
}{
	{"", []string{"level"}, []string{"creature_type.level"}},
	{"", []string{"AC"}, []string{"defense.ac.value"}},
	{"", []string{"HP"}, []string{"defense.hitpoints.0.hp"}},
	{"", []string{"Perception"}, []string{"senses.perception.value"}},
	{"saves", []string{"Fort", "Ref", "Will"}, []string{"defense.saves.fort.value", "defense.saves.ref.value", "defense.saves.will.value"}},
	{"attribute modifiers", []string{"Str", "Dex", "Con", "Int", "Wis", "Cha"}, []string{"statistics.str", "statistics.dex", "statistics.con", "statistics.int", "statistics.wis", "statistics.cha"}},
}

// Missing names the numbers that a creature lacks, or none. Each must be a whole number that a float64 and JavaScript hold exactly.
func Missing(creature any) []string {
	var all []string
	for _, n := range numbers {
		var gone []string
		for i, path := range n.paths {
			v, ok := at(creature, "stat_block."+path).(float64)
			if !ok || v != math.Trunc(v) || math.Abs(v) >= 1<<53 {
				gone = append(gone, n.names[i])
			}
		}
		if n.group != "" && len(gone) == len(n.names) {
			gone = []string{n.group}
		}
		all = append(all, gone...)
	}
	return all
}

// at is what's at a path of keys, where 0 is the first in a list, or nil.
func at(v any, path string) any {
	for key := range strings.SplitSeq(path, ".") {
		switch x := v.(type) {
		case map[string]any:
			v = x[key]
		case []any:
			if key != "0" || len(x) == 0 {
				return nil
			}
			v = x[0]
		default:
			return nil
		}
	}
	return v
}

// StartFrom makes creature, a whole one that another app keeps, what c starts from.
func (c *Creature) StartFrom(creature json.RawMessage) error {
	var doc map[string]any
	if !storable(creature) || json.Unmarshal(creature, &doc) != nil || doc == nil {
		return invalid("base.json must be a creature, nested at most %d deep", maxDepth)
	}
	name, _ := doc["name"].(string)
	edition, _ := doc["edition"].(string)
	version, ok := doc["schema_version"].(float64)
	switch {
	case !shortText(strings.TrimSpace(name)):
		return invalid("base.json needs a name of 1 to %d characters", maxText)
	case edition != "remastered" && edition != "legacy":
		return invalid("base.json needs an edition, remastered or legacy")
	case !ok:
		return invalid("base.json needs a schema_version, a number")
	case version > newestSchema:
		return invalid("this creature is in a newer format than the Lab knows (%v)", version)
	}
	if gone := Missing(doc); gone != nil {
		return invalid("this creature needs a whole stat block. Missing: %s", strings.Join(gone, ", "))
	}
	c.Custom, c.customName = creature, strings.TrimSpace(name)
	return c.checkRoadmap()
}

// NameTemplates puts the templates that were applied in front of the name of a creature that starts from another app's
// or from scratch, as that app has nothing else to tell from. Not if the GM renamed another app's creature; one from
// scratch has no name to compare with. Elite and Weak go first, as in Encounter Builder's withTemplates.
func (c *Creature) NameTemplates() {
	if c.Base != nil || c.Custom != nil && c.Name != c.customName {
		return
	}
	var first, rest []string
	for i, r := range c.Finished.Results {
		if c.Steps[i].Kind != "template" || r.Status != Applied {
			continue
		}
		var p struct {
			Name string `json:"name"`
		}
		_ = json.Unmarshal(c.Steps[i].Params, &p) // validate has read it
		word, to := strings.TrimSpace(p.Name), &rest
		same := func(s string) bool { return strings.EqualFold(s, word) }
		if same("Elite") || same("Weak") {
			to = &first
		}
		if word != "" && !slices.ContainsFunc(*to, same) {
			*to = append(*to, word)
		}
	}
	words := append(first, rest...)
	name := c.Name
	for hit := true; hit; { // those it starts with already
		hit = false
		for _, w := range words {
			if n := len(w) + 1; len(name) > n && strings.EqualFold(name[:n], w+" ") {
				name, hit = name[n:], true
			}
		}
	}
	c.Name = strings.Join(append(words, name), " ")
}
