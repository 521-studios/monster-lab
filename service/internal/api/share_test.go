package api

import (
	"encoding/json"
	"fmt"
	"strings"
	"testing"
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
	for _, name := range []string{"", "  ", strings.Repeat("a", 101), "ann@example.com", "Ann <ann@example.com>"} {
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
	c.do("DELETE", p, "", 204)
	if community() != "" || len(c.db.rows) != 0 {
		t.Fatalf("left after deleting: %v", c.db.rows)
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
	id := c.do("POST", "", fromBook, 201).ID
	for _, target := range []string{"/license", "/license/name", "license", "/sources/0"} {
		c.do("POST", "/"+id+"/steps", numStep("set", target, `"value":"Mine"`), 400)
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
	c.as("ann", "PUT", p+"/share", `{"author_name":"Ann"}`, 200)
	for _, reason := range []string{"", " ", strings.Repeat("é", 501)} {
		c.as("", "POST", p+"/reports", fmt.Sprintf(`{"reason":%q}`, reason), 400)
	}
	c.as("", "POST", p+"/reports", `{"reason":" rude "}`, 204)
	c.as("bob", "POST", p+"/reports", fmt.Sprintf(`{"reason":%q}`, strings.Repeat("é", 500)), 204)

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
	c.as("admin", "GET", p+"/shared", "", 200) // to look at again
	c.do("PATCH", p, `{"name":"Still mine"}`, 200)
	// Its owner can't undo it, by any order of sharing and stopping.
	if got := c.as("ann", "PUT", p+"/share", `{"author_name":"Ann"}`, 409); !strings.Contains(string(got), `"hidden"`) {
		t.Fatalf("%s", got)
	}
	c.as("ann", "DELETE", p+"/share", "", 200)
	c.as("ann", "PUT", p+"/share", `{"author_name":"Ann"}`, 409)
	c.as("admin", "GET", p+"/shared", "", 404) // withdrawn: not an admin's to read

	// Dismissing takes only the report; a hidden creature stays on the list.
	for _, r := range list()[0].Reports {
		c.as("admin", "DELETE", p+"/reports/"+r.ID, "", 204)
	}
	if got := list(); len(got) != 1 || !got[0].Hidden || got[0].Reports == nil || len(got[0].Reports) != 0 || got[0].Name != "Still mine" {
		t.Fatalf("after dismissing: %+v", got)
	}
	c.as("admin", "PUT", p+"/hidden", `{"hidden":false}`, 204)
	if got := list(); len(got) != 0 {
		t.Fatalf("after unhiding: %+v", got)
	}
	c.as("", "GET", p+"/ref", "", 401) // still withdrawn
	c.as("ann", "PUT", p+"/share", `{"author_name":"Ann"}`, 200)
	c.as("", "GET", p+"/ref", "", 200)

	// Reports stop piling up, and go with the creature.
	for range 25 {
		c.as("", "POST", p+"/reports", `{"reason":"spam"}`, 204)
	}
	if got := list(); len(got[0].Reports) != 20 {
		t.Fatalf("%d reports kept", len(got[0].Reports))
	}
	c.do("DELETE", p, "", 204)
	if len(c.db.rows) != 0 {
		t.Fatalf("left after deleting: %v", c.db.rows)
	}
	c.as("admin", "PUT", p+"/hidden", `{"hidden":true}`, 404)
}
