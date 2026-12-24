package api

import (
	"bytes"
	"compress/gzip"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"regexp"
	"strings"
	"testing"

	"github.com/521studios/monster-lab/internal/lab"
	"github.com/aws/aws-sdk-go-v2/service/dynamodb/types"
)

type sharedJSON struct {
	ID, Name     string
	Author       string `json:"author_name"`
	Mine, Hidden bool
	Shared       bool
	JSON         *struct{ Name string }
	Reports      []struct{ ID, Reason string }
}

func parse[T any](t *testing.T, b []byte) (v T) {
	t.Helper()
	if err := json.Unmarshal(b, &v); err != nil {
		t.Fatalf("%v: %s", err, b)
	}
	return v
}

// Only a creature that's shared and not hidden is found or read by anyone else,
// and nothing they see names its owner.
func TestSharing(t *testing.T) {
	c := newClient(t)
	id := c.do("POST", "", fromBook, 201).ID
	p := "/" + id
	community := func() string { names, _, _ := c.search("", "scope=community", 200); return names }
	// seen checks who can read it: strangers signed in and out, and the owner.
	seen := func(when string, bob, anyone int) {
		t.Helper()
		for _, route := range []string{"/ref", "/shared"} {
			c.as("bob", "GET", p+route, "", bob)
			c.as("", "GET", p+route, "", anyone)
		}
		c.as("ann", "GET", p+"/ref", "", 200)
		if (community() != "") != (anyone == 200) {
			t.Fatalf("%s: the community sees %q", when, community())
		}
	}

	seen("before", 404, 401)
	c.as("ann", "GET", p+"/shared", "", 404)
	c.as("", "GET", "/nope/ref", "", 401) // the same as one that exists
	c.as("bob", "PUT", p+"/share", `{"author_name":"Bob"}`, 404)
	for _, name := range []string{"", "  ", strings.Repeat("é", 101), "ann@example.com", "Ann <ann@example.com>"} {
		c.as("ann", "PUT", p+"/share", fmt.Sprintf(`{"author_name":%q}`, name), 400)
	}
	seen("refused", 404, 401)

	c.as("ann", "PUT", p+"/share", `{"author_name":" Ann of @Absalom "}`, 200)
	seen("shared", 200, 200)
	raw := c.as("", "GET", p+"/shared", "", 200)
	got := parse[sharedJSON](t, raw)
	if got.Author != "Ann of @Absalom" || got.Mine || got.JSON == nil || got.JSON.Name != got.Name {
		t.Fatalf("shared page: %s", raw)
	}
	if !parse[sharedJSON](t, c.as("ann", "GET", p+"/shared", "", 200)).Mine {
		t.Fatal("the owner isn't told it's theirs")
	}
	for k, row := range c.db.rows {
		if strings.HasPrefix(k, "LABSHARED") && strings.Contains(text(row["payload"]), `"ann"`) {
			t.Fatal("the community's list holds the owner")
		}
	}
	if s := string(raw); strings.Contains(s, `"ann"`) || strings.Contains(s, "owner") || strings.Contains(s, "steps") {
		t.Fatalf("the shared page tells too much: %s", s)
	}
	for _, m := range []string{"PATCH", "DELETE", "GET"} { // shared is only to look at
		c.as("bob", m, p, `{"name":"Mine now"}`, 404)
	}

	// The list follows a change, and your own list says how it stands.
	c.do("PATCH", p, `{"name":"Renamed"}`, 200)
	c.as("ann", "PUT", p+"/share", `{"author_name":"Annie"}`, 200)
	if _, first, _ := c.search("", "scope=community&q=renamed", 200); first.Author != "Annie" || first.Share != nil {
		t.Fatalf("community row: %+v", first)
	}
	if _, first, _ := c.search("ann", "", 200); first.Share == nil || !first.Share.On || first.Author != "" {
		t.Fatalf("own row: %+v", first)
	}

	c.as("ann", "DELETE", p+"/share", "", 200)
	seen("stopped", 404, 401)
	if _, first, _ := c.search("ann", "", 200); first.Share == nil || first.Share.On || first.Share.Author != "Annie" {
		t.Fatalf("the name to offer next time: %+v", first.Share)
	}
	c.as("ann", "PUT", p+"/share", `{"author_name":"Ann"}`, 200)
	seen("again", 200, 200)
	c.as("ann", "PUT", p+"/share", fmt.Sprintf(`{"author_name":%q}`, strings.Repeat("é", 100)), 200)

	// A stale block that a stranger reads is caught up once, for everyone.
	c.rules.down = true
	c.do("POST", p+"/steps", tmpl("a"), 201)
	c.rules.down = false
	stale := c.db.rows["LABCREATURE#"+id+"|CREATURE"]["rev"]
	c.as("", "GET", p+"/shared", "", 200)
	if c.db.rows["LABCREATURE#"+id+"|CREATURE"]["rev"] == stale {
		t.Fatal("a stranger's read didn't keep the replay")
	}

	c.db.down = true
	c.as("", "GET", p+"/shared", "", 500)
	c.db.down = false
	c.do("DELETE", p, "", 204)
	if community() != "" || len(c.db.rows) != 0 {
		t.Fatalf("left after deleting: %v", c.db.rows)
	}
}

