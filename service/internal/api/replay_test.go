package api

import (
	"bytes"
	"cmp"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"mime/multipart"
	"net/http"
	"net/http/httptest"
	"net/textproto"
	"path"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/521studios/monster-lab/internal/lab"
	"github.com/521studios/monster-lab/internal/replay"
	"github.com/aws/aws-sdk-go-v2/service/dynamodb/types"
)

// fakeRules is the rules API: applying a template adds a level and logs its id.
// "aura" also adds an item, and "copy" one with the same lab_id. The template "no" is refused, and so is the base "gone". "broken" makes it fail,
// and "hopeless" always does.
type fakeRules struct {
	down    bool
	slow    time.Duration
	fixed   bool // "broken" works, "gone" is there
	ill     bool // everything is a 500 with an error, as when its database is away
	calls   int
	unready bool   // no entry is there, as while data is being published
	build   string // of its data, if it says. The goblin is level 7 in "fixed"
	status  string // the version that /db/status says it is, if any
	version string // the version that every other reply says it is from, if any
}

// quoted is what a refusal says of a creature with the marker word in it, as the real ones can.
func quoted(body []byte) string {
	if !bytes.Contains(body, []byte(marker)) {
		return ""
	}
	return ": " + string(body)
}

func (f *fakeRules) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	version := f.version
	if r.URL.Path == "/db/status" {
		version = f.status
	}
	if version != "" {
		w.Header().Set("X-Rules-Version", version)
	}
	if r.URL.Path == "/db/status" && f.build != "" && !f.down { // not counted: it isn't a replay's
		writeJSON(w, 200, map[string]string{"local_etag": f.build})
		return
	}
	if r.URL.Path == "/db/status" {
		writeJSON(w, 404, map[string]string{"error": "not found"})
		return
	}
	f.calls++
	time.Sleep(f.slow)
	if f.down {
		http.Error(w, "<html>bad gateway", http.StatusBadGateway)
		return
	}
	if f.ill {
		writeJSON(w, 500, map[string]string{"error": "internal error"})
		return
	}
	if strings.HasPrefix(r.URL.Path, "/entries/") && r.Method == http.MethodGet {
		if f.unready {
			writeJSON(w, 404, map[string]string{"error": "not found"})
			return
		}
		if strings.Contains(r.URL.Path, "gone") && !f.fixed {
			writeJSON(w, 404, map[string]string{"error": "not found"})
			return
		}
		if strings.Contains(r.URL.Path, "odd") {
			_, _ = fmt.Fprint(w, `{"name":"Odd","stat_block":{"creature_type":{"level":2},"offense":{"offensive_actions":5}}}`)
			return
		}
		if id := path.Base(strings.TrimSuffix(r.URL.Path, "/full")); fakeEntries[id] != "" {
			_, _ = fmt.Fprint(w, fakeEntries[id])
			return
		}
		if id := path.Base(strings.TrimSuffix(r.URL.Path, "/full")); fakeCredits[id] != "" {
			_, _ = fmt.Fprintf(w, `{"name":"T","license":%s,"sources":[{"name":%q}]}`, fakeCredits[id], f.build)
			return
		}
		level := 2
		if f.build == "fixed" {
			level = 7
		}
		_, _ = fmt.Fprintf(w, `{"name":"Goblin","log":"","extra":[],"stat_block":{"creature_type":{"level":%d},"defense":{"ac":{"value":17},"hitpoints":[{"hp":20}]}}}`, level)
		return
	}
	if item, on, ok := strings.Cut(strings.TrimPrefix(r.URL.Path, "/entries/"), "/apply/"); ok {
		f.apply(w, r, item, on)
		return
	}
	var in struct {
		Creature struct {
			Name      string `json:"name"`
			Log       string `json:"log"`
			Extra     []any  `json:"extra"`
			Edition   string `json:"edition"`
			License   any    `json:"license"`
			Others    []any  `json:"other_licenses,omitempty"`
			StatBlock struct {
				Type struct {
					Level int `json:"level"`
				} `json:"creature_type"`
				Defense json.RawMessage `json:"defense"`
			} `json:"stat_block"`
		} `json:"creature"`
		Template string `json:"template_game_id"`
		Inline   struct {
			Name  string `json:"name"`
			Rules struct {
				Changes []any `json:"changes"`
			} `json:"monster_template"`
		} `json:"template"`
		Entry      string          `json:"template_entry_id"`
		Version    string          `json:"template_version"`
		Selections json.RawMessage `json:"selections"`
	}
	body, _ := io.ReadAll(r.Body)
	err := json.Unmarshal(body, &in)
	in.Template = cmp.Or(in.Entry, in.Template)
	if len(in.Inline.Rules.Changes) > 0 {
		in.Template, in.Version = in.Inline.Name+string(in.Selections), "inline"
	}
	if err != nil || in.Version == "" || r.Header.Get("X-Amz-Content-Sha256") == "" || in.Template == "no" {
		writeJSON(w, 400, map[string]string{"error": "bad selection" + quoted(body)})
		return
	}
	if in.Template == "hopeless" || in.Template == "broken" && !f.fixed {
		writeJSON(w, 500, map[string]string{"error": "internal server error" + quoted(body)})
		return
	}
	in.Creature.Log += in.Template
	if in.Template == "aura" || strings.HasPrefix(in.Template, "Skymetal") {
		in.Creature.Extra = append(in.Creature.Extra, map[string]any{"name": "Fire Aura", "value": 1})
	}
	if in.Template == "copy" {
		in.Creature.Extra = append(in.Creature.Extra, in.Creature.Extra[0])
	}
	if in.Template == "credited" { // as the rules API will do it, where the creature is under the other one
		in.Creature.Others = []any{json.RawMessage(fakeCredits["credited"])}
	}
	in.Creature.StatBlock.Type.Level++
	mw := multipart.NewWriter(w)
	w.Header().Set("Content-Type", "multipart/mixed; boundary="+mw.Boundary())
	for name, v := range map[string]any{"creature": in.Creature, "patches": map[string]string{"by": in.Template}} {
		p, _ := mw.CreatePart(textproto.MIMEHeader{"Content-Disposition": {`inline; name="` + name + `"`}})
		_ = json.NewEncoder(p).Encode(v)
	}
	_ = mw.Close()
}

// fakeEntries are a creature with a Strike, and weapons.
var fakeEntries = map[string]string{
	// The pair is linked one way only.
	"white":     `{"name":"White Dragon","game-obj":"Monsters","aonid":1,"alternate_link":{"game-obj":"NPCs","aonid":2},"stat_block":{"creature_type":{"level":6}}}`,
	"rime":      `{"name":"Rime Dragon","game-obj":"NPCs","aonid":2,"stat_block":{"creature_type":{"level":7}}}`,
	"unnamed":   `{"name":"Nobody","game-obj":"Monsters","aonid":null,"alternate_link":null,"stat_block":{"creature_type":{"level":1}}}`,
	"condition": `{"name":"Prone"}`,
	"fencer": `{"name":"Fencer","edition":"remastered","stat_block":{"creature_type":{"level":2},"statistics":{"str":3,"dex":1},"offense":{"offensive_actions":[
		{"name":"Melee","offensive_action_type":"attack","attack":{"attack_type":"melee","weapon":"fist","traits":[{"name":"agile"}],"bonus":{"bonuses":[9,5,1]},"damage":[{"formula":"1d4+3","damage_type":"bludgeoning"}]}}]}}}`,
	"hydra": `{"name":"Hydra","log":"","extra":[],"options":[
		{"id":"bare","name":"Bare","changes":[{"effects":[{"operation":"add_items"}]}]},
		{"id":"skymetal","name":"Skymetal","changes":[{"effects":[{"operation":"remove_item"}]},{"effects":[{"operation":"add_item"},{"operation":"select","selection":{"id":"metal","min":1,"max":7,"options":[{"id":"abysium"},{"id":"djezet"},{"id":"noqual"}]}}]}]}],
		"stat_block":{"creature_type":{"level":2},"defense":{"ac":{"value":17},"hitpoints":[{"hp":20}]}}}`,
	"hag": `{"name":"Hag","log":"","extra":[],"sources":[{"name":"Hag Book"}],"license":{"name":"ORC Notice","sections":[{"name":"Attribution","sections":[{"name":"Hag Book"}]}]},
		"other_licenses":[null,{"name":"OPEN GAME LICENSE Version 1.0a","sections":[{"name":"Bestiary"}]},{"name":"ORC Notice","sections":[{"name":"Attribution","sections":[{"name":"Hag Book"},{"name":"GM Core"}]}]}],
		"stat_block":{"creature_type":{"level":2},"defense":{"ac":{"value":17},"hitpoints":[{"hp":20}],"automatic_abilities":[{"name":"Old Trick","licensed_under":"OGL"},{"name":"Plain"}]}}}`,
	"oldhag": `{"name":"Old Hag","log":"","extra":[],"license":{"name":"OPEN GAME LICENSE Version 1.0a","sections":[{"name":"Bestiary"}]},"stat_block":{"creature_type":{"level":2},"defense":{"ac":{"value":17}}}}`,
	"sword": `{"name":"Longsword","game-obj":"Weapons","aonid":386,"license":{"name":"ORC Notice","sections":[{"name":"Attribution","sections":[{"name":"Player Core"}]}]},
		"stat_block":{"offense":{"weapon_modes":[{"subtype":"melee","damage":[{"formula":"1d8","die_size":8,"damage_type":"slashing"}]}]}}}`,
	"oldsword": `{"name":"Longsword","game-obj":"Weapons","aonid":36,"license":{"name":"OPEN GAME LICENSE Version 1.0a","sections":[{"name":"Core Rulebook"}]},
		"stat_block":{"offense":{"weapon_modes":[{"subtype":"melee","damage":[{"formula":"1d8","die_size":8,"damage_type":"slashing"}]}]}}}`,
	"guard":   `{"name":"Guard","edition":"remastered","stat_block":{"creature_type":{"level":2},"statistics":{"str":1,"dex":1},"defense":{"ac":{"value":17}},"gear":[{"name":"leather armor"}]}}`,
	"suits":   `{"name":"Suits","edition":"remastered","stat_block":{"creature_type":{"level":2},"statistics":{"str":1,"dex":1},"defense":{"ac":{"value":20}},"gear":[{"name":"chain mail","links":[{"name":"chain mail","aonid":6,"game-obj":"Armor"}]},{"name":"leather armor","links":[{"name":"leather armor","aonid":4,"game-obj":"Armor"}]}]}}`,
	"leather": `{"name":"Leather Armor","game-obj":"Armor","license":{"name":"ORC Notice","sections":[{"name":"Attribution","sections":[{"name":"GM Core"}]}]},"stat_block":{"defense":{"ac_bonus":{"bonus_value":1},"dex_cap":{"bonus_cap":4}}}}`,
	"chain":   `{"name":"Chain Mail","game-obj":"Armor","license":{"name":"ORC Notice","sections":[{"name":"Attribution","sections":[{"name":"Player Core"}]}]},"stat_block":{"defense":{"ac_bonus":{"bonus_value":4},"dex_cap":{"bonus_cap":1}}}}`,
	"bow":     `{"name":"Longbow","game-obj":"Weapons","stat_block":{"offense":{"weapon_modes":[{"subtype":"ranged","damage":[{"formula":"1d8","die_size":8,"damage_type":"piercing"}]}]}}}`,
}

