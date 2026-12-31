package api

import (
	"bytes"
	"encoding/json"
	"log/slog"
	"strings"
	"testing"
)

// A creature kept in the browser is copied to an account whole, once however often it's sent.
func TestCopyIn(t *testing.T) {
	c := newClient(t)
	const of, base = `"copy_of":"01MB6MF1HAMT0AKRMWB916MECP"`, `"base":{"game_id":"g1","version":"1.4"}`
	const steps = `"steps":[{"id":"01MB6MF1HAMT0AKRMWB916MEC0","v":1,"on":true,"kind":"template","params":{"game_id":"abc","version":"1.4","name":"Elite"}},` +
		`{"id":"01MB6MF1HAMT0AKRMWB916MEC1","v":1,"on":false,"kind":"template","params":{"game_id":"no","version":"1.4","name":"Ghost"}}]`
	body := `{"name":"Boss",` + base + `,` + steps + `,` + of + `}`
	made := c.do("POST", "", body, 201)
	if made.Name != "Boss" || made.kinds() != "template template" || !made.Steps[0].On || made.Steps[1].On || made.Level == nil || *made.Level != 3 {
		t.Fatalf("copied as %+v", made)
	}
	if made.ID == "01MB6MF1HAMT0AKRMWB916MECP" {
		t.Error("the browser's id was used")
	}
	c.do("POST", "/"+made.ID+"/steps", bonus, 201)
	if again := c.do("POST", "", body, 200); again.ID != made.ID || len(again.Steps) != 3 {
		t.Errorf("sent again: %s with %d steps, not %s with what's been done since", again.ID, len(again.Steps), made.ID)
	}
	if changed := c.do("POST", "", strings.Replace(body, "Boss", "Chief", 1), 201); changed.ID == made.ID {
		t.Error("one changed since took the first one's place")
	}
	var other creatureJSON
	if err := json.Unmarshal(c.as("bob", "POST", "", body, 201), &other); err != nil || other.ID == made.ID {
		t.Errorf("someone else's copy: %s, %v", other.ID, err)
	}
	if plain := c.do("POST", "", `{"name":"Boss",`+base+`,`+steps+`}`, 201); plain.ID == made.ID || len(plain.Steps) != 2 {
		t.Errorf("without copy_of: %+v", plain)
	}

	twice := strings.Replace(body, "Boss", "Twin", 1)
	c.db.conflicts = 1
	c.do("POST", "", twice, 409) // the other one isn't there yet
	var first creatureJSON
	c.db.beforeWrite = func() { first = c.do("POST", "", twice, 201) }
	if second := c.do("POST", "", twice, 200); second.ID != first.ID {
		t.Errorf("sent twice at once: %s and %s", first.ID, second.ID)
	}

	for _, bad := range []string{
		`{"name":"Boss",` + base + `,"copy_of":"x"}`,
		`{"name":" ",` + base + `,` + of + `}`,
		`{"name":"Boss","base":{"json":{}},` + of + `}`,
		`{"name":"Boss",` + base + `,"steps":[{"id":"01MB6MF1HAMT0AKRMWB916MEC0","v":1,"kind":"template","params":{"game_id":"abc","version":"1.4","name":"Elite"}}],` + of + `}`, // no on
		`{"name":"Boss",` + base + `,"steps":[{"id":"01MB6MF1HAMT0AKRMWB916MEC0","v":1,"on":true,"kind":"nonsense","params":{}}],` + of + `}`,
	} {
		c.do("POST", "", bad, 400)
	}
}

const marker = "XYZZYMARKER"

// What someone writes in a creature never reaches the log (521-architect monster-lab.md §5.1).
func TestLogsQuoteNoCreature(t *testing.T) {
	old := slog.Default()
	t.Cleanup(func() { slog.SetDefault(old) })
	var log bytes.Buffer
	slog.SetDefault(slog.New(slog.NewTextHandler(&log, nil)))

	c := newClient(t)
	step := func(id, kind, params string) string {
		return `{"id":"01MB6MF1HAMT0AKRMWB916MEC` + id + `","v":1,"on":true,"kind":"` + kind + `","params":` + params + `}`
	}
	template := func(id, game string) string {
		return step(id, "template", `{"game_id":"`+game+`","version":"1.4","name":"`+marker+`","selections":[{"id":"`+marker+`"}]}`)
	}
	name := step("0", "set", `{"target":"name","value":"`+marker+`"}`)
	record := func(base string, steps ...string) string {
		return `{"name":"` + marker + `","base":` + base + `,"steps":[` + strings.Join(steps, ",") + `]}`
	}
	const goblin = `{"game_id":"g1","version":"1.4"}`
	doc := ownCreature(map[string]any{"offense": map[string]any{"offensive_actions": marker}})
	doc["name"] = marker
	named, _ := json.Marshal(doc)
	whole := `{"json":` + string(named) + `}`
	for _, body := range []string{
		record(goblin, name, template("1", "no"), template("2", "hopeless")),
		record(`{"game_id":"odd","version":"1.4"}`, step("1", "add", `{"section":"/stat_block/offense/offensive_actions","item":{"name":"`+marker+`","text":"`+marker+`"}}`)),
		record(whole, name, template("1", "hopeless")),
		record(`{"game_id":"guard","version":"1.0"}`, step("1", "equip", `{"game_id":"chain","version":"1.0","name":"W","runes":[{"game_id":"winged","version":"1.0","name":"W","choices":{"to":"`+marker+`"}}]}`)),
	} {
		for _, path := range []string{"/api/ml/replay", "/api/ml/creatures"} {
			if rec := c.send("ann", "POST", path, body); rec.Code >= 300 && (path == "/api/ml/replay" || !strings.Contains(body, `"json"`)) {
				t.Errorf("%s %s: %d %s", path, body, rec.Code, rec.Body)
			}
		}
	}
	made := c.do("POST", "", record(goblin, template("1", "broken")), 201)
	c.rules.fixed = true
	c.do("GET", "/"+made.ID, "", 200)
	c.rules.fixed, c.rules.build = false, "next"
	c.do("GET", "/"+made.ID, "", 200) // it lost a step
	c.rules.down, c.rules.build = true, "last"
	c.do("POST", "/"+made.ID+"/steps", `{"kind":"set","params":{"target":"name","value":"`+marker+`"}}`, 201)
	// Its first items were kept from before, so putting the rune on is what fails.
	c.do("POST", "", record(`{"game_id":"guard","version":"1.0"}`, step("1", "equip", `{"game_id":"chain","version":"1.0","name":"W","runes":[{"game_id":"potency","version":"1.0","name":"W","choices":{"to":"`+marker+`"}}]}`)), 201)

	got := log.String()
	if strings.Contains(got, marker) {
		t.Errorf("the log quotes the creature:\n%s", got)
	}
	for _, want := range []string{"replay: refused", "replay: lost something", "replay: step", "template 01MB6MF1HAMT0AKRMWB916MEC1"} {
		if !strings.Contains(got, want) {
			t.Errorf("no %q in the log:\n%s", want, got)
		}
	}
}