// A creature under both licences is its owner's alone, and one that may be is too until it's
// worked out (521-architect monster-lab.md §5).
func TestMixedStaysPrivate(t *testing.T) {
	c := newClient(t)
	id := c.do("POST", "", `{}`, 201).ID
	p := "/" + id
	step := func(kind, params string, want int) string {
		t.Helper()
		b := c.as("ann", "POST", p+"/steps", `{"kind":"`+kind+`","params":{`+params+`}}`, want)
		if want != 201 {
			if !strings.Contains(string(b), `"mixed"`) || !strings.Contains(string(b), "stop sharing") {
				t.Fatalf("%s", b)
			}
			return ""
		}
		s := parse[struct{ Steps []lab.Step }](t, b).Steps
		return p + "/steps/" + s[len(s)-1].ID
	}
	road := func(edition string) string { return `"road_map":"brute","level":1,"edition":"` + edition + `"` }
	entry := func(id string) string { return `"game_id":"` + id + `","version":"1.0","name":"W"` }
	share := func(want int, code string) {
		t.Helper()
		if b := c.as("ann", "PUT", p+"/share", `{"author_name":"Ann"}`, want); !strings.Contains(string(b), code) {
			t.Fatalf("%s", b)
		}
	}
	// seen checks what everyone gets, and what the owner is told.
	seen := func(when string, public, mixed bool) {
		t.Helper()
		// The owner last: opening it works it out again.
		names, _, _ := c.search("", "scope=community", 200)
		anyone, bob := 401, 404
		if public {
			anyone, bob = 200, 200
		}
		for _, route := range []string{"/ref", "/shared"} {
			c.as("", "GET", p+route, "", anyone)
			c.as("bob", "GET", p+route, "", bob)
			c.as("admin", "GET", p+route, "", bob)
		}
		got := parse[struct{ Mixed bool }](t, c.as("ann", "GET", p, "", 200)).Mixed
		_, own, _ := c.search("ann", "", 200)
		if (names != "") != public || got != mixed || own.Mixed != mixed {
			t.Fatalf("%s: listed %q, mixed %v, in the list %v", when, names, got, own.Mixed)
		}
	}
	edition := step("roadmap", road("remastered"), 201)
	bonus := step("bonus", `"target":"/stat_block/defense/ac/value","amount":1,"on":"value"`, 201)
	// Each way in: a template, a published weapon, one a hand-written item is from, the edition.
	for _, s := range [][2]string{{"template", entry("old")}, {"equip", entry("oldsword")}, {"add", `"section":"/stat_block/gear","item":{},"from":{` + entry("oldsword") + `}`}} {
		at := step(s[0], s[1], 201)
		share(409, `"mixed"`)
		c.do("PATCH", at, `{"on":false}`, 200)
		share(200, "")
		c.as("ann", "PATCH", at, `{"on":true}`, 409)
		c.do("DELETE", at, "", 200)
		seen(s[0], true, false)
		step(s[0], s[1], 409)
		c.as("ann", "DELETE", p+"/share", "", 200)
	}
	elite := step("template", entry("elite"), 201)
	share(200, "")
	c.as("ann", "PATCH", edition, `{"params":{`+road("legacy")+`}}`, 409)
	seen("as it was", true, false)

	// With the rules away, a change of your own leaves it listed; new published content doesn't.
	// It was stored before what it had brought in was kept.
	forget(t, c.db.rows["LABCREATURE#"+id+"|CREATURE"], `,"brought":\[[^]]*\]`)
	c.as("", "POST", p+"/reports", `{"reason":"rude"}`, 204)
	c.rules.down = true
	c.do("PATCH", bonus, `{"on":false}`, 200)
	if names, _, _ := c.search("", "scope=community", 200); names == "" {
		t.Fatal("a pending change of the owner's hid it")
	}
	old := step("template", entry("old"), 201)
	seen("not known", false, true)
	share(503, `"pending"`)
	c.rules.down = false
	c.do("PATCH", p, `{"name":"Mine"}`, 200) // not what mixed it
	seen("found to be mixed", false, true)
	// An admin still has its reports to deal with, but not what's in it.
	if got := string(c.at("admin", "GET", "/api/ml/reports", "", 200)); !strings.Contains(got, "rude") || !strings.Contains(got, `"level":null,"traits":[],"size":""`) {
		t.Fatal(got)
	}
	if s := parse[struct{ Share lab.Share }](t, c.as("ann", "GET", p, "", 200)).Share; !s.On {
		t.Fatal("it was unshared")
	}
	c.do("PATCH", bonus, `{"on":true}`, 200) // it can still be changed
	c.do("DELETE", old, "", 200)
	seen("without it", true, false)

	// The same outage, but what came in is of the same kind: listed again once worked out.
	c.rules.down = true
	c.do("DELETE", elite, "", 200)
	step("template", entry("elite2"), 201)
	seen("not known", false, true)
	c.rules.down = false
	c.as("", "GET", p+"/shared", "", 200) // by whoever asks first
	seen("worked out", true, false)
}