// apply puts a rune or a material on an item, as pfsrd2's /entries/{item}/apply/{effect} does. "winged" goes on nothing.
func (f *fakeRules) apply(w http.ResponseWriter, r *http.Request, item, on string) {
	q := r.URL.Query()
	var doc map[string]any
	if json.NewDecoder(r.Body).Decode(&doc) != nil || fakeEntries[item] == "" || r.Header.Get("X-Amz-Content-Sha256") == "" {
		writeJSON(w, 400, map[string]string{"error": "bad item"})
		return
	}
	if on == "winged" {
		writeJSON(w, 409, map[string]string{"error": "Winged can't go on this" + quoted([]byte(q.Get("choices")))})
		return
	}
	doc["type"], doc["game-id"] = "armor", strings.Repeat("c", 32)
	block := doc["stat_block"].(map[string]any)
	grade, _ := strconv.Atoi(q.Get("grade"))
	made := map[string]any{"name": fakeRunes[on].name, "slot": fakeRunes[on].slot, "form": "fundamental", "level": grade, "game-id": strings.Repeat("a", 32)}
	if made["slot"] == "" {
		block["material"] = map[string]any{"name": made["name"], "grade": q.Get("grade"), "game-id": strings.Repeat("b", 32)}
	} else {
		if c := q.Get("choices"); c != "" {
			made["choices"] = json.RawMessage(c)
		}
		if made["slot"] == "property" {
			made["form"] = "property"
		}
		if gives := map[string]string{"potency": "ac", "resilient": "save"}[on]; gives != "" {
			d := block["defense"].(map[string]any)
			mods, _ := d["modifiers"].([]any)
			d["modifiers"] = append(mods, map[string]any{"bonus_type": "item", "bonus_value": 1, "subtype": gives})
		}
		runes, _ := block["runes"].([]any)
		block["runes"] = append(runes, made)
	}
	writeJSON(w, 200, map[string]any{"item": doc})
}

var fakeRunes = map[string]struct{ name, slot string }{
	"potency": {"Armor Potency (+1)", "armor_potency"}, "resilient": {"Resilient", "resilient"}, "resistant": {"Energy-Resistant", "property"}, "iron": {"Cold Iron", ""},
}

// fakeCredits are the templates' licences.
var fakeCredits = map[string]string{
	"elite":    `{"name":"ORC Notice","sections":[{"name":"Attribution","sections":[{"name":"Monster Core"}]},{"name":"Reserved Material"}]}`,
	"old":      `{"name":"OPEN GAME LICENSE Version 1.0a","sections":[{"name":"Bestiary"}]}`,
	"potency":  `{"name":"ORC Notice","sections":[{"name":"Attribution","sections":[{"name":"GM Core"}]}]}`,
	"oldwhole": `{"name":"OPEN GAME LICENSE Version 1.0a","license":"OPEN GAME LICENSE Version 1.0a","sections":[{"name":"Bestiary"}]}`,
	"uncredit": `null`,
	"two":      `{"name":"ORC Notice","sections":[{"name":"Attribution","sections":[{"name":"Monster Core"}]},{"name":"OPEN GAME LICENSE Version 1.0a","sections":[{"name":"Bestiary 2"}]}]}`,
	"credited": `{"name":"OPEN GAME LICENSE Version 1.0a","sections":[{"name":"Bestiary 2"}]}`,
}

func tmpl(id string) string {
	return `{"kind":"template","params":{"game_id":"` + id + `","version":"1.0","name":"T"}}`
}

func statuses(rs []lab.Result) string {
	var s []string
	for _, r := range rs {
		s = append(s, r.Status)
	}
	return strings.Join(s, " ")
}

func (c creatureJSON) check(t *testing.T, replay, log string, level int, results string) {
	t.Helper()
	if c.JSON == nil || c.Level == nil || c.ReadLevel == nil {
		t.Fatalf("no block: %+v", c)
	}
	if c.Replay != replay || c.JSON.Log != log || *c.Level != level || statuses(c.Results) != results {
		t.Fatalf("got %s %q level %d (%s), want %s %q level %d (%s)", c.Replay, c.JSON.Log, *c.Level, statuses(c.Results), replay, log, level, results)
	}
}

func TestReplay(t *testing.T) {
	c := newClient(t)
	p := "/" + c.do("POST", "", fromBook, 201).ID
	c.do("GET", p, "", 200).check(t, "done", "", 2, "")
	c.do("POST", p+"/steps", tmpl("a"), 201).check(t, "done", "a", 3, "applied")
	c.do("POST", p+"/steps", tmpl("no"), 201).check(t, "done", "a", 3, "applied failed")
	got := c.do("POST", p+"/steps", tmpl("b"), 201)
	got.check(t, "done", "ab", 4, "applied failed applied")
	if got.Results[1].Reason != "bad selection" || got.Results[1].Step != got.Steps[1].ID {
		t.Fatalf("refused step: %+v", got.Results[1])
	}
	if got.JSON.Name != "Boss goblin" {
		t.Fatalf("the block is called %q", got.JSON.Name)
	}

	// Off steps are skipped, and what comes after is worked out again.
	a := p + "/steps/" + got.Steps[0].ID
	c.do("PATCH", a, `{"on":false}`, 200).check(t, "done", "b", 3, "off failed applied")
	// Going back uses what is already worked out.
	n := c.rules.calls
	c.do("PATCH", a, `{"on":true}`, 200).check(t, "done", "ab", 4, "applied failed applied")
	if c.rules.calls != n+1 { // the refused one is asked again
		t.Fatalf("%d calls to go back, want 1", c.rules.calls-n)
	}

	// Reading and renaming replay nothing, and the new name is in the block.
	n = c.rules.calls
	if got := c.do("PATCH", p, `{"name":"Grik"}`, 200); got.JSON.Name != "Grik" {
		t.Fatalf("renamed block is called %q", got.JSON.Name)
	}
	c.do("GET", p, "", 200)
	if c.rules.calls != n {
		t.Fatalf("%d calls to read and rename", c.rules.calls-n)
	}

	// A kind that can't be applied yet doesn't stop the rest.
	c.do("POST", p+"/steps", `{"kind":"add","params":{"section":"skills","item":{}}}`, 201).check(t, "done", "ab", 4, "applied failed applied failed")
}

func TestReplayAfterTheRulesDataChanges(t *testing.T) {
	c := newClient(t)
	p := "/" + c.do("POST", "", fromBook, 201).ID
	was := c.do("POST", p+"/steps", tmpl("a"), 201) // before the build was known
	read := func(level, calls int, stored bool) {
		t.Helper()
		n, rev := c.rules.calls, c.db.rows["LABCREATURE#"+was.ID+"|CREATURE"]["rev"]
		got := c.do("GET", p, "", 200)
		got.check(t, "done", "a", level, "applied")
		if kept := c.db.rows["LABCREATURE#"+was.ID+"|CREATURE"]["rev"] != rev; kept != stored {
			t.Fatalf("stored: %v, want %v", kept, stored)
		}
		if c.rules.calls != n+calls || !got.Updated.Equal(was.Updated) {
			t.Fatalf("%d calls, want %d; updated %v, was %v", c.rules.calls-n, calls, got.Updated, was.Updated)
		}
	}
	read(3, 0, false)
	c.rules.build = "first"
	read(3, 3, true) // the base, the template's licence and the template
	read(3, 0, false)

	// It's kept while the new data can't be had, and then follows it once.
	c.rules.build, c.rules.ill = "fixed", true
	read(3, 1, false)
	c.rules.ill, c.rules.unready = false, true
	read(3, 1, true) // that it's held
	read(3, 1, false)
	c.rules.unready = false
	read(8, 3, true)
	read(8, 0, false)
	c.rules.build = "first" // from an instance that's behind
	read(3, 0, true)
	c.rules.build = "fixed"
	read(8, 0, true)
	c.rules.down = true // so the build is the last one known
	read(8, 0, false)

	made := lab.Creature{}
	made.Finished = lab.Finished{Key: replay.Key(&made), Data: "first"}
	if !replay.New(replay.NewRules("http://127.0.0.1:0")).Current(t.Context(), &made) {
		t.Fatal("not current when the build isn't known")
	}
}

// A release changes only the code, and for some minutes old and new copies both answer.
func TestReplayWhileTheRulesCodeChanges(t *testing.T) {
	c := newClient(t)
	c.rules.build, c.rules.status, c.rules.version = "data", "data-1", "data-1"
	p := "/" + c.do("POST", "", fromBook, 201).ID
	c.do("POST", p+"/steps", tmpl("a"), 201)
	read := func(calls int, why string) {
		t.Helper()
		n := c.rules.calls
		c.do("GET", p, "", 200).check(t, "done", "a", 3, "applied")
		if c.rules.calls != n+calls {
			t.Fatalf("%s: %d calls, want %d", why, c.rules.calls-n, calls)
		}
	}
	read(0, "nothing changed")
	c.rules.status = "data-2" // a new copy says so, and old ones do the work
	read(3, "the code is new")
	read(3, "an old copy answered, so nothing was kept")
	c.rules.version = "data-2"
	read(3, "all copies are new")
	read(0, "it's right now")
	c.rules.status, c.rules.version = "", "" // as before the header
	read(3, "only the data's build is known")
	read(0, "and it's the same")
}

func TestReplayKeepsWhatNewDataLosesForNow(t *testing.T) {
	c := newClient(t)
	c.rules.build, c.rules.fixed = "first", true
	p := "/" + c.do("POST", "", fromBook, 201).ID
	c.do("POST", p+"/steps", tmpl("broken"), 201)
	c.do("POST", p+"/steps", tmpl("hopeless"), 201).check(t, "done", "broken", 3, "applied failed") // so each read tries again
	c.rules.build, c.rules.fixed = "fixed", false
	c.do("GET", p, "", 200).check(t, "done", "broken", 3, "applied failed")
	c.rules.fixed = true
	c.do("GET", p, "", 200).check(t, "done", "broken", 8, "applied failed")

	// But not for good, in case it never comes back.
	c.rules.build, c.rules.fixed = "third", false
	c.do("GET", p, "", 200).check(t, "done", "broken", 8, "applied failed")
	holdTime = 0
	defer func() { holdTime = time.Hour }()
	c.do("GET", p, "", 200).check(t, "done", "", 2, "failed failed")
	c.rules.fixed = true
	c.do("GET", p, "", 200).check(t, "done", "broken", 3, "applied failed")

	// Each build gets its own time.
	c.rules.build, c.rules.fixed = "fourth", false
	c.do("GET", p, "", 200).check(t, "done", "broken", 3, "applied failed")
	c.rules.build = "fifth"
	c.do("GET", p, "", 200).check(t, "done", "broken", 3, "applied failed")
	c.do("GET", p, "", 200).check(t, "done", "", 2, "failed failed")
	c.rules.fixed = true
	c.do("GET", p, "", 200).check(t, "done", "broken", 3, "applied failed")

	// A change made by a server that's behind is redone from the new data.
	got := c.do("POST", p+"/steps", tmpl("a"), 201)
	got.check(t, "done", "brokena", 4, "applied failed applied")
	c.rules.build = "fixed"
	c.do("GET", p, "", 200).check(t, "done", "brokena", 9, "applied failed applied")
}

