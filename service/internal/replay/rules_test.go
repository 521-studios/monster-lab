package replay

import (
	"bytes"
	"fmt"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/521studios/monster-lab/internal/lab"
)

func TestVersionFallbackIsLogged(t *testing.T) {
	old := slog.Default()
	t.Cleanup(func() { slog.SetDefault(old) })
	for _, served := range []string{"", "version=1.5"} {
		var log bytes.Buffer
		slog.SetDefault(slog.New(slog.NewTextHandler(&log, nil)))
		api := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
			if served != "" {
				w.Header().Set("X-Version-Fallback", served)
			}
			_, _ = w.Write([]byte(`{"stat_block":{}}`))
		}))
		rules := NewRules(api.URL)
		doc, err := rules.entry(t.Context(), lab.Base{GameID: "guard", Version: "1.0"})
		if err == nil {
			_, err = rules.entry(t.Context(), lab.Base{GameID: "ghoul", Version: "1.0"}) // not logged so soon after
		}
		api.Close()
		if err != nil || len(doc) == 0 {
			t.Fatalf("%s, %v", doc, err)
		}
		if got := log.String(); strings.Count(got, "another version") != min(len(served), 1) || !strings.Contains(got, served) {
			t.Errorf("served %q, logged %q", served, got)
		}
	}
}

// Anyone can send a creature and hundreds of steps that break on it.
func TestARunLogsWhatBrokeOnce(t *testing.T) {
	old := slog.Default()
	t.Cleanup(func() { slog.SetDefault(old) })
	var log bytes.Buffer
	slog.SetDefault(slog.New(slog.NewTextHandler(&log, nil)))
	api := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method == http.MethodPost {
			w.WriteHeader(http.StatusInternalServerError)
			_, _ = w.Write([]byte(`{"error":"internal"}`))
			return
		}
		_, _ = w.Write([]byte(`{"name":"Ghoul"}`))
	}))
	defer api.Close()

	c := &lab.Creature{Custom: []byte(`{"name":"Secret Boss","stat_block":{"creature_type":{"level":3},"defense":{"ac":{"value":5},"hitpoints":7},"offense":{"offensive_actions":[{"attack":4,"spells":1}]}}}`)}
	for i := range 3 {
		c.Steps = append(c.Steps,
			lab.Step{ID: fmt.Sprintf("A%d", i), Kind: "bonus", V: 1, On: true, Params: []byte(`{"target":"/stat_block/defense/ac/value","amount":1,"on":"value"}`)},
			lab.Step{ID: fmt.Sprintf("T%d", i), Kind: "template", On: true, Params: []byte(`{"type":"monster_templates","entry_id":"t","game_id":"t","version":"1.0"}`)})
	}
	f, done := New(NewRules(api.URL)).Run(t.Context(), c)
	if !done || len(f.Results) != 6 {
		t.Fatalf("%v, %+v", done, f)
	}
	for _, r := range f.Results {
		if r.Status != lab.Failed || (r.Reason != broke && !strings.Contains(r.Reason, "had a problem")) {
			t.Errorf("%+v", r)
		}
	}
	if got := log.String(); strings.Count(got, "level=ERROR") != 1 || !strings.Contains(got, "steps=6") || strings.Contains(got, "Secret") {
		t.Errorf("logged %s", got)
	}
}