// forget takes what matches re out of a stored creature's finished block.
func forget(t *testing.T, row map[string]types.AttributeValue, re string) {
	t.Helper()
	z, err := gzip.NewReader(bytes.NewReader(row["finished"].(*types.AttributeValueMemberB).Value))
	if err != nil {
		t.Fatal(err)
	}
	was, err := io.ReadAll(z)
	if err != nil {
		t.Fatal(err)
	}
	now := regexp.MustCompile(re).ReplaceAll(was, nil)
	if len(now) == len(was) {
		t.Fatalf("%s", was)
	}
	var b bytes.Buffer
	w := gzip.NewWriter(&b)
	_, _ = w.Write(now)
	_ = w.Close()
	row["finished"] = &types.AttributeValueMemberB{Value: b.Bytes()}
}

// While a step can't be tried, only published content that's new to the creature counts
// against it.
func TestPendingContent(t *testing.T) {
	with := func(brought ...string) bool {
		c := lab.Creature{
			Steps:    []lab.Step{{ID: "a", Kind: "template", Params: json.RawMessage(`{"game_id":"elite","version":"1.0"}`)}, {ID: "b", Kind: "bonus", Params: json.RawMessage(`{}`)}},
			Finished: lab.Finished{Brought: brought, Results: []lab.Result{{Step: "a", Status: lab.Pending}, {Step: "b", Status: lab.Pending}}},
		}
		return c.Mixed()
	}
	if with("elite@1.0") || !with() || !with("elite@1.1") {
		t.Fatal(with("elite@1.0"), with(), with("elite@1.1"))
	}
}

func TestSharingNeedsABlockAndItsCredits(t *testing.T) {
	c := newClient(t)
	share := func(id string, want int) string {
		return string(c.as("ann", "PUT", "/"+id+"/share", `{"author_name":"Ann"}`, want))
	}
	if got := share(c.do("POST", "", `{}`, 201).ID, 409); !strings.Contains(got, "no_block") {
		t.Fatal(got)
	}
	// One that can't be replayed yet has a base and no level, and one whose rules
	// come back is replayed as it's shared.
	c.rules.down = true
	late := c.do("POST", "", fromBook, 201).ID
	share(late, 409)
	c.rules.down = false
	share(late, 200)

	// One built from scratch and stored before it had a licence, with the rules away.
	one := 1
	old := lab.Creature{Finished: lab.Finished{Level: &one, JSON: json.RawMessage(`{"stat_block":{}}`)}}
	if err := old.ShareAs("Ann"); !errors.Is(err, lab.ErrNoBlock) {
		t.Fatalf("shared without a licence: %v", err)
	}

	id := c.do("POST", "", fromBook, 201).ID
	for _, target := range []string{"/license", "/license/name", "license", "/sources/0", "/edition"} {
		c.do("POST", "/"+id+"/steps", numStep("set", target, `"value":"Mine"`), 400)
		c.do("POST", "/"+id+"/steps", `{"kind":"add","params":{"section":"`+target+`","item":{"name":"Mine"}}}`, 400)
		c.do("POST", "/"+id+"/steps", `{"kind":"remove","params":{"target":"`+target+`"}}`, 400)
	}
	// A step from before those were refused.
	step := c.do("POST", "/"+id+"/steps", numStep("set", "/licence", `"value":"Mine"`), 201)
	row := c.db.rows["LABCREATURE#"+id+"|CREATURE"]
	row["payload"] = str(strings.Replace(text(row["payload"]), "/licence", "/license", 1))
	if got := share(id, 400); !strings.Contains(got, "licence") {
		t.Fatal(got)
	}
	c.do("DELETE", "/"+id+"/steps/"+step.Steps[0].ID, "", 200)
	share(id, 200)
}