func TestBuildOutlivesACancelledRequest(t *testing.T) {
	srv := httptest.NewServer(&fakeRules{build: "first"})
	defer srv.Close()
	ctx, cancel := context.WithCancel(t.Context())
	cancel()
	rules := replay.NewRules(srv.URL)
	if got := rules.Build(ctx); got != "first" {
		t.Fatalf("build %q", got)
	}
}

func TestReplayWhileTheRulesServiceIsDown(t *testing.T) {
	c := newClient(t)
	p := "/" + c.do("POST", "", fromBook, 201).ID
	c.do("POST", p+"/steps", tmpl("a"), 201)
	c.rules.down = true
	got := c.do("POST", p+"/steps", tmpl("b"), 201)
	got.check(t, "pending", "a", 3, "applied pending") // the edit is saved; the last block stays
	c.do("POST", p+"/steps", tmpl("c"), 201).check(t, "pending", "a", 3, "applied pending pending")
	got = c.do("GET", p, "", 200)
	got.check(t, "pending", "a", 3, "applied pending pending")
	if got.ReplayError == "" || len(got.Steps) != 3 {
		t.Fatalf("while down: %+v", got)
	}
	c.as("ann", "GET", p+"/replay?until="+got.Steps[1].ID, "", 503)

	// The next read catches up and keeps the result, without counting as a change.
	c.rules.down = false
	back := c.do("GET", p, "", 200)
	back.check(t, "done", "abc", 5, "applied applied applied")
	n := c.rules.calls
	again := c.do("GET", p, "", 200)
	again.check(t, "done", "abc", 5, "applied applied applied")
	if c.rules.calls != n || !again.Updated.Equal(got.Updated) {
		t.Fatalf("second read: %d calls, updated %v, was %v", c.rules.calls-n, again.Updated, got.Updated)
	}

	// Created while down: no block yet, then there is one.
	c.rules.down = true
	got = c.do("POST", "", `{"base":{"game_id":"g2","version":"1.4"}}`, 201)
	if got.Replay != "pending" || got.JSON != nil || got.Level != nil || got.ReadLevel != nil {
		t.Fatalf("created while down: %+v", got)
	}
	c.rules.down = false
	c.do("GET", "/"+got.ID, "", 200).check(t, "done", "", 2, "")
}

func TestReplayWithNothingToStartFrom(t *testing.T) {
	c := newClient(t)
	for body, reason := range map[string]string{
		`{"base":{"game_id":"gone","version":"1.4"}}`: "the published creature this starts from: not found",
		`{}`: "",
	} {
		p := "/" + c.do("POST", "", body, 201).ID
		got := c.do("POST", p+"/steps", tmpl("a"), 201)
		if got.Replay != "done" || got.JSON != nil || got.ReplayError != reason || statuses(got.Results) != "waiting" {
			t.Fatalf("%s: %+v", body, got)
		}
	}
}

// An option its published creature prints goes to the rules API as a template of its own, with the picks, saved
// by id, as places. What it adds has the step's id, so a later step can change it.
func TestOption(t *testing.T) {
	c := newClient(t)
	p := "/" + c.do("POST", "", `{"base":{"game_id":"hydra","version":"1.4"}}`, 201).ID
	option := func(params string) string { return `{"index":0,"kind":"option","params":` + params + `}` }
	got := c.do("POST", p+"/steps", option(`{"option":"skymetal","picks":{"metal":["noqual","abysium"]}}`), 201)
	got.check(t, "done", `Skymetal[{"id":"c1/e1","option_indices":[2,0]}]`, 3, "applied")
	id := got.Steps[0].ID
	c.do("POST", p+"/steps", `{"kind":"set","params":{"target":"/extra/@`+id+`.fire-aura.0/value","value":5}}`, 201).check(t, "done", got.JSON.Log, 3, "applied applied")
	c.do("PATCH", p+"/steps/"+id, `{"params":{"option":"skymetal"}}`, 200).check(t, "done", "Skymetal[]", 3, "applied applied")
	c.do("PATCH", p+"/steps/"+id, `{"params":{"option":"bare","picks":{}}}`, 200).check(t, "done", "Bare[]", 3, "applied waiting")
	for params, reason := range map[string]string{
		`{"option":"gone"}`: "the published creature has no option “gone”",
		`{"option":"skymetal","picks":{"metal":["abysium","lead"]}}`: "Skymetal has no such choice: metal, abysium, lead",
		`{"option":"skymetal","picks":{"wood":["oak"]}}`:             "Skymetal has no such choice: wood, oak",
	} {
		got := c.do("PATCH", p+"/steps/"+id, `{"params":`+params+`}`, 200)
		if got.Results[0].Status != "failed" || got.Results[0].Reason != reason || got.Replay != "done" {
			t.Errorf("%s: %+v", params, got.Results[0])
		}
	}
	for _, bad := range []string{`{}`, `{"option":""}`, `{"option":"a","picks":["b"]}`, `{"option":"a","picks":{"b":"c"}}`} {
		c.do("POST", p+"/steps", option(bad), 400)
	}
	scratch := "/" + c.do("POST", "", `{}`, 201).ID
	c.do("POST", scratch+"/steps", roadmap, 201)
	if got := c.do("POST", scratch+"/steps", `{"kind":"option","params":{"option":"skymetal"}}`, 201); got.Results[1].Reason != "only a published creature has printed options" {
		t.Errorf("from scratch: %+v", got.Results)
	}
	if got := c.do("POST", "", `{"base":{"game_id":"condition","version":"1.0"}}`, 201); !strings.HasSuffix(got.ReplayError, ": it isn't a creature") {
		t.Errorf("a condition as a creature: %+v", got)
	}
}

func TestOriginal(t *testing.T) {
	for kind, want := range map[string]bool{"template": false, "option": false, "set": true} {
		c := lab.Creature{Base: &lab.Base{}, Steps: []lab.Step{{ID: "x", Kind: kind}}, Finished: lab.Finished{Results: []lab.Result{{Step: "x", Status: lab.Applied}}}}
		if c.Original() != want {
			t.Errorf("%s: %v", kind, !want)
		}
	}
}

// A creature that changes while a read is catching up isn't given the old result.
func TestCatchingUpLosesToAChange(t *testing.T) {
	c := newClient(t)
	p := "/" + c.do("POST", "", fromBook, 201).ID
	c.rules.down = true
	c.do("POST", p+"/steps", tmpl("a"), 201)
	c.rules.down = false
	c.db.beforeWrite = func() { c.do("POST", p+"/steps", tmpl("b"), 201) }
	c.do("GET", p, "", 200).check(t, "done", "a", 3, "applied")
	n := c.rules.calls
	c.do("GET", p, "", 200).check(t, "done", "ab", 4, "applied applied")
	if c.rules.calls != n {
		t.Fatal("the newer result was lost")
	}
}

func TestReplayOneStep(t *testing.T) {
	c := newClient(t)
	p := "/" + c.do("POST", "", fromBook, 201).ID
	c.do("POST", p+"/steps", tmpl("a"), 201)
	got := c.do("POST", p+"/steps", tmpl("b"), 201)
	var row struct {
		Step, Status  string
		Before, After struct{ Log string }
		Patches       struct{ By string }
	}
	if err := json.Unmarshal(c.as("ann", "GET", p+"/replay?until="+got.Steps[0].ID, "", 200), &row); err != nil {
		t.Fatal(err)
	}
	if row.Step != got.Steps[0].ID || row.Status != "applied" || row.Before.Log != "" || row.After.Log != "a" || row.Patches.By != "a" {
		t.Fatalf("row: %+v", row)
	}
	c.as("ann", "GET", p+"/replay?until=nope", "", 404)
	c.as("ann", "GET", p+"/replay", "", 404)
	c.as("bob", "GET", p+"/replay?until="+got.Steps[0].ID, "", 404)
}

// One template that breaks the rules service doesn't hold up the others, and what
// may have been a passing problem is tried again.
func TestReplayTriesAgain(t *testing.T) {
	c := newClient(t)
	p := "/" + c.do("POST", "", fromBook, 201).ID
	c.do("POST", p+"/steps", tmpl("broken"), 201)
	c.do("POST", p+"/steps", tmpl("a"), 201).check(t, "done", "a", 3, "failed applied")
	c.do("GET", p, "", 200).check(t, "done", "a", 3, "failed applied")
	q := "/" + c.do("POST", "", `{"base":{"game_id":"gone","version":"1.4"}}`, 201).ID
	c.rules.fixed = true
	c.do("GET", p, "", 200).check(t, "done", "brokena", 4, "applied applied")
	c.do("GET", q, "", 200).check(t, "done", "", 2, "")
	n := c.rules.calls
	c.do("GET", p, "", 200)
	c.do("GET", q, "", 200)
	if c.rules.calls != n {
		t.Fatal("still trying again")
	}
}

// A slow rules service and other writes landing first don't add up: the change is
// saved within one replay's time.
func TestSlowReplayStillSaves(t *testing.T) {
	c := newClient(t)
	p := "/" + c.do("POST", "", fromBook, 201).ID
	defer func(d time.Duration) { replayTime = d }(replayTime)
	replayTime, c.rules.slow, c.db.conflicts = 200*time.Millisecond, 500*time.Millisecond, 4
	start := time.Now()
	c.do("POST", p+"/steps", tmpl("a"), 201).check(t, "pending", "", 2, "pending")
	if d := time.Since(start); d > 700*time.Millisecond { // 200 replaying, 200 between tries
		t.Fatalf("took %v", d)
	}
}

// Trying a refused step again while the service is down doesn't make a good block
// look behind, on a read or a rename.
func TestTryingAgainWhileDown(t *testing.T) {
	c := newClient(t)
	p := "/" + c.do("POST", "", fromBook, 201).ID
	c.do("POST", p+"/steps", tmpl("a"), 201)
	c.do("POST", p+"/steps", tmpl("broken"), 201)
	c.rules.down = true
	c.do("GET", p, "", 200).check(t, "done", "a", 3, "applied failed")
	c.do("PATCH", p, `{"name":"Grik"}`, 200).check(t, "done", "a", 3, "applied failed")
	c.do("GET", p, "", 200).check(t, "done", "a", 3, "applied failed")
}

