package api

import (
	"encoding/json"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/521studios/monster-lab/internal/lab"
	"github.com/aws/aws-sdk-go-v2/service/dynamodb/types"
)

func (c client) search(sub, query string, want int) (names string, first lab.Summary, total int) {
	c.t.Helper()
	req := httptest.NewRequest("GET", "/api/ml/search?"+query, nil)
	req.Header.Set("Test-Sub", sub)
	rec := httptest.NewRecorder()
	c.h.ServeHTTP(rec, req)
	if rec.Code != want {
		c.t.Fatalf("search %s = %d, want %d: %s", query, rec.Code, want, rec.Body)
	}
	var out struct {
		Creatures []lab.Summary
		Total     int
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &out); err != nil {
		c.t.Fatal(err)
	}
	var all []string
	for _, s := range out.Creatures {
		all = append(all, s.Name)
	}
	if len(all) > 0 {
		first = out.Creatures[0]
	}
	return strings.Join(all, ","), first, out.Total
}

func TestSearch(t *testing.T) {
	c := newClient(t)
	add := func(name string) string {
		return "/" + c.do("POST", "", `{"name":"`+name+`","base":{"game_id":"g1","version":"1.4"}}`, 201).ID
	}
	plain, chief := add("Goblin"), add("Goblin Chief")
	c.do("POST", "", `{"name":"Goblin from scratch"}`, 201)
	c.do("POST", "", `{"name":"Goblin gone","base":{"game_id":"gone","version":"1.4"}}`, 201)
	c.do("POST", chief+"/steps", numStep("set", "/stat_block/creature_type", `"value":{"level":5,"size":"Large","traits":[{"name":"Goblin"},7,{"name":"Humanoid"}]}`), 201)

	// Newest first, and only those with a block.
	names, first, total := c.search("ann", "", 200)
	if names != "Goblin Chief,Goblin" || total != 2 {
		t.Fatalf("all: %s (%d)", names, total)
	}
	if "/"+first.ID != chief || first.Level == nil || *first.Level != 5 || first.Size != "Large" || strings.Join(first.Traits, ",") != "Goblin,Humanoid" {
		t.Fatalf("summary: %+v", first)
	}
	for query, want := range map[string]string{
		"q=CHIEF+gob": "Goblin Chief", "q=orc": "", "scope=mine&q=": "Goblin Chief,Goblin",
		"level_min=3": "Goblin Chief", "level_max=3": "Goblin", "level_min=2&level_max=5": "Goblin Chief,Goblin",
		"limit=1": "Goblin Chief", "limit=1&offset=1": "Goblin", "offset=9": "",
	} {
		if names, _, _ := c.search("ann", query, 200); names != want {
			t.Errorf("%s: %q, want %q", query, names, want)
		}
	}
	if _, _, total := c.search("ann", "limit=1", 200); total != 2 {
		t.Errorf("total on a short page: %d", total)
	}
	made := "/" + c.do("POST", "", `{"name":"Goblin of my own"}`, 201).ID
	c.do("POST", made+"/steps", `{"kind":"roadmap","params":{"road_map":"brute","level":2}}`, 201)
	if names, first, _ := c.search("ann", "", 200); names != "Goblin of my own,Goblin Chief,Goblin" || *first.Level != 2 || first.Base != nil {
		t.Errorf("built from scratch, with a road map: %s, %+v", names, first)
	}
	c.as("ann", "PUT", made+"/share", `{"author_name":"Ann"}`, 200)
	if names, _, _ := c.search("", "scope=community", 200); names != "Goblin of my own" {
		t.Errorf("shared: %q", names)
	}
	c.do("DELETE", made, "", 204)
	if names, _, _ := c.search("bob", "", 200); names != "" {
		t.Errorf("someone else sees %s", names)
	}
	for _, query := range []string{"scope=theirs", "level_min=x", "limit=0", "limit=101", "offset=-1"} {
		c.search("ann", query, 400)
	}

	// A row from before it held the level is filled in, and keeps its place.
	row := c.db.rows["LAB#ann|LABCREATURE#"+plain[1:]]
	var old map[string]any
	if err := json.Unmarshal([]byte(text(row["payload"])), &old); err != nil {
		t.Fatal(err)
	}
	for _, k := range []string{"level", "traits", "size"} {
		delete(old, k)
	}
	b, _ := json.Marshal(old)
	row["payload"] = &types.AttributeValueMemberS{Value: string(b)}
	delete(row, "block")
	c.db.conflicts = 5 // it can't be saved, and is found all the same
	if names, _, _ := c.search("ann", "level_max=3", 200); names != "Goblin" || c.db.conflicts != 0 || row["block"] != nil {
		t.Fatalf("an old row that can't be saved: %q", names)
	}
	if names, _, _ := c.search("ann", "level_max=3", 200); names != "Goblin" {
		t.Fatalf("an old row: %q", names)
	}
	if c.db.rows["LAB#ann|LABCREATURE#"+plain[1:]]["block"] == nil {
		t.Fatal("the old row wasn't filled in")
	}
	if names, _, _ := c.search("ann", "", 200); names != "Goblin Chief,Goblin" {
		t.Fatalf("filling it in moved it: %s", names)
	}
}