func TestReportsAndHiding(t *testing.T) {
	c := newClient(t)
	id := c.do("POST", "", fromBook, 201).ID
	p := "/" + id
	list := func() []sharedJSON {
		return parse[struct{ Creatures []sharedJSON }](t, c.at("admin", "GET", "/api/ml/reports", "", 200)).Creatures
	}
	c.as("", "POST", p+"/reports", `{"reason":"rude"}`, 404) // not shared
	c.as("admin", "PUT", p+"/hidden", `{"hidden":true}`, 404)
	c.as("ann", "PUT", p+"/share", `{"author_name":"Ann"}`, 200)
	for _, reason := range []string{"", " ", strings.Repeat("é", 501)} {
		c.as("", "POST", p+"/reports", fmt.Sprintf(`{"reason":%q}`, reason), 400)
	}
	c.as("", "POST", p+"/reports", `{"reason":" rude "}`, 204)
	c.as("bob", "POST", p+"/reports", fmt.Sprintf(`{"reason":%q}`, strings.Repeat("é", 500)), 204)

	for who, want := range map[string]bool{"ann": false, "admin": true} {
		if got := parse[struct{ Admin bool }](t, c.at(who, "GET", "/api/ml/me", "", 200)).Admin; got != want {
			t.Fatalf("/me tells %s admin is %v", who, got)
		}
	}
	// Moderating is for admins only.
	report := list()[0].Reports[0]
	for _, sub := range []string{"ann", "bob", ""} {
		c.at(sub, "GET", "/api/ml/reports", "", 403)
		c.as(sub, "PUT", p+"/hidden", `{"hidden":true}`, 403)
		c.as(sub, "DELETE", p+"/reports/"+report.ID, "", 403)
	}
	if got := list(); len(got) != 1 || got[0].ID != id || got[0].Author != "Ann" || len(got[0].Reports) != 2 || (got[0].Reports[0].Reason == "rude") == (got[0].Reports[1].Reason == "rude") || got[0].Hidden || !got[0].Shared {
		t.Fatalf("reports: %+v", got)
	}

	c.as("admin", "PUT", p+"/hidden", `{}`, 400)
	c.as("admin", "PUT", p+"/hidden", `{"hidden":true}`, 204)
	if names, _, _ := c.search("", "scope=community", 200); names != "" {
		t.Fatalf("hidden, and still listed: %s", names)
	}
	c.as("", "GET", p+"/ref", "", 401)
	c.as("bob", "GET", p+"/shared", "", 404)
	c.as("bob", "POST", p+"/reports", `{"reason":"rude"}`, 404)
	if !parse[sharedJSON](t, c.as("admin", "GET", p+"/shared", "", 200)).Hidden { // to look at again
		t.Fatal("an admin isn't told it's hidden")
	}
	if got := list(); len(got) != 1 || len(got[0].Reports) != 2 || !got[0].Hidden || !got[0].Shared {
		t.Fatalf("hidden and reported: %+v", got)
	}
	c.do("PATCH", p, `{"name":"Still mine"}`, 200)
	// Its owner can't undo it, by any order of sharing and stopping.
	if got := c.as("ann", "PUT", p+"/share", `{"author_name":"Ann"}`, 409); !strings.Contains(string(got), `"hidden"`) {
		t.Fatalf("%s", got)
	}
	c.as("ann", "DELETE", p+"/share", "", 200)
	c.as("ann", "PUT", p+"/share", `{"author_name":"Ann"}`, 409)
	c.as("admin", "GET", p+"/shared", "", 404) // withdrawn: not an admin's to read

	if got := list(); len(got) != 1 || got[0].Shared || !got[0].Hidden {
		t.Fatalf("withdrawn, with reports: %+v", got)
	}

	// Dismissing takes only the report; a hidden creature stays on the list.
	for _, r := range list()[0].Reports {
		c.as("admin", "DELETE", p+"/reports/"+r.ID, "", 204)
	}
	if got := list(); len(got) != 1 || got[0].Shared || !got[0].Hidden || got[0].Reports == nil || len(got[0].Reports) != 0 || got[0].Name != "Still mine" {
		t.Fatalf("after dismissing: %+v", got)
	}
	c.as("admin", "PUT", p+"/hidden", `{"hidden":false}`, 204)
	if got := list(); len(got) != 0 {
		t.Fatalf("after unhiding: %+v", got)
	}
	c.as("", "GET", p+"/ref", "", 401) // still withdrawn
	c.as("ann", "PUT", p+"/share", `{"author_name":"Ann"}`, 200)
	c.as("", "GET", p+"/ref", "", 200)

	// Reports stop piling up, for that creature only, and go with it. A dismissed
	// one makes room.
	other := "/" + c.do("POST", "", fromBook, 201).ID
	c.as("ann", "PUT", other+"/share", `{"author_name":"Ann"}`, 200)
	for range 25 {
		c.as("", "POST", p+"/reports", `{"reason":"spam"}`, 204)
	}
	c.as("", "POST", other+"/reports", `{"reason":"rude"}`, 204)
	kept := func() string {
		s := ""
		for _, r := range list() {
			s += fmt.Sprintf("%s:%d ", map[string]string{id: "p", other[1:]: "other"}[r.ID], len(r.Reports))
		}
		return s
	}
	if got := kept(); got != "p:20 other:1 " {
		t.Fatalf("reports kept: %s", got)
	}
	c.as("admin", "DELETE", p+"/reports/"+list()[0].Reports[7].ID, "", 204)
	c.as("admin", "DELETE", p+"/reports/"+strings.Repeat("x", 3000), "", 204)
	if got := kept(); got != "p:19 other:1 " {
		t.Fatalf("after dismissing one: %s", got)
	}
	c.as("admin", "DELETE", "/"+strings.Repeat("x", 3000)+"/reports/x", "", 404)
	// Two at once: both are kept, but not past the limit.
	c.db.beforeWrite = func() { c.as("", "POST", other+"/reports", `{"reason":"first"}`, 204) }
	c.as("", "POST", other+"/reports", `{"reason":"second"}`, 204)
	c.db.beforeWrite = func() { c.as("", "POST", p+"/reports", `{"reason":"first"}`, 204) }
	c.as("", "POST", p+"/reports", `{"reason":"second"}`, 204)
	if got := kept(); got != "p:20 other:3 " {
		t.Fatalf("after two at once: %s", got)
	}

	c.as("admin", "PUT", p+"/hidden", `{"hidden":true}`, 204)
	c.do("DELETE", p, "", 204)
	gone := `{"id":"y","creature":"gone"}` // deleted once the admin's list has begun
	c.db.rows["LABREPORTS|LABCREATURE#gone#00"] = map[string]types.AttributeValue{"pk": str("LABREPORTS"), "sk": str("LABCREATURE#gone#00"), "payload": str(gone)}
	if got := kept(); got != "other:3 " {
		t.Fatalf("after deleting: %s", got)
	}
	delete(c.db.rows, "LABREPORTS|LABCREATURE#gone#00")
	c.as("admin", "PUT", p+"/hidden", `{"hidden":true}`, 404)

	// Deleted while it's being reported, whichever is first.
	c.db.beforeWrite = func() { c.do("DELETE", other, "", 204) }
	c.as("", "POST", other+"/reports", `{"reason":"rude"}`, 404)
	last := "/" + c.do("POST", "", fromBook, 201).ID
	c.as("ann", "PUT", last+"/share", `{"author_name":"Ann"}`, 200)
	c.db.beforeWrite = func() { c.as("", "POST", last+"/reports", `{"reason":"rude"}`, 204) }
	c.do("DELETE", last, "", 204)
	if len(c.db.rows) != 0 {
		t.Fatalf("left after deleting: %v", c.db.rows)
	}
}

// A row in a list everyone reads stays small, whatever steps put on the block.
func TestListRowStaysSmall(t *testing.T) {
	long := strings.Repeat("x", 300)
	traits := strings.Repeat(`{"name":"`+long+`"},{"name":"Fire"},`, 60)
	c := lab.Creature{Finished: lab.Finished{JSON: json.RawMessage(`{"stat_block":{"creature_type":{"size":"` + long + `","traits":[` + traits + `{}]}}}`)}}
	if s := c.Summary(); s.Size != "" || len(s.Traits) != 20 || s.Traits[0] != "Fire" {
		t.Fatalf("%+v", s)
	}
}