// Catching up is kept even if one step is still refused.
func TestCatchingUpWithARefusedStep(t *testing.T) {
	c := newClient(t)
	p := "/" + c.do("POST", "", fromBook, 201).ID
	c.rules.down = true
	c.do("POST", p+"/steps", tmpl("a"), 201)
	c.do("POST", p+"/steps", tmpl("broken"), 201)
	c.rules.down = false
	c.do("GET", p, "", 200).check(t, "done", "a", 3, "applied failed")
	c.rules.down = true
	c.do("GET", p, "", 200).check(t, "done", "a", 3, "applied failed")
}

// An error getting the base is the service being down, not a base that's gone.
func TestErrorGettingTheBase(t *testing.T) {
	c := newClient(t)
	c.rules.ill = true
	got := c.do("POST", "", fromBook, 201)
	if got.Replay != "pending" {
		t.Fatalf("got %+v", got)
	}
	c.rules.ill = false
	c.do("GET", "/"+got.ID, "", 200).check(t, "done", "", 2, "")
}

// One refused step recovering is kept while another stays refused, and nothing is
// written when trying again changes nothing.
func TestOneOfTwoRefusedStepsRecovers(t *testing.T) {
	c := newClient(t)
	p := "/" + c.do("POST", "", fromBook, 201).ID
	c.do("POST", p+"/steps", tmpl("broken"), 201)
	c.do("POST", p+"/steps", tmpl("hopeless"), 201)
	c.rules.fixed = true
	c.do("GET", p, "", 200).check(t, "done", "broken", 3, "applied failed")
	c.db.beforeWrite = func() { t.Error("wrote the same result again") }
	c.do("GET", p, "", 200)
	c.rules.down = true
	c.do("GET", p, "", 200).check(t, "done", "broken", 3, "applied failed")
}

// A block whose read level can't be worked out is still good.
func TestReadLevelFails(t *testing.T) {
	c := newClient(t)
	got := c.do("POST", "", `{"base":{"game_id":"odd","version":"1.4"}}`, 201)
	if got.Replay != "done" || got.JSON == nil || got.Level == nil || got.ReadLevel != nil {
		t.Fatalf("got %+v", got)
	}
}

func numStep(kind, target, param string) string {
	return `{"kind":"` + kind + `","params":{"target":"` + target + `",` + param + `}}`
}

// Bonus and set steps run in stack order with templates, on items named by lab_id.
func TestEngineSteps(t *testing.T) {
	c := newClient(t)
	p := "/" + c.do("POST", "", fromBook, 201).ID
	block := func() (b struct {
		JSON struct {
			Extra     []struct{ Value int }
			StatBlock struct {
				Defense struct {
					AC        struct{ Value int }
					Hitpoints []struct{ HP int }
				}
			} `json:"stat_block"`
		}
	}) {
		t.Helper()
		raw := c.as("ann", "GET", p, "", 200)
		if strings.Contains(string(raw), "lab_id") {
			t.Fatalf("lab_id in the finished block: %s", raw)
		}
		if err := json.Unmarshal(raw, &b); err != nil {
			t.Fatal(err)
		}
		return b
	}

	c.do("POST", p+"/steps", numStep("bonus", "/stat_block/defense/ac/value", `"amount":2,"on":"value"`), 201)
	c.do("POST", p+"/steps", numStep("set", "/stat_block/defense/hitpoints/@base.item.0/hp", `"value":33`), 201)
	got := c.do("POST", p+"/steps", tmpl("aura"), 201)
	got.check(t, "done", "aura", 3, "applied applied applied")
	aura := got.Steps[2].ID
	got = c.do("POST", p+"/steps", numStep("bonus", "/extra/@"+aura+".fire-aura.0/value", `"amount":4,"on":"value"`), 201)
	got.check(t, "done", "aura", 3, "applied applied applied applied")
	if b := block().JSON; b.StatBlock.Defense.AC.Value != 19 || b.StatBlock.Defense.Hitpoints[0].HP != 33 || b.Extra[0].Value != 5 {
		t.Fatalf("block: %+v", b)
	}

	// The row keeps the lab_ids and says what changed.
	var row struct {
		Status  string
		After   json.RawMessage
		Patches struct {
			Applied []struct {
				Operations []struct {
					Path  string
					Value int
				}
			} `json:"applied_patches"`
		}
	}
	if err := json.Unmarshal(c.as("ann", "GET", p+"/replay?until="+got.Steps[3].ID, "", 200), &row); err != nil {
		t.Fatal(err)
	}
	if row.Status != "applied" || !strings.Contains(string(row.After), aura+".fire-aura.0") || len(row.Patches.Applied) != 1 ||
		len(row.Patches.Applied[0].Operations) != 1 || row.Patches.Applied[0].Operations[0].Path != "/extra/0/value" || row.Patches.Applied[0].Operations[0].Value != 5 {
		t.Fatalf("row: %+v", row)
	}

	// Without the template its item is gone, so the bonus on it waits for it to come back.
	off := c.do("PATCH", p+"/steps/"+aura, `{"on":false}`, 200)
	off.check(t, "done", "", 2, "applied applied off waiting")
	if off.Results[3].Reason != "Fire aura: no longer on the creature" {
		t.Fatalf("reason: %q", off.Results[3].Reason)
	}
	c.do("PATCH", p+"/steps/"+aura, `{"on":true}`, 200).check(t, "done", "aura", 3, "applied applied applied applied")
}

// A level step moves the numbers by the book's tables or keeps them, as the web app
// works out too.
func TestLevelStep(t *testing.T) {
	c := newClient(t)
	p := "/" + c.do("POST", "", fromBook, 201).ID
	ac := func() int {
		t.Helper()
		var b struct {
			JSON struct {
				StatBlock struct {
					Defense struct{ AC struct{ Value int } }
				} `json:"stat_block"`
			}
		}
		if err := json.Unmarshal(c.as("ann", "GET", p, "", 200), &b); err != nil {
			t.Fatal(err)
		}
		return b.JSON.StatBlock.Defense.AC.Value
	}
	c.do("POST", p+"/steps", `{"kind":"level","params":{"by":2,"mode":"move"}}`, 201).check(t, "done", "", 4, "applied")
	moved := ac()
	if moved <= 17 {
		t.Fatalf("AC after a move up: %d", moved)
	}
	c.do("POST", p+"/steps", `{"kind":"level","params":{"by":30,"mode":"keep","auto":true}}`, 201).check(t, "done", "", 34, "applied applied")
	if ac() != moved {
		t.Fatalf("keeping changed the AC to %d", ac())
	}
	c.do("POST", p+"/steps", `{"kind":"level","params":{"by":1,"mode":"move"}}`, 201).check(t, "done", "", 34, "applied applied failed")
}

func TestEngineStepsThatCannotApply(t *testing.T) {
	c := newClient(t)
	p := "/" + c.do("POST", "", fromBook, 201).ID
	c.do("POST", p+"/steps", numStep("bonus", "/name", `"amount":2,"on":"value"`), 201)
	c.do("POST", p+"/steps", numStep("set", "/stat_block", `"value":"gone"`), 201)
	c.do("POST", p+"/steps", numStep("set", "/stat_block/creature_type/level", `"value":2.5`), 201)
	c.do("POST", p+"/steps", numStep("set", "/stat_block/creature_type", `"value":null`), 201)
	got := c.do("POST", p+"/steps", tmpl("a"), 201)
	got.check(t, "done", "a", 3, "failed failed failed failed applied")
	if got.Results[0].Reason != "/name is not a number" || got.Results[1].Reason != "it would leave no stat block" ||
		got.Results[2].Reason != "the level must be a whole number" || got.Results[3].Reason != "it would leave the creature without a level" {
		t.Fatalf("reasons: %+v", got.Results)
	}
}

// A set can leave the block in a shape the engine can't work with. That fails the
// steps it breaks, and only those.
func TestStepTheEngineBreaksOn(t *testing.T) {
	c := newClient(t)
	p := "/" + c.do("POST", "", fromBook, 201).ID
	c.do("POST", p+"/steps", numStep("set", "/stat_block/defense/hitpoints", `"value":[null]`), 201)
	c.do("POST", p+"/steps", numStep("bonus", "/stat_block/defense/ac/value", `"amount":2,"on":"value"`), 201)
	got := c.do("POST", p+"/steps", tmpl("a"), 201)
	got.check(t, "done", "a", 3, "applied failed applied")
	if got.Results[1].Reason != "the Lab had a problem with it" {
		t.Fatalf("reasons: %+v", got.Results)
	}
}

// A template that copies an item copies its lab_id. The copy gets its own, so a step
// on it doesn't change the original.
func TestCopiedItemGetsItsOwnID(t *testing.T) {
	c := newClient(t)
	p := "/" + c.do("POST", "", fromBook, 201).ID
	c.do("POST", p+"/steps", tmpl("aura"), 201)
	copied := c.do("POST", p+"/steps", tmpl("copy"), 201).Steps[1].ID
	c.do("POST", p+"/steps", numStep("bonus", "/extra/@"+copied+".fire-aura.0/value", `"amount":4,"on":"value"`), 201).
		check(t, "done", "auracopy", 4, "applied applied applied")
	var got struct {
		JSON struct{ Extra []struct{ Value int } }
	}
	if err := json.Unmarshal(c.as("ann", "GET", p, "", 200), &got); err != nil {
		t.Fatal(err)
	}
	if e := got.JSON.Extra; len(e) != 2 || e[0].Value != 1 || e[1].Value != 5 {
		t.Fatalf("items: %+v", e)
	}
}

