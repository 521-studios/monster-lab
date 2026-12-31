package api

import (
	"bytes"
	"encoding/json"
	"fmt"
	"log/slog"
	"strings"
	"testing"
	"time"

	"github.com/521studios/monster-lab/internal/lab"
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

type copyJSON struct {
	Copy *struct {
		Refused string
		Base    json.RawMessage
		Steps   []json.RawMessage
		Credits []lab.Credit
		Copied  []string
	}
}

// Anyone may make their own copy of a shared creature, which keeps the author's line (521-architect monster-lab.md §5.2).
func TestCopyShared(t *testing.T) {
	c := newClient(t)
	offered := func(sub, id string) copyJSON {
		t.Helper()
		return parse[copyJSON](t, c.as(sub, "GET", "/"+id+"/shared", "", 200))
	}
	// body is what the page sends to make the copy that sub was offered.
	body := func(got copyJSON, name string) string {
		t.Helper()
		if got.Copy == nil || got.Copy.Refused != "" {
			t.Fatalf("no copy was offered: %+v", got.Copy)
		}
		b, _ := json.Marshal(map[string]any{"name": name, "base": got.Copy.Base, "steps": got.Copy.Steps, "credits": got.Copy.Credits, "copied": got.Copy.Copied})
		return string(b)
	}
	lines := func(raw []byte) int { return strings.Count(string(raw), "©") }
	made := func(sub, b string) (out struct {
		creatureJSON
		Original bool
	}) {
		t.Helper()
		if err := json.Unmarshal(c.as(sub, "POST", "", b, 201), &out); err != nil {
			t.Fatal(err)
		}
		return out
	}

	src := c.do("POST", "", fromBook, 201).ID
	p := "/" + src
	c.do("POST", p+"/steps", tmpl("elite"), 201)
	c.do("POST", p+"/steps", `{"kind":"set","params":{"target":"/stat_block/x","value":"SECRET"}}`, 201)
	off := c.do("POST", p+"/steps", `{"kind":"set","params":{"target":"/stat_block/y","value":"UNSEEN"}}`, 201).Steps
	c.do("PATCH", p+"/steps/"+off[2].ID, `{"on":false}`, 200)
	c.as("ann", "PUT", p+"/share", `{"author_name":"Ann"}`, 200)

	first := offered("", src)
	if len(first.Copy.Steps) != 2 || len(first.Copy.Copied) != 2 || strings.Contains(body(first, "x"), "UNSEEN") {
		t.Fatalf("offered %s", body(first, "x"))
	}
	year := time.Now().UTC().Year()
	if want := (lab.Credit{Title: "Boss goblin", Author: "Ann", Year: year}); len(first.Copy.Credits) != 1 || first.Copy.Credits[0] != want {
		t.Fatalf("credits %+v", first.Copy.Credits)
	}

	// Someone who changes nothing gets no line of their own, and the author's stays.
	bob := made("bob", body(first, "Boss goblin"))
	if bob.Original {
		t.Fatal("an unchanged copy is the copier's")
	}
	bp := "/" + bob.ID
	c.as("bob", "PUT", bp+"/share", `{"author_name":"Bob"}`, 200)
	if raw := c.as("bob", "GET", bp, "", 200); lines(raw) != 1 || !strings.Contains(string(raw), "Ann") {
		t.Fatalf("an unchanged copy, shared: %s", raw)
	}
	// Renaming it, or taking the author's changes off, is still nothing of theirs.
	c.as("bob", "PATCH", bp, `{"name":"Mine"}`, 200)
	c.as("bob", "PATCH", bp+"/steps/"+bob.Steps[1].ID, `{"on":false}`, 200)
	if raw := c.as("", "GET", bp+"/shared", "", 200); lines(raw) != 1 {
		t.Fatalf("less than what was copied: %s", raw)
	}
	c.as("bob", "PATCH", bp+"/steps/"+bob.Steps[1].ID, `{"on":true,"params":{"value":"NEW","target":"/stat_block/x"}}`, 200)
	raw := c.as("cat", "GET", bp+"/ref", "", 200)
	var ref struct {
		JSON struct {
			Credits []lab.Credit `json:"lab_credits"`
		}
	}
	if err := json.Unmarshal(raw, &ref); err != nil || len(ref.JSON.Credits) != 2 || ref.JSON.Credits[1] != (lab.Credit{Title: "Mine", Author: "Bob", Year: year}) {
		t.Fatalf("a changed copy's ref: %s", raw)
	}
	// Back as it was, in another order of keys.
	c.as("bob", "PATCH", bp+"/steps/"+bob.Steps[1].ID, `{"params":{"value":"SECRET","target":"/stat_block/x"}}`, 200)
	if got := offered("", bob.ID); len(got.Copy.Credits) != 1 {
		t.Fatalf("changed back: %+v", got.Copy.Credits)
	}

	// The author's later changes don't reach the copy, and it isn't theirs to stop.
	c.as("ann", "DELETE", p+"/share", "", 200)
	if raw := c.as("bob", "GET", bp, "", 200); lines(raw) != 1 {
		t.Fatalf("after the author stopped sharing: %s", raw)
	}
	c.as("bob", "DELETE", bp+"/share", "", 200)
	if raw := c.as("bob", "GET", bp, "", 200); lines(raw) != 1 {
		t.Fatalf("unshared: %s", raw)
	}

	// Another app's replay keeps them too.
	credits, _ := json.Marshal(ref.JSON.Credits)
	if raw := c.at("", "POST", "/api/ml/replay", `{"name":"X","base":{"game_id":"g1","version":"1.4"},"steps":[{"id":"01MB6MF1HAMT0AKRMWB916MEC0","v":1,"on":true,"kind":"template","params":{"game_id":"elite","version":"1.0","name":"E"}}],"credits":`+string(credits)+`}`, 200); lines(raw) != 2 || !strings.Contains(string(raw), "lab_credits") {
		t.Fatalf("replayed: %s", raw)
	}
	if raw := c.at("", "POST", "/api/ml/replay", `{"name":"X","base":{"game_id":"g1","version":"1.4"},"steps":[]}`, 200); strings.Contains(string(raw), "lab_credits") {
		t.Fatalf("replayed without credits: %s", raw)
	}

	// Only what everyone may see is offered: not to its owner or an admin once it isn't.
	c.as("ann", "PUT", p+"/share", `{"author_name":"Ann"}`, 200)
	c.as("admin", "PUT", p+"/hidden", `{"hidden":true}`, 204)
	for _, sub := range []string{"ann", "admin"} {
		if got := offered(sub, src); got.Copy != nil {
			t.Errorf("hidden, to %s: %+v", sub, got.Copy)
		}
	}
	c.as("admin", "PUT", p+"/hidden", `{"hidden":false}`, 204)
	c.rules.down = true
	c.do("POST", p+"/steps", tmpl("later"), 201)
	if got := offered("", src); got.Copy != nil {
		t.Errorf("while it's behind: %+v", got.Copy)
	}
	c.rules.down = false

	// From scratch it's the author's too.
	scratch := c.do("POST", "", `{}`, 201).ID
	c.do("POST", "/"+scratch+"/steps", roadmap, 201)
	c.as("ann", "PUT", "/"+scratch+"/share", `{"author_name":"Ann"}`, 200)
	if got := made("bob", body(offered("bob", scratch), "Mine")); got.Original {
		t.Error("an unchanged copy of one from scratch is the copier's")
	}

	// Ten credits, and no more.
	ten := make([]lab.Credit, 10)
	for i := range ten {
		ten[i] = lab.Credit{Title: "T", Author: strings.Repeat("a", i+1), Year: 2026}
	}
	b, _ := json.Marshal(ten)
	full := made("ann", `{"name":"Full","base":{"game_id":"g1","version":"1.4"},"credits":`+string(b)+`}`).ID
	c.as("ann", "PUT", "/"+full+"/share", `{"author_name":"Ann"}`, 200)
	if got := offered("", full); got.Copy == nil || len(got.Copy.Credits) != 10 {
		t.Errorf("ten: %+v", got.Copy)
	}
	c.do("POST", "/"+full+"/steps", `{"kind":"set","params":{"target":"/stat_block/x","value":1}}`, 201)
	if got := offered("", full); got.Copy == nil || got.Copy.Refused == "" {
		t.Errorf("eleven: %+v", got.Copy)
	}
}

func TestCopyCredits(t *testing.T) {
	c := newClient(t)
	const good = `{"title":"T","author":"A","year":2026}`
	const mark = "0123456789abcdef0123456789abcdef"
	post := func(more string, want int) string {
		t.Helper()
		body := `{"name":"Boss","base":{"game_id":"g1","version":"1.4"},"copy_of":"01MB6MF1HAMT0AKRMWB916MECP"` + more + `}`
		return c.do("POST", "", body, want).ID
	}
	plain := post("", 201)
	if with := post(`,"credits":[`+good+`],"copied":["`+mark+`"]`, 201); with == plain {
		t.Error("the credits aren't part of what a copy is")
	}
	if post(`,"credits":[`+good+`],"copied":["`+mark+`"]`, 200) == plain {
		t.Error("sent again, it's another")
	}
	for _, bad := range []string{
		`,"credits":[{"title":"","author":"A","year":2026}]`,
		`,"credits":[{"title":" T","author":"A","year":2026}]`,
		`,"credits":[{"title":"T","author":"a@example.com","year":2026}]`,
		`,"credits":[{"title":"T","author":"` + strings.Repeat("a", 101) + `","year":2026}]`,
		`,"credits":[{"title":"T","author":"A","year":2025}]`,
		`,"credits":[{"title":"T","author":"A","year":9999}]`,
		`,"credits":[{"title":"T","author":"A","year":2026.5}]`,
		`,"credits":[{"title":"T","author":"A","year":2026,"id":"x"}]`,
		`,"credits":[` + good + `,` + good + `]`,
		`,"copied":["` + marker + `"]`,
	} {
		post(bad, 400)
		c.at("", "POST", "/api/ml/replay", `{"name":"Boss"`+bad+`}`, 400)
	}
	if got := c.at("", "POST", "/api/ml/replay", `{"name":"Boss","base":{"json":{}},"credits":[`+good+`]}`, 400); !strings.Contains(string(got), "credits already") {
		t.Errorf("with a whole creature: %s", got)
	}

	// /ref's lines are the ten a creature can keep and its owner's own, and an app sends all of them to /replay.
	many := func(n int) string {
		var out []string
		for i := range n {
			out = append(out, fmt.Sprintf(`{"title":"T%d","author":"A","year":2026}`, i))
		}
		return `"credits":[` + strings.Join(out, ",") + `]`
	}
	post(`,`+many(11), 400)
	full := "/" + post(`,`+many(10), 201)
	c.do("POST", full+"/steps", `{"kind":"set","params":{"target":"/stat_block/x","value":"own"}}`, 201)
	c.do("PUT", full+"/share", `{"author_name":"Ann"}`, 200)
	ref := parse[struct {
		JSON struct {
			Credits []lab.Credit `json:"lab_credits"`
		}
	}](t, c.as("ann", "GET", full+"/ref", "", 200))
	if len(ref.JSON.Credits) != 11 {
		t.Fatalf("/ref has %d lines", len(ref.JSON.Credits))
	}
	sent, _ := json.Marshal(ref.JSON.Credits)
	const record = `{"name":"Boss","base":{"game_id":"g1","version":"1.4"},"steps":[],`
	c.at("", "POST", "/api/ml/replay", record+`"credits":`+string(sent)+`}`, 200)
	c.at("", "POST", "/api/ml/replay", record+many(12)+`}`, 400)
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
