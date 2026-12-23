package replay

import (
	"context"
	"fmt"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/521studios/monster-lab/internal/lab"
)

// A block whose read level can't be worked out is kept, and tried again.
func TestReadLevelFails(t *testing.T) {
	for doc, fails := range map[string]bool{
		`{"stat_block":{"offense":{"offensive_actions":5}}}`: true,
		`{"stat_block":{"defense":{"ac":{"value":16}}}}`:     false,
	} {
		srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) { _, _ = fmt.Fprint(w, doc) }))
		c := &lab.Creature{Base: &lab.Base{GameID: "g", Version: "1.4"}}
		f, done := New(NewRules(srv.URL)).Run(context.Background(), c)
		srv.Close()
		if !done || string(f.JSON) != doc || f.Key != Key(c) || f.Retry != fails || (f.Reads == nil) != fails {
			t.Errorf("%s: done %v, %+v", doc, done, f)
		}
	}
}