func TestRef(t *testing.T) {
	c := newClient(t)
	ref := func(id string) (out struct {
		GameID        string `json:"game_id"`
		Version       string
		Base          *lab.Base
		Modifications []map[string]any
		JSON          *struct{ Name, Log string }
	}, raw string) {
		t.Helper()
		b := c.as("ann", "GET", "/"+id+"/ref", "", 200)
		if err := json.Unmarshal(b, &out); err != nil {
			t.Fatal(err)
		}
		return out, string(b)
	}

	// Nothing changed: the published creature.
	plain := c.do("POST", "", `{"name":"Goblin","base":{"game_id":"g1","version":"1.4"}}`, 201)
	if _, raw := ref(plain.ID); raw != "{\"game_id\":\"g1\",\"version\":\"1.4\"}\n" {
		t.Fatalf("unchanged: %s", raw)
	}

	// Only renamed: a change of its own.
	boss := c.do("POST", "", fromBook, 201)
	got, _ := ref(boss.ID)
	if len(got.Modifications) != 1 || got.Modifications[0]["kind"] != "set" || got.JSON.Name != "Boss goblin" {
		t.Fatalf("renamed: %+v", got)
	}

	// Only what was applied goes, in order, then the name.
	p := "/" + boss.ID
	c.do("POST", p+"/steps", tmpl("a"), 201)
	c.do("POST", p+"/steps", tmpl("no"), 201)
	c.do("POST", p+"/steps", `{"kind":"template","on":false,"params":{"game_id":"off","version":"1.0","name":"T"}}`, 201)
	c.do("POST", p+"/steps", numStep("bonus", "/extra/@gone.0/value", `"amount":1,"on":"value"`), 201)
	c.do("POST", p+"/steps", tmpl("b"), 201).check(t, "done", "ab", 4, "applied failed off waiting applied")
	got, raw := ref(boss.ID)
	var ids []string
	for _, m := range got.Modifications {
		params := m["params"].(map[string]any)
		if id, ok := params["game_id"].(string); ok {
			ids = append(ids, id)
		} else {
			ids = append(ids, params["target"].(string)+"="+params["value"].(string))
		}
		if m["id"] == "" || m["v"] != 1.0 || m["on"] != nil {
			t.Errorf("mod: %v", m)
		}
	}
	if strings.Join(ids, " ") != "a b /name=Boss goblin" || got.GameID != "" || got.Base == nil || got.Base.GameID != "g1" || got.JSON.Log != "ab" {
		t.Fatalf("changed: %s", raw)
	}

	c.rules.down = true
	c.do("POST", p+"/steps", tmpl("c"), 201)
	c.as("ann", "GET", p+"/ref", "", 503)
	c.as("bob", "GET", p+"/ref", "", 404)
	c.rules.down = false
	c.as("ann", "GET", p+"/ref", "", 200)
	for body, reason := range map[string]string{
		`{}`: "started from scratch",
		`{"base":{"game_id":"gone","version":"1.4"}}`: "the published creature this starts from: not found",
	} {
		if got := c.as("ann", "GET", "/"+c.do("POST", "", body, 201).ID+"/ref", "", 409); !strings.Contains(string(got), reason) {
			t.Errorf("%s: %s", body, got)
		}
	}
}

// A record another app keeps comes out as the same creature saved here does, and nothing is kept.
func TestReplayRecord(t *testing.T) {
	c := newClient(t)
	type answer struct {
		Replay  string
		Error   string `json:"replay_error"`
		Results []lab.Result
		Level   *int
		Mixed   bool
		JSON    json.RawMessage
		Ref     map[string]json.RawMessage
	}
	run := func(body string, want int) (a answer) {
		t.Helper()
		if err := json.Unmarshal(c.at("", "POST", "/api/ml/replay", body, want), &a); err != nil {
			t.Fatal(err)
		}
		return a
	}
	record := func(id string) string {
		var all map[string]json.RawMessage
		_ = json.Unmarshal(c.as("ann", "GET", "/"+id, "", 200), &all)
		b, err := json.Marshal(map[string]any{"name": all["name"], "base": all["base"], "steps": all["steps"]})
		if err != nil {
			t.Fatal(err)
		}
		return string(b)
	}

	saved := c.do("POST", "", fromBook, 201)
	p := "/" + saved.ID
	c.do("POST", p+"/steps", tmpl("a"), 201)
	c.do("POST", p+"/steps", tmpl("no"), 201)
	c.do("POST", p+"/groups", `{"steps":[{"on":false,`+tmpl("b")[1:]+`,{"on":false,`+tmpl("b")[1:]+`]}`, 201)
	saved = c.do("POST", p+"/steps", tmpl("elite"), 201)
	var want struct {
		JSON          json.RawMessage
		Modifications []map[string]json.RawMessage
	}
	if err := json.Unmarshal(c.as("ann", "GET", p+"/ref", "", 200), &want); err != nil {
		t.Fatal(err)
	}
	rows := len(c.db.rows)
	got := run(record(saved.ID), 200)
	var mods []map[string]json.RawMessage
	_ = json.Unmarshal(got.Ref["modifications"], &mods)
	if got.Replay != "done" || string(got.JSON) != string(want.JSON) || !strings.Contains(string(got.JSON), "ORC Notice") || *got.Level != *saved.Level || len(got.Results) != 5 {
		t.Errorf("got %+v, want %s", got, want.JSON)
	}
	if last := len(mods) - 1; len(mods) != len(want.Modifications) || last < 1 || string(mods[0]["id"]) != string(want.Modifications[0]["id"]) || string(mods[last]["params"]) != string(want.Modifications[last]["params"]) || got.Ref["json"] != nil || got.Ref["base"] == nil {
		t.Errorf("ref %s, want %v", got.Ref, want.Modifications)
	}
	if again := run(record(saved.ID), 200); string(again.Ref["modifications"]) != string(got.Ref["modifications"]) {
		t.Error("the same record made another ref")
	}
	if len(c.db.rows) != rows+1 { // the limit's count
		t.Errorf("it kept %d rows", len(c.db.rows)-rows)
	}

	if a := run(`{"name":"Goblin","base":{"game_id":"g1","version":"1.4"},"steps":[]}`, 200); string(a.Ref["game_id"]) != `"g1"` || a.Ref["modifications"] != nil {
		t.Errorf("unchanged: %+v", a)
	}
	scratch := c.do("POST", "", `{"name":"New"}`, 201)
	scratch = c.do("POST", "/"+scratch.ID+"/steps", roadmap, 201)
	if a := run(record(scratch.ID), 200); a.Ref == nil || len(a.Ref) != 0 || *a.Level != 0 || strings.Contains(string(a.JSON), `"lab"`) {
		t.Errorf("from scratch: %+v", a)
	}
	if a := run(`{"name":"New"}`, 200); a.Ref != nil || a.Replay != "done" {
		t.Errorf("nothing in it: %+v", a)
	}

	c.rules.down = true
	if a := run(`{"name":"X","base":{"game_id":"g2","version":"1.4"},"steps":[]}`, 200); a.Replay != "pending" || a.Error == "" || string(a.JSON) != "null" || a.Ref != nil {
		t.Errorf("while the rules service is down: %+v", a)
	}

	id, id2, group := "01ARZ3NDEKTSV4RRFFQ69G5FAV", "01ARZ3NDEKTSV4RRFFQ69G5FAW", "01ARZ3NDEKTSV4RRFFQ69G5FAX"
	step := func(id, more string) string { return `{"id":"` + id + `","on":true,"v":1,` + more + bonus[1:] }
	for _, steps := range []string{
		bonus,         // no id or v
		step("x", ""), // not a ULID
		step(id, "") + "," + step(id, ""),
		step(id, `"group":"x",`),
		step(id, `"group":"`+group+`",`) + "," + strings.Replace(step(id2, `"group":"`+group+`",`), "true", "false", 1),
		step(id, `"group":"`+group+`",`) + "," + step(id2, `"group":"`+group+`",`) + "," + step("01ARZ3NDEKTSV4RRFFQ69G5FAZ", "") + "," + step("01ARZ3NDEKTSV4RRFFQ69G5FB0", `"group":"`+group+`",`) + "," + step("01ARZ3NDEKTSV4RRFFQ69G5FB1", `"group":"`+group+`",`), // split
		step(id, "") + "," + strings.Replace(step(id2, ""), bonus[1:], roadmap[1:], 1),
		step(id, `"extra":1,`),
		step(id, `"group":"`+group+`",`),
		strings.Replace(step(id, ""), `"on":true,`, "", 1),
		step("0000000000000000000000NAME", ""),
	} {
		c.at("", "POST", "/api/ml/replay", `{"name":"X","steps":[`+steps+`]}`, 400)
	}
	c.at("", "POST", "/api/ml/replay", `{"steps":[]}`, 400)
	c.at("", "POST", "/api/ml/replay", `{"name":"`+strings.Repeat("x", 130<<10)+`"}`, 413)
}

func TestReplayLimit(t *testing.T) {
	c := newClient(t)
	from := func(ip string) int {
		req := httptest.NewRequest("POST", "/api/ml/replay", strings.NewReader(`{"name":"X"}`))
		req.Header.Set("X-Viewer-Ip", ip)
		rec := httptest.NewRecorder()
		c.h.ServeHTTP(rec, req)
		if rec.Code == 429 && rec.Header().Get("Retry-After") != "300" {
			t.Errorf("Retry-After %q", rec.Header().Get("Retry-After"))
		}
		return rec.Code
	}
	from("2001:db8:1:2::1")
	from("")
	for _, row := range c.db.rows { // as if they had asked for all but one
		row["n"] = &types.AttributeValueMemberN{Value: "299"}
	}
	for i, want := range []struct {
		ip   string
		code int
	}{{"2001:db8:1:2::9", 200}, {"2001:db8:1:2::1", 429}, {"2001:db8:1:3::1", 200}, {"203.0.113.9", 200}, {"junk", 200}, {"", 429}} {
		if got := from(want.ip); got != want.code {
			t.Errorf("%d: %q = %d, want %d", i, want.ip, got, want.code)
		}
	}
	c.db.down = true
	if got := from("203.0.113.9"); got != 500 {
		t.Errorf("with no count = %d", got)
	}
}

func TestFromScratch(t *testing.T) {
	c := newClient(t)
	p := "/" + c.do("POST", "", `{"name":"Mudlark"}`, 201).ID
	if got := c.do("POST", p+"/steps", bonus, 201); got.Results[0].Status != lab.Waiting || got.Level != nil {
		t.Fatalf("with nothing to change: %+v", got)
	}
	got := c.do("POST", p+"/steps", `{"index":0,"kind":"roadmap","params":{"road_map":"soldier","level":3}}`, 201)
	if statuses(got.Results)[:7] != "applied" || *got.Level != 3 || got.ReadLevel == nil {
		t.Fatalf("road map: %+v", got)
	}
	road := p + "/steps/" + got.Steps[0].ID
	if got = c.do("PATCH", road, `{"params":{"road_map":"soldier","level":9}}`, 200); *got.Level != 9 {
		t.Fatalf("level %d, want 9", *got.Level)
	}
	skills := func() string {
		t.Helper()
		b := c.as("ann", "GET", p, "", 200)
		return fmt.Sprint(parse[struct {
			JSON struct {
				StatBlock struct {
					Statistics struct {
						Skills []struct {
							Name  string
							Value int
						}
					}
				} `json:"stat_block"`
			}
		}](t, b).JSON.StatBlock.Statistics.Skills)
	}
	trained := c.do("POST", p+"/steps", `{"kind":"training","params":{"skill":"sailing lore","rank":"trained"}}`, 201)
	was := skills()
	c.do("PATCH", p+"/steps/"+trained.Steps[len(trained.Steps)-1].ID, `{"params":{"skill":"sailing lore","rank":"expert"}}`, 200)
	if now := skills(); !strings.HasPrefix(was, "[{Sailing Lore ") || now == was {
		t.Fatalf("a skill, trained then expert: %s, %s", was, now)
	}
	var ref map[string]json.RawMessage
	var doc struct {
		Name, Lab string
		Sources   []any
		StatBlock struct {
			Defense struct{ AC struct{ Value int } }
		} `json:"stat_block"`
	}
	b := c.as("ann", "GET", p+"/ref", "", 200)
	if json.Unmarshal(b, &ref) != nil || len(ref) != 1 || json.Unmarshal(ref["json"], &doc) != nil {
		t.Fatalf("ref: %s", b)
	}
	if doc.Name != "Mudlark" || "/"+doc.Lab != p || doc.StatBlock.Defense.AC.Value < 20 || strings.Contains(string(b), "lab_id") {
		t.Fatalf("ref: %s", b)
	}
	c.as("ann", "PUT", p+"/share", `{"author_name":"Ann"}`, 200)
	c.as("", "GET", p+"/shared", "", 200)
	c.do("PATCH", road, `{"params":{"road_map":"nope","level":9}}`, 200) // kept, but it can't apply
	c.as("ann", "GET", p+"/ref", "", 409)
}

