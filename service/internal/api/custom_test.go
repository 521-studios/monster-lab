package api

import (
	"encoding/json"
	"os"
	"slices"
	"strings"
	"testing"

	"github.com/521studios/monster-lab/internal/lab"
)

func ownCreature(set map[string]any) map[string]any {
	value := func(n int) map[string]any { return map[string]any{"value": n} }
	block := map[string]any{
		"creature_type": map[string]any{"level": 3},
		"senses":        map[string]any{"perception": value(9)},
		"statistics":    map[string]any{"str": 1, "dex": 1, "con": 1, "int": 1, "wis": 1, "cha": 1},
		"defense": map[string]any{
			"ac": value(18), "hitpoints": []any{map[string]any{"hp": 40}},
			"saves": map[string]any{"fort": value(8), "ref": value(8), "will": value(8)},
		},
	}
	for path, v := range set {
		keys := strings.Split(path, ".")
		in := any(block)
		for _, k := range keys[:len(keys)-1] {
			if list, ok := in.([]any); ok {
				in = list[0]
			} else {
				in = in.(map[string]any)[k]
			}
		}
		in.(map[string]any)[keys[len(keys)-1]] = v
	}
	return map[string]any{"name": "Marsh Hag", "edition": "remastered", "schema_version": 1.4, "stat_block": block}
}

// The cases in testdata/whole.json, which web/src/whole.test.js runs too.
func TestMissing(t *testing.T) {
	raw, err := os.ReadFile("testdata/whole.json")
	if err != nil {
		t.Fatal(err)
	}
	for _, tc := range parse[[]struct {
		About   string
		Set     map[string]any
		Missing []string
	}](t, raw) {
		b, _ := json.Marshal(ownCreature(tc.Set))
		if got := lab.Missing(parse[any](t, b)); !slices.Equal(got, tc.Missing) {
			t.Errorf("%s: %q, want %q", tc.About, got, tc.Missing)
		}
	}
}

