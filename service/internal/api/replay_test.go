package api

import (
	"encoding/json"
	"fmt"
	"io"
	"mime/multipart"
	"net/http"
	"net/textproto"
	"strings"
	"testing"
	"time"

	"github.com/521studios/monster-lab/internal/lab"
)

// fakeRules is the rules API: applying a template adds a level and logs its id.
// The template "no" is refused, and so is the base "gone". "broken" makes it fail,
// and "hopeless" always does.
type fakeRules struct {
	down  bool
	slow  time.Duration
	fixed bool // "broken" works, "gone" is there
	ill   bool // everything is a 500 with an error, as when its database is away
	calls int
}

func (f *fakeRules) ServeHTTP(w http.ResponseWriter, r *http.Request) {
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
	if strings.HasPrefix(r.URL.Path, "/entries/") {
		if strings.Contains(r.URL.Path, "gone") && !f.fixed {
			writeJSON(w, 404, map[string]string{"error": "not found"})
			return
		}
		if strings.Contains(r.URL.Path, "odd") {
			_, _ = fmt.Fprint(w, `{"name":"Odd","stat_block":{"creature_type":{"level":2},"offense":{"offensive_actions":5}}}`)
			return
		}
		_, _ = fmt.Fprint(w, `{"name":"Goblin","log":"","stat_block":{"creature_type":{"level":2},"defense":{"ac":{"value":17}}}}`)
		return
	}
	var in struct {
		Creature struct {
			Name      string `json:"name"`
			Log       string `json:"log"`
			StatBlock struct {
				Type struct {
					Level int `json:"level"`
				} `json:"creature_type"`
				Defense json.RawMessage `json:"defense"`
			} `json:"stat_block"`
		} `json:"creature"`
		Template   string          `json:"template_game_id"`
		Version    string          `json:"template_version"`
		Selections json.RawMessage `json:"selections"`
	}
	body, _ := io.ReadAll(r.Body)
	if json.Unmarshal(body, &in) != nil || in.Version == "" || r.Header.Get("X-Amz-Content-Sha256") == "" || in.Template == "no" {
		writeJSON(w, 400, map[string]string{"error": "bad selection"})
		return
	}
	if in.Template == "hopeless" || in.Template == "broken" && !f.fixed {
		writeJSON(w, 500, map[string]string{"error": "internal server error"})
		return
	}
	in.Creature.Log += in.Template
	in.Creature.StatBlock.Type.Level++
	mw := multipart.NewWriter(w)
	w.Header().Set("Content-Type", "multipart/mixed; boundary="+mw.Boundary())
	for name, v := range map[string]any{"creature": in.Creature, "patches": map[string]string{"by": in.Template}} {
		p, _ := mw.CreatePart(textproto.MIMEHeader{"Content-Disposition": {`inline; name="` + name + `"`}})
		_ = json.NewEncoder(p).Encode(v)
	}
	_ = mw.Close()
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

	// Kinds that need the engine don't stop the rest.
	c.do("POST", p+"/steps", bonus, 201).check(t, "done", "ab", 4, "applied failed applied failed")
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