// credits lists the names in a licence, a part's own parts in brackets.
func credits(l map[string]any) string {
	out := fmt.Sprint(l["name"])
	if parts, _ := l["sections"].([]any); parts != nil {
		var names []string
		for _, p := range parts {
			if p := p.(map[string]any); p["name"] != "What is under which licence" { // underEach checks that
				names = append(names, credits(p))
			}
		}
		out += "[" + strings.Join(names, ", ") + "]"
	}
	return out
}

// underEach is what a creature's licence says is under the ORC License, and under the OGL.
func underEach(l map[string]any) (orc, ogl string) {
	parts, _ := l["sections"].([]any)
	for _, p := range parts {
		if p := p.(map[string]any); p["name"] == "What is under which licence" {
			each := p["sections"].([]any)
			orc += fmt.Sprint(each[0].(map[string]any)["text"])
			ogl += fmt.Sprint(each[1].(map[string]any)["text"])
		}
	}
	return orc, ogl
}

// A book's second licence comes beside the first, and the Lab keeps it inside.
func TestTwoLicencesInOneRecord(t *testing.T) {
	c := newClient(t)
	p := "/" + c.do("POST", "", `{"name":"Hag","base":{"game_id":"hag","version":"1.5"}}`, 201).ID
	check := func(want, orc, ogl string) {
		t.Helper()
		got := parse[struct {
			Mixed bool
			JSON  map[string]any
		}](t, c.as("ann", "GET", p, "", 200))
		l, _ := got.JSON["license"].(map[string]any)
		if x, y := underEach(l); credits(l) != want || x != orc || y != ogl || !got.Mixed || got.JSON["other_licenses"] != nil {
			t.Errorf("mixed %v: %s, ORC %q, OGL %q, other %v; want %s, %q, %q", got.Mixed, credits(l), x, y, got.JSON["other_licenses"], want, orc, ogl)
		}
	}
	const both = "ORC Notice[Attribution[Hag Book, GM Core], OPEN GAME LICENSE Version 1.0a[Bestiary%s]]"
	check(fmt.Sprintf(both, ""), "Hag (Hag Book)", "Hag (Hag Book), Old Trick")
	// The rules API credits a template too: once in all.
	c.do("POST", p+"/steps", tmpl("credited"), 201)
	check(fmt.Sprintf(both, ", Bestiary 2"), "Hag (Hag Book)", "Hag (Hag Book), T template, Old Trick")
	// A part with a mark of its own isn't under the rest of what its entry is.
	trick := func(mark string) string {
		return `{"kind":"add","params":{"section":"/stat_block/defense/automatic_abilities","item":{"name":"New Trick"` + mark + `},"from":{"game_id":"hag","version":"1.5","name":"Hag"}}}`
	}
	claw := `{"kind":"add","params":{"section":"/stat_block/defense/automatic_abilities","item":{"name":"Claw","attack":{"name":"Melee","weapon":"claw","licensed_under":"OGL"}},"from":{"game_id":"hag","version":"1.5","name":"Hag"}}}`
	last := p + "/steps/" + c.do("POST", p+"/steps", claw, 201).Steps[1].ID
	check(fmt.Sprintf(both, ", Bestiary 2"), "Hag (Hag Book)", "Hag (Hag Book), T template, claw from Hag (Hag Book), Old Trick")
	c.do("DELETE", last, "", 200)
	last = p + "/steps/" + c.do("POST", p+"/steps", trick(`,"licensed_under":"ORC"`), 201).Steps[1].ID
	check(fmt.Sprintf(both, ", Bestiary 2"), "Hag (Hag Book), New Trick from Hag (Hag Book)", "Hag (Hag Book), T template, Old Trick")
	c.do("DELETE", last, "", 200)
	c.do("POST", p+"/steps", trick(""), 201)
	check(fmt.Sprintf(both, ", Bestiary 2"), "Hag (Hag Book), New Trick from Hag (Hag Book)", "Hag (Hag Book), T template, New Trick from Hag (Hag Book), Old Trick")

	for _, target := range []string{"/other_licenses", "other_licenses/0/name", "/stat_block/defense/automatic_abilities/0/licensed_under"} {
		c.do("POST", p+"/steps", `{"kind":"set","params":{"target":"`+target+`","value":"ORC"}}`, 400)
	}

	// Nor by changing all that holds it, but the rest of it can change.
	set := func(value, want string) {
		t.Helper()
		got := c.do("POST", p+"/steps", `{"kind":"set","params":{"target":"/stat_block/defense/automatic_abilities/@base.old-trick.0","value":`+value+`}}`, 201)
		if last := got.Results[len(got.Results)-1]; last.Status != want || want == lab.Failed && !strings.Contains(last.Reason, "which license") {
			t.Errorf("%s: %+v", value, last)
		}
	}
	set(`{"name":"Old Trick","licensed_under":"ORC"}`, lab.Failed)
	set(`{"name":"Older Trick","licensed_under":"OGL"}`, lab.Applied)
	set(`{"name":"My own"}`, lab.Applied) // something else in its place

	// A licence is never inside one that's inside another.
	old := "/" + c.do("POST", "", `{"name":"Hag","base":{"game_id":"oldhag","version":"1.5"}}`, 201).ID
	c.do("POST", old+"/steps", tmpl("two"), 201)
	if got := credits(parse[struct {
		JSON struct{ License map[string]any }
	}](t, c.as("ann", "GET", old, "", 200)).JSON.License); got != "OPEN GAME LICENSE Version 1.0a[Bestiary, ORC Notice[Attribution[Monster Core]], Bestiary 2]" {
		t.Error(got)
	}

	// In a whole creature that another app keeps.
	for others, want := range map[string]int{`[` + fakeCredits["old"] + `]`: 200, `null`: 200, `{}`: 400, `"x"`: 400} {
		doc := ownCreature(map[string]any{"defense.automatic_abilities": []any{map[string]any{"name": "Trick, Old", "licensed_under": "OGL"}}})
		doc["other_licenses"], doc["license"] = json.RawMessage(others), json.RawMessage(fakeCredits["elite"])
		body, _ := json.Marshal(map[string]any{"name": "Hag", "base": map[string]any{"json": doc}, "steps": []any{}})
		b := c.at("", "POST", "/api/ml/replay", string(body), want)
		if want != 200 {
			continue
		}
		got := parse[struct{ JSON map[string]any }](t, b).JSON
		if _, ogl := underEach(got["license"].(map[string]any)); got["other_licenses"] != nil || strings.Contains(others, "Bestiary") != strings.HasSuffix(ogl, ", Trick, Old") {
			t.Errorf("%s: %v", others, got["license"])
		}
		// Sent back, it says the same.
		body, _ = json.Marshal(map[string]any{"name": "Hag", "base": map[string]any{"json": got}, "steps": []any{}})
		if again := parse[struct{ JSON map[string]any }](t, c.at("", "POST", "/api/ml/replay", string(body), 200)).JSON; fmt.Sprint(again["license"]) != fmt.Sprint(got["license"]) {
			t.Errorf("sent back: %v", again["license"])
		}
		if !strings.Contains(others, "Bestiary") {
			continue
		}
		// With another that the app added since.
		more := strings.Replace(string(body), `"automatic_abilities":[`, `"automatic_abilities":[{"name":"Newer","licensed_under":"OGL"},`, 1)
		if _, ogl := underEach(parse[struct {
			JSON struct{ License map[string]any }
		}](t, c.at("", "POST", "/api/ml/replay", more, 200)).JSON.License); !strings.HasSuffix(ogl, ", Trick, Old, Newer") {
			t.Errorf("added since: %q", ogl)
		}
	}
}

// Each game_id here is one the rules service refuses, so only the entry ids can have been used.
func TestEntryIDs(t *testing.T) {
	c := newClient(t)
	ref := func(entry string) string {
		return `"entry_id":"` + entry + `","game_id":"gone","version":"1.0","name":"W"`
	}
	base := `{"entry_id":"suits","game_id":"gone","version":"1.0"}`
	p := "/" + c.do("POST", "", `{"name":"Suits","base":`+base+`}`, 201).ID
	if raw := string(c.as("ann", "GET", p+"/ref", "", 200)); raw != base+"\n" {
		t.Errorf("unchanged: %s", raw)
	}
	c.do("POST", p+"/steps", `{"kind":"add","params":{"section":"/stat_block/gear","item":{"name":"rope"},"from":{`+ref("sword")+`}}}`, 201)
	c.do("POST", p+"/steps", `{"kind":"equip","params":{`+ref("chain")+`,"replaces":"base.leather-armor.0","replaced":{`+ref("leather")+`},"worn":{"base.chain-mail.0":{`+ref("chain")+`}}}}`, 201)
	got := c.do("POST", p+"/steps", `{"kind":"template","params":{"entry_id":"a","game_id":"no","version":"1.0","name":"T"}}`, 201)
	for i, r := range got.Results {
		if r.Status != lab.Applied {
			t.Errorf("step %d: %+v", i, r)
		}
	}
	kept := string(c.as("ann", "GET", p+"/ref", "", 200))
	if !strings.Contains(kept, `"base":`+base) || strings.Count(kept, `"entry_id"`) != 6 {
		t.Errorf("ref: %s", kept)
	}

	step := func(kind, params string) string { return `{"kind":"` + kind + `","params":{` + params + `}}` }
	for _, bad := range []string{`3`, `""`, `null`} {
		no := `"entry_id":` + bad + `,"game_id":"sword","version":"1.0","name":"W"`
		for _, s := range []string{
			step("template", no), step("equip", no), step("unequip", no+`,"target":"/x"`),
			step("add", `"section":"/stat_block/gear","item":{},"from":{`+no+`}`),
			step("equip", ref("chain")+`,"replaces":"x","replaced":{`+no+`}`), step("equip", ref("chain")+`,"worn":{"x":{`+no+`}}`),
		} {
			c.do("POST", p+"/steps", s, 400)
		}
	}
	// One the rules service doesn't have, so the game_id finds it.
	if got := c.do("POST", "", `{"base":{"entry_id":"gone","game_id":"suits","version":"1.0"}}`, 201); got.Error != "" || got.Level == nil {
		t.Errorf("by game_id: %+v", got)
	}
	// What a game_id found isn't kept as the entry id's.
	if got := c.do("POST", "", `{"base":{"entry_id":"gone","game_id":"fencer","version":"1.0"}}`, 201); !strings.Contains(string(c.as("ann", "GET", "/"+got.ID, "", 200)), `"fist"`) {
		t.Errorf("another game_id: %+v", got)
	}
	for _, bad := range []string{`3`, `"` + strings.Repeat("x", 201) + `"`} {
		c.do("POST", "", `{"base":{"entry_id":`+bad+`,"game_id":"g1","version":"1.4"}}`, 400)
	}
}