// A whole creature that another app keeps can be what a record starts from.
func TestReplayCustomBase(t *testing.T) {
	c := newClient(t)
	type answer struct {
		Replay  string
		Results []lab.Result
		Level   *int
		Mixed   bool
		Desc    string `json:"error_description"`
		JSON    map[string]json.RawMessage
		Ref     map[string]json.RawMessage
	}
	run := func(name string, base any, steps string, want int) answer {
		t.Helper()
		b, err := json.Marshal(map[string]any{"name": name, "base": base, "steps": json.RawMessage("[" + steps + "]")})
		if err != nil {
			t.Fatal(err)
		}
		return parse[answer](t, c.at("", "POST", "/api/ml/replay", string(b), want))
	}
	id := func(n string) string { return "01ARZ3NDEKTSV4RRFFQ69G5F" + n }
	template := func(n, entry, name string, on bool) string {
		b, _ := json.Marshal(map[string]any{"id": id(n), "v": 1, "kind": "template", "on": on, "params": map[string]any{"game_id": entry, "version": "1.0", "name": name}})
		return string(b)
	}
	own := func(more map[string]any) map[string]any {
		doc := ownCreature(nil)
		for k, v := range more {
			if doc[k] = v; v == nil {
				delete(doc, k)
			}
		}
		return map[string]any{"json": doc}
	}

	// Its lab_ids go, what the app put on it stays, and it's not a published creature's ref.
	tagged := own(map[string]any{"lab": "x", "extra": []any{map[string]any{"name": "Aura", "value": 1, "lab_id": "old.aura.0"}}})
	bonus := `{"id":"` + id("A1") + `","v":1,"kind":"bonus","on":true,"params":{"target":"/extra/@base.aura.0/value","amount":2,"on":"value"}}`
	a := run("Marsh Hag", tagged, bonus, 200)
	if a.Replay != "done" || a.Results[0].Status != lab.Applied || string(a.JSON["extra"]) != `[{"name":"Aura","value":3}]` || string(a.JSON["lab"]) != `"x"` || a.Ref == nil || len(a.Ref) != 0 || *a.Level != 3 {
		t.Errorf("a bonus: %+v", a)
	}
	if a := run("Marsh Hag", tagged, "", 200); len(a.Ref) != 0 || a.Ref == nil || string(a.JSON["name"]) != `"Marsh Hag"` {
		t.Errorf("unchanged: %+v", a)
	}

	// The name has the applied templates in front, unless the GM gave it one.
	ghoul, elite, off, refused := template("B1", "a", "Ghoul", true), template("B2", "b", "Elite", true), template("B3", "c", "Weak", false), template("B4", "no", "Ghost", true)
	for _, tc := range []struct{ name, base, steps, want string }{
		{"Marsh Hag", "Marsh Hag", strings.Join([]string{ghoul, elite, off, refused}, ","), "Elite Ghoul Marsh Hag"},
		{"Marsh Hag", " Marsh Hag ", elite, "Elite Marsh Hag"},
		{"Marsh Hag", "Marsh Hag", elite + "," + template("B5", "b", "Elite", true), "Elite Marsh Hag"},
		{"elite Marsh Hag", "elite Marsh Hag", ghoul + "," + elite, "Elite Ghoul Marsh Hag"},
		{"Elite", "Elite", elite, "Elite Elite"},
		{"Old Nan", "Marsh Hag", elite, "Old Nan"},
	} {
		if a := run(tc.name, own(map[string]any{"name": tc.base}), tc.steps, 200); string(a.JSON["name"]) != `"`+tc.want+`"` {
			t.Errorf("%s from %q = %s, want %s", tc.name, tc.base, a.JSON["name"], tc.want)
		}
	}

	// One from scratch always has them, as it has no name to compare with. Its block is named too.
	road := strings.Replace(roadmap, "{", `{"id":"`+id("E1")+`","v":1,"on":true,`, 1)
	for steps, want := range map[string]string{road: `"Bog Thing"`, road + "," + ghoul + "," + elite: `"Elite Ghoul Bog Thing"`} {
		a := run("Bog Thing", nil, steps, 200)
		block := parse[map[string]json.RawMessage](t, a.JSON["stat_block"])
		if string(a.JSON["name"]) != want || string(block["name"]) != want || len(a.Ref) != 0 || a.Ref == nil {
			t.Errorf("from scratch: name %s, block %s, ref %v; want %s", a.JSON["name"], block["name"], a.Ref, want)
		}
	}

	// Its own licence stays, and counts.
	sword := `{"id":"` + id("C1") + `","v":1,"kind":"add","on":true,"params":{"section":"/stat_block/gear","item":{"name":"sword"},"from":{"game_id":"oldsword","version":"1.0","name":"Longsword"}}}`
	orc := map[string]any{"name": "ORC Notice", "sections": []any{map[string]any{"name": "My book"}}}
	if a := run("Marsh Hag", own(map[string]any{"license": orc}), sword, 200); !a.Mixed || credits(parse[map[string]any](t, a.JSON["license"])) != "ORC Notice[My book, OPEN GAME LICENSE Version 1.0a[Core Rulebook]]" {
		t.Errorf("mixed %v, %s", a.Mixed, a.JSON["license"])
	}
	// One that comes mixed keeps what it says is under which, and is under both if it doesn't say.
	both := func(more ...any) map[string]any {
		ogl := map[string]any{"name": "OPEN GAME LICENSE Version 1.0a", "sections": []any{}}
		return own(map[string]any{"license": map[string]any{"name": "ORC Notice", "sections": append([]any{ogl}, more...)}})
	}
	says := map[string]any{"name": "What is under which licence", "sections": []any{
		map[string]any{"name": "Under the ORC License", "text": "Ogre"}, map[string]any{"name": "Under the Open Game License", "text": "Ghoul template"},
	}}
	odd := both()
	odd["json"].(map[string]any)["sources"] = map[string]any{"name": 5}
	for _, tc := range []struct {
		base     map[string]any
		steps    string
		orc, ogl string
	}{
		{both(), "", "Marsh Hag", "Marsh Hag"},
		{odd, "", "Marsh Hag", "Marsh Hag"},
		{both(says), "", "Ogre", "Ghoul template"},
		{both(says), sword, "Ogre", "Ghoul template, sword from Longsword"},
	} {
		if x, y := underEach(parse[map[string]any](t, run("Marsh Hag", tc.base, tc.steps, 200).JSON["license"])); x != tc.orc || y != tc.ogl {
			t.Errorf("arrived mixed: ORC %q, OGL %q; want %q, %q", x, y, tc.orc, tc.ogl)
		}
	}
	if a := run("Marsh Hag", own(nil), sword, 200); a.Mixed || credits(parse[map[string]any](t, a.JSON["license"])) != "OPEN GAME LICENSE Version 1.0a[Core Rulebook]" {
		t.Errorf("with none: mixed %v, %s", a.Mixed, a.JSON["license"])
	}

	// It prints no options, even if it was copied from a creature that does.
	if a := run("Marsh Hag", own(map[string]any{"options": []any{map[string]any{"id": "x"}}}), `{"id":"`+id("D1")+`","v":1,"kind":"option","on":true,"params":{"option":"x"}}`, 200); a.Results[0].Status != lab.Failed {
		t.Errorf("an option: %+v", a.Results)
	}

	deep := any(1)
	for range 100 {
		deep = []any{deep}
	}
	lacking := ownCreature(map[string]any{"defense.ac.value": nil, "defense.saves": nil})
	for _, tc := range []struct {
		base any
		want string
	}{
		{map[string]any{"json": lacking}, "Missing: AC, saves"},
		{own(map[string]any{"name": " "}), "name"},
		{own(map[string]any{"edition": nil}), "edition"},
		{own(map[string]any{"edition": "third"}), "edition"},
		{own(map[string]any{"schema_version": nil}), "schema_version"},
		{own(map[string]any{"schema_version": 1.5}), "newer"},
		{own(map[string]any{"license": "ORC"}), "license"},
		{own(map[string]any{"deep": deep}), "nested"},
		{map[string]any{"json": nil}, "must be a creature"},
		{map[string]any{"json": []any{}}, "must be a creature"},
		{map[string]any{"json": ownCreature(nil), "game_id": "g1", "version": "1.4"}, "not both"},
	} {
		if a := run("Marsh Hag", tc.base, "", 400); !strings.Contains(a.Desc, tc.want) {
			t.Errorf("%q, want %q", a.Desc, tc.want)
		}
	}
	if a := run("Marsh Hag", own(map[string]any{"schema_version": 1.0}), elite, 200); a.Results[0].Status != lab.Applied {
		t.Errorf("an older format: %+v", a)
	}
	run("Marsh Hag", own(nil), strings.Replace(roadmap, "{", `{"id":"`+id("E1")+`","v":1,"on":true,`, 1), 400)
	b, _ := json.Marshal(map[string]any{"name": "X", "base": own(nil)})
	c.at("ann", "POST", "/api/ml/creatures", string(b), 400) // the Lab keeps none
}
