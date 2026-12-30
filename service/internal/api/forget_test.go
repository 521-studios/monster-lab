package api

import (
	"encoding/json"
	"fmt"
	"maps"
	"strings"
	"testing"

	"github.com/521studios/monster-lab/internal/store"
	"github.com/aws/aws-sdk-go-v2/service/dynamodb/types"
)

// What cmd/forget finds and deletes of one person: all of theirs, and nothing of anyone else's.
func TestForgetPerson(t *testing.T) {
	c := newClient(t)
	st, ctx := store.New(c.db, "lab"), t.Context()
	made := func(sub, credit string) string {
		p := "/" + parse[creatureJSON](t, c.as(sub, "POST", "", fromBook, 201)).ID
		if credit != "" {
			c.as(sub, "PUT", p+"/share", fmt.Sprintf(`{"author_name":%q}`, credit), 200)
			c.as("", "POST", p+"/reports", `{"reason":"rude to `+credit+`"}`, 204)
		}
		return p
	}
	made("bob-sub", "Bobcredit")
	bobs := maps.Clone(c.db.rows)
	made("ann-sub", "")
	made("ann-sub", "Anncredit")
	c.as("admin", "PUT", made("ann-sub", "Anncredit")+"/hidden", `{"hidden":true}`, 204)

	all, err := st.Person(ctx, "ann-sub")
	if err != nil {
		t.Fatal(err)
	}
	out, _ := json.Marshal(all)
	if len(all) != 3 || strings.Count(string(out), "rude to Anncredit") != 2 || strings.Contains(string(out), "bob-sub") || strings.Contains(string(out), "Bobcredit") {
		t.Fatalf("ann's data: %s", out)
	}
	for _, p := range all {
		if len(p.Block) == 0 || p.Owner != "ann-sub" {
			t.Fatalf("incomplete: %+v", p)
		}
		if err := st.Delete(ctx, "ann-sub", p.ID); err != nil {
			t.Fatal(err)
		}
	}
	if !maps.EqualFunc(c.db.rows, bobs, func(a, b map[string]types.AttributeValue) bool { return fmt.Sprint(a) == fmt.Sprint(b) }) {
		t.Fatalf("%d rows left, want bob's %d unchanged", len(c.db.rows), len(bobs))
	}
	if all, err := st.Person(ctx, "ann-sub"); err != nil || len(all) != 0 {
		t.Fatalf("a second run finds %d, %v", len(all), err)
	}
	if _, err := st.Person(ctx, ""); err == nil {
		t.Fatal("no sub was accepted")
	}
}