func TestEquip(t *testing.T) {
	c := newClient(t)
	p := "/" + c.do("POST", "", `{"base":{"game_id":"fencer","version":"1.0"}}`, 201).ID
	equip := func(id, more string) string {
		return `{"kind":"equip","params":{"game_id":"` + id + `","version":"1.0","name":"W"` + more + `}}`
	}
	check := func(strikes, gear, credit string) {
		t.Helper()
		got := parse[struct {
			JSON struct {
				License   map[string]any
				StatBlock struct {
					Gear    []struct{ Name string }
					Offense struct {
						Actions []struct {
							Attack struct {
								Weapon string
								Bonus  struct{ Bonuses []int }
								Damage []struct{ Formula string }
							}
						} `json:"offensive_actions"`
					}
				} `json:"stat_block"`
			}
		}](t, c.as("ann", "GET", p, "", 200)).JSON
		var has, held []string
		for _, a := range got.StatBlock.Offense.Actions {
			has = append(has, fmt.Sprint(a.Attack.Weapon, a.Attack.Bonus.Bonuses, a.Attack.Damage[0].Formula))
		}
		for _, g := range got.StatBlock.Gear {
			held = append(held, g.Name)
		}
		cr := ""
		if got.License != nil {
			cr = credits(got.License)
		}
		if strings.Join(has, ", ") != strikes || strings.Join(held, ", ") != gear || cr != credit {
			t.Fatalf("got %v, %v, %s", has, held, cr)
		}
	}
	const book = "ORC Notice[Attribution[Player Core]]"
	got := c.do("POST", p+"/steps", equip("sword", ""), 201)
	check("fist[9 5 1]1d4+3, longsword[9 4 -1]1d8+3", "longsword", book)
	// The new Strike has an id, so a later step can change it.
	id := got.Steps[0].ID
	got = c.do("POST", p+"/steps", `{"kind":"bonus","params":{"target":"/stat_block/offense/offensive_actions/@`+id+`.melee.0/attack/damage/@`+id+`.slashing.0/formula","amount":2,"on":"value"}}`, 201)
	if statuses(got.Results) != "applied applied" {
		t.Fatalf("%+v", got.Results)
	}
	check("fist[9 5 1]1d4+3, longsword[9 4 -1]1d8+5", "longsword", book)
	c.do("PATCH", p+"/steps/"+id, `{"on":false}`, 200)
	check("fist[9 5 1]1d4+3", "", "")
	c.do("PATCH", p+"/steps/"+id, `{"on":true,"params":{"game_id":"sword","version":"1.0","name":"W","replaces":"base.melee.0"}}`, 200)
	check("longsword[9 4 -1]1d8+5", "longsword", book)

	got = c.do("POST", p+"/steps", equip("bow", ""), 201)
	if r := got.Results[2]; r.Status != lab.Failed || !strings.Contains(r.Reason, "ranged") {
		t.Fatalf("%+v", r)
	}
	got = c.do("POST", p+"/steps", equip("sword", `,"replaces":"gone.0"`), 201)
	if statuses(got.Results) != "applied applied failed waiting" {
		t.Fatalf("%+v", got.Results)
	}
	got = c.do("POST", p+"/steps", equip("fencer", ""), 201) // not an item
	if got.Results[4].Status != lab.Failed {
		t.Fatalf("%+v", got.Results)
	}
	for _, bad := range []string{`"game_id":"sword","version":"1.0"`, `"game_id":"sword","version":"1.0","name":"W","replaces":3`, `"item":{},"name":"W"`, `"game_id":"sword","version":"1.0","name":"W","item":{"stat_block":{"runes":[]}}`} {
		c.do("POST", p+"/steps", `{"kind":"equip","params":{`+bad+`}}`, 400)
	}
}

// Armor swaps in one step, and comes off with its AC. Only what's put on is credited.
func TestArmor(t *testing.T) {
	c := newClient(t)
	p := "/" + c.do("POST", "", `{"base":{"game_id":"guard","version":"1.0"}}`, 201).ID
	ref := func(id string) string { return `"game_id":"` + id + `","version":"1.0","name":"W"` }
	check := func(want string) {
		t.Helper()
		got := parse[struct {
			JSON struct {
				License   map[string]any
				StatBlock struct {
					Gear    []struct{ Name string }
					Defense struct{ AC struct{ Value int } }
				} `json:"stat_block"`
			}
		}](t, c.as("ann", "GET", p, "", 200)).JSON
		if s := fmt.Sprintf("%d %v %s", got.StatBlock.Defense.AC.Value, got.StatBlock.Gear, credits(got.License)); s != want {
			t.Fatalf("got %s, want %s", s, want)
		}
	}
	swap := `{"kind":"equip","params":{` + ref("chain") + `,"replaces":"base.leather-armor.0","replaced":{` + ref("leather") + `}}}`
	id := c.do("POST", p+"/steps", swap, 201).Steps[0].ID
	check("20 [{chain mail}] ORC Notice[Attribution[Player Core]]")
	got := c.do("POST", p+"/steps", `{"kind":"unequip","params":{`+ref("chain")+`,"target":"/stat_block/gear/@`+id+`.chain-mail.0"}}`, 201)
	if statuses(got.Results) != "applied applied" {
		t.Fatalf("%+v", got.Results)
	}
	check("16 [] ORC Notice[Attribution[Player Core]]")
	for _, bad := range []string{
		`"kind":"equip","params":{` + ref("chain") + `,"replaces":"x","replaced":{"game_id":"leather"}}`,
		`"kind":"equip","params":{` + ref("chain") + `,"replaced":{` + ref("leather") + `}}`,
		`"kind":"unequip","params":{` + ref("chain") + `}`,
		`"kind":"unequip","params":{` + ref("chain") + `,"target":"/stat_block/gear/@x","replaced":"x"}`,
		`"kind":"unequip","params":{` + ref("chain") + `,"target":"/stat_block/gear/@x","worn":"x"}`,
		`"kind":"unequip","params":{` + ref("chain") + `,"target":"/stat_block/gear/@x","worn":{"y":{"game_id":"leather"}}}`,
		`"kind":"unequip","params":{` + ref("chain") + `,"target":"/stat_block/gear/@x","worn":{` + many(ref("leather"), 11) + `}}`,
	} {
		c.do("POST", p+"/steps", "{"+bad+"}", 400)
	}
}

// Runes and a material go on in order, count in its numbers, and are credited. One that doesn't fit fails the step, and
// what a GM chose is in no log.
func TestRunes(t *testing.T) {
	c := newClient(t)
	p := "/" + c.do("POST", "", `{"base":{"game_id":"guard","version":"1.0"}}`, 201).ID
	ref := func(id string) string { return `"game_id":"` + id + `","version":"1.0","name":"W"` }
	equip := func(more string) string {
		return `{"kind":"equip","params":{` + ref("chain") + `,"replaces":"base.leather-armor.0","replaced":{` + ref("leather") + `}` + more + `}}`
	}
	const fire = `"choices":{"damage_type":"fire"}`
	all := `,"runes":[{` + ref("potency") + `,"grade":5},{` + ref("resilient") + `,"grade":8},{` + ref("resistant") + `,"grade":8,` + fire + `}],"material":{` + ref("iron") + `,"grade":"low"}`
	got := c.do("POST", p+"/steps", equip(all), 201)
	if statuses(got.Results) != "applied" {
		t.Fatalf("%+v", got.Results)
	}
	raw := string(c.as("ann", "GET", p, "", 200))
	doc := parse[struct {
		JSON struct {
			License   map[string]any
			StatBlock struct {
				Gear []struct {
					Name     string
					Runes    []struct{ Choices map[string]string }
					Material struct{ Grade string }
				}
				Defense struct{ AC struct{ Value int } }
			} `json:"stat_block"`
		}
	}](t, []byte(raw)).JSON
	line := doc.StatBlock.Gear[0]
	if doc.StatBlock.Defense.AC.Value != 21 || line.Name != "+1 resilient energy-resistant cold iron chain mail" || len(line.Runes) != 3 || line.Runes[2].Choices["damage_type"] != "fire" || line.Material.Grade != "low" {
		t.Errorf("%d %+v", doc.StatBlock.Defense.AC.Value, line)
	}
	if cr := credits(doc.License); !strings.Contains(cr, "Player Core") || !strings.Contains(cr, "GM Core") {
		t.Errorf("credits: %s", cr)
	}
	if got := c.do("POST", p+"/steps", equip(`,"runes":[{`+ref("winged")+`,"choices":{"to":"`+marker+`"}}]`), 201); statuses(got.Results) != "applied failed" || !strings.Contains(got.Results[1].Reason, "can't go on this") {
		t.Errorf("%+v", got.Results)
	}
	c.do("PATCH", p+"/steps/"+got.Steps[0].ID, `{"params":{`+ref("chain")+`,"replaces":"base.leather-armor.0","replaced":{`+ref("leather")+`},"runes":[]}}`, 200)

	rune := func(more string) string { return `,"runes":[{` + ref("potency") + more + `}]` }
	nine := `"a":"b"`
	for i := range 8 {
		nine += fmt.Sprintf(`,"k%d":"b"`, i)
	}
	for _, bad := range []string{
		`,"runes":{}`, `,"runes":[3]`, `,"runes":[{"game_id":"potency"}]`, `,"runes":[` + strings.Repeat(`{`+ref("potency")+`},`, 10) + `{` + ref("potency") + `}]`,
		rune(`,"grade":"low"`), rune(`,"grade":1.5`), rune(`,"choices":{}`), rune(`,"choices":[]`), rune(`,"choices":{` + nine + `}`), rune(`,"choices":{"a":" "}`), rune(`,"choices":{"a":3}`),
		rune(`,"choices":{"a":[]}`), rune(`,"choices":{"a":["b",""]}`), rune(`,"choices":{"a":["b",null]}`), rune(`,"choices":{"a":"` + strings.Repeat("x", 101) + `"}`), rune(`,"choices":{" ":"b"}`),
		`,"material":"iron"`, `,"material":{` + ref("iron") + `,"grade":2}`, `,"material":{` + ref("iron") + `,"grade":"best"}`,
	} {
		c.do("POST", p+"/steps", equip(bad), 400)
	}
	for _, bad := range []string{
		`"kind":"unequip","params":{` + ref("chain") + `,"target":"/x"` + rune("") + `}`,
		`"kind":"equip","params":{` + ref("chain") + `,"replaces":"x","replaced":{` + ref("leather") + rune("") + `}}`,
		`"kind":"equip","params":{` + ref("chain") + `,"worn":{"x":{` + ref("leather") + `,"material":{` + ref("iron") + `}}}}`,
	} {
		c.do("POST", p+"/steps", "{"+bad+"}", 400)
	}
}

func many(ref string, n int) string {
	all := make([]string, n)
	for i := range all {
		all[i] = fmt.Sprintf(`"w%d":{%s}`, i, ref)
	}
	return strings.Join(all, ",")
}

// A creature with two suits: its AC counts the better, so taking that off leaves it in the other.
func TestTwoSuits(t *testing.T) {
	c := newClient(t)
	p := "/" + c.do("POST", "", `{"base":{"game_id":"suits","version":"1.0"}}`, 201).ID
	ref := func(id string) string { return `"game_id":"` + id + `","version":"1.0","name":"W"` }
	off := func(more string) string {
		return `{"kind":"unequip","params":{` + ref("chain") + `,"target":"/stat_block/gear/@base.chain-mail.0"` + more + `}}`
	}
	got := c.do("POST", p+"/steps", off(""), 201)
	if statuses(got.Results) != "failed" || !strings.Contains(got.Results[0].Reason, "leather armor") {
		t.Fatalf("%+v", got.Results)
	}
	c.do("DELETE", p+"/steps/"+got.Steps[0].ID, "", 200)
	got = c.do("POST", p+"/steps", off(`,"worn":{"base.leather-armor.0":{`+ref("leather")+`}}`), 201)
	ac := parse[struct {
		JSON struct {
			StatBlock struct {
				Defense struct{ AC struct{ Value int } }
			} `json:"stat_block"`
		}
	}](t, c.as("ann", "GET", p, "", 200)).JSON.StatBlock.Defense.AC.Value
	if statuses(got.Results) != "applied" || ac != 17 { // chain mail is +4 and leather +1, both with Dex +1
		t.Fatalf("AC %d, %+v", ac, got.Results)
	}
}

// An item written by hand but filled in from a published one credits that one's book.
func TestAddFrom(t *testing.T) {
	c := newClient(t)
	p := "/" + c.do("POST", "", `{"base":{"game_id":"fencer","version":"1.0"}}`, 201).ID
	add := func(from string) string {
		return `{"kind":"add","params":{"section":"/stat_block/offense/offensive_actions","item":{"name":"Leap"}` + from + `}}`
	}
	from := func(id string) string { return `,"from":{"game_id":"` + id + `","version":"1.0","name":"W"}` }
	check := func(want string) {
		t.Helper()
		got := parse[struct {
			JSON struct{ License map[string]any }
		}](t, c.as("ann", "GET", p, "", 200)).JSON.License
		if (got == nil) != (want == "") || got != nil && credits(got) != want {
			t.Fatalf("got %v, want %s", got, want)
		}
	}
	for _, f := range []string{"", from("bow")} { // the bow has no licence
		c.do("POST", p+"/steps", add(f), 201)
		check("")
	}
	got := c.do("POST", p+"/steps", add(from("sword")), 201)
	check("ORC Notice[Attribution[Player Core]]")
	c.do("PATCH", p+"/steps/"+got.Steps[2].ID, `{"on":false}`, 200)
	check("")
	got = c.do("POST", p+"/steps", add(from("gone")), 201)
	if statuses(got.Results) != "applied applied off failed" { // never there without its credit
		t.Fatalf("%+v", got.Results)
	}
	for _, bad := range []string{`"sword"`, `null`, `{"game_id":"sword","version":"1.0"}`} {
		c.do("POST", p+"/steps", add(`,"from":`+bad), 400)
	}
}

func TestEditionAndCredits(t *testing.T) {
	c := newClient(t)
	const (
		orc = "ORC Notice[Attribution[GM Core%s], Attributing us[Pathfinder Open Reference], Reserved Material, Expressly Designated Licensed Material%s]"
		ogl = "OPEN GAME LICENSE Version 1.0a[Gamemastery Guide%s]"
	)
	check := func(p, edition, want string) {
		t.Helper()
		got := parse[struct {
			JSON struct {
				Edition string
				License map[string]any
			}
		}](t, c.as("ann", "GET", p, "", 200)).JSON
		if got.Edition != edition || credits(got.License) != want || got.License["license"] == "" {
			t.Fatalf("%s, %s; want %s, %s", got.Edition, credits(got.License), edition, want)
		}
	}
	road := func(edition string) string {
		return `{"params":{"road_map":"brute","level":1` + edition + `}}`
	}
	made := c.do("POST", "", `{}`, 201)
	p := "/" + made.ID
	step := p + "/steps/" + c.do("POST", p+"/steps", `{"kind":"roadmap",`+road("")[1:], 201).Steps[0].ID
	check(p, "remastered", fmt.Sprintf(orc, "", ""))
	c.do("PATCH", step, road(`,"edition":"legacy"`), 200)
	check(p, "legacy", fmt.Sprintf(ogl, ""))
	c.do("PATCH", step, road(`,"edition":"mythic"`), 400)
	c.do("PATCH", step, road(`,"edition":null`), 400)

	// Each template's book is credited once, and one under the other licence brings it along.
	c.do("PATCH", step, road(`,"edition":"remastered"`), 200)
	for _, id := range []string{"elite", "elite", "uncredit"} {
		c.do("POST", p+"/steps", tmpl(id), 201)
	}
	check(p, "remastered", fmt.Sprintf(orc, ", Monster Core", ""))
	old := c.do("POST", p+"/steps", tmpl("old"), 201)
	check(p, "remastered", fmt.Sprintf(orc, ", Monster Core", ", OPEN GAME LICENSE Version 1.0a[Bestiary]"))

	// The edition can change under them. What's left of the other licence stays whole.
	c.do("PATCH", p+"/steps/"+old.Steps[4].ID, `{"on":false}`, 200)
	check(p, "remastered", fmt.Sprintf(orc, ", Monster Core", ""))
	c.do("PATCH", step, road(`,"edition":"legacy"`), 200)
	check(p, "legacy", fmt.Sprintf(ogl, ", ORC Notice[Attribution[Monster Core], Reserved Material]"))
	for _, s := range old.Steps[1:] {
		c.do("DELETE", p+"/steps/"+s.ID, "", 200)
	}
	c.do("PATCH", step, road(`,"edition":"legacy"`), 200)
	c.do("POST", p+"/steps", tmpl("old"), 201)
	check(p, "legacy", fmt.Sprintf(ogl, ", Bestiary"))

	// A published creature with no licence of its own takes its template's.
	b := "/" + c.do("POST", "", fromBook, 201).ID
	c.do("POST", b+"/steps", tmpl("old"), 201)
	check(b, "", "OPEN GAME LICENSE Version 1.0a[Bestiary]")
}

// Whoever shares a creature is credited for what they added, in each licence it's under.
func TestSharingCreditsItsOwner(t *testing.T) {
	c := newClient(t)
	year := time.Now().UTC().Year()
	type part struct {
		Name, Text string
		Sections   []part
	}
	licence := func(sub, path string) part {
		t.Helper()
		return parse[struct{ JSON struct{ License part } }](t, c.as(sub, "GET", path, "", 200)).JSON.License
	}
	// lines lists the texts that credit the owner, with the parts they're in.
	var lines func(p part, in string) []string
	lines = func(p part, in string) (out []string) {
		if strings.Contains(p.Text, " Ann") {
			out = append(out, in+": "+p.Text)
		}
		for _, s := range p.Sections {
			out = append(out, lines(s, p.Name)...)
		}
		return out
	}
	p := "/" + c.do("POST", "", `{"name":"Bestiary"}`, 201).ID // a book's name is no reason to leave it out
	step := c.do("POST", p+"/steps", `{"kind":"roadmap","params":{"road_map":"brute","level":1,"edition":"legacy"}}`, 201).Steps[0].ID
	c.do("POST", p+"/steps", tmpl("old"), 201)
	if got := lines(licence("ann", p), ""); got != nil {
		t.Fatalf("before sharing: %q", got)
	}
	c.as("ann", "PUT", p+"/share", `{"author_name":"Ann"}`, 200)
	want := fmt.Sprintf("***Bestiary*** © %d, Ann", year)
	for _, path := range []string{p, p + "/shared", p + "/ref"} {
		if got := lines(licence("ann", path), ""); len(got) != 1 || got[0] != "OPEN GAME LICENSE Version 1.0a: "+want {
			t.Fatalf("%s: %q", path, got)
		}
	}

	// The ORC notice has a place for it. What's typed can't make links or tags.
	c.do("DELETE", p+"/steps/"+c.do("GET", p, "", 200).Steps[1].ID, "", 200)
	c.do("PATCH", p+"/steps/"+step, `{"params":{"road_map":"brute","level":1}}`, 200)
	c.do("PATCH", p, `{"name":"[Grik](http://x)\n<b>*"}`, 200)
	want = fmt.Sprintf(`***\[Grik\](http://x) \<b\>\**** © %d, Ann`, year)
	if got := lines(licence("", p+"/shared"), ""); len(got) != 1 || got[0] != "Attributing us: "+want {
		t.Fatalf("ORC: %q", got)
	}
	c.do("PATCH", p, `{"name":"Grik"}`, 200)
	c.rules.down = true // or adding it while shared is refused
	c.do("POST", p+"/steps", tmpl("oldwhole"), 201)
	c.rules.down = false // now it's under both, and only the owner's to read
	if got := lines(licence("ann", p+"/shared"), ""); len(got) != 2 || !strings.HasPrefix(got[0], "Attributing us: ") || !strings.HasPrefix(got[1], "OPEN GAME LICENSE Version 1.0a: ") {
		t.Fatalf("both: %q", got)
	}

	c.as("ann", "DELETE", p+"/share", "", 200)
	if got := lines(licence("ann", p), ""); got != nil {
		t.Fatalf("after sharing stops: %q", got)
	}

	// A published creature with only a template on it has nothing of theirs.
	p = "/" + c.do("POST", "", fromBook, 201).ID
	c.do("POST", p+"/steps", tmpl("old"), 201)
	c.as("ann", "PUT", p+"/share", `{"author_name":"Ann"}`, 200)
	if got := lines(licence("", p+"/shared"), ""); got != nil {
		t.Fatalf("nothing of theirs: %q", got)
	}
	c.do("POST", p+"/steps", numStep("bonus", "/stat_block/defense/ac/value", `"amount":1,"on":"value"`), 201)
	if got := lines(licence("", p+"/shared"), ""); len(got) != 1 {
		t.Fatalf("changed: %q", got)
	}
	c.rules.down = true // the block stays as it was, and so does the line
	c.do("POST", p+"/steps", `{"index":0,`+tmpl("elite")[1:], 201)
	if got := lines(licence("ann", p+"/shared"), ""); len(got) != 1 {
		t.Fatalf("pending: %q", got)
	}
}
