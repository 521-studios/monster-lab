package api

import (
	"context"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/521studios/monster-lab/internal/replay"
	"github.com/521studios/monster-lab/internal/store"
	"github.com/aws/aws-sdk-go-v2/service/dynamodb/types"
)

// signedIn is the whole service with its real sign-in check. send's token is ann's, with the apps and features in list, or
// there is none if list is nil.
func signedIn(t *testing.T) (send func(list []string, method, path, body string, want int) string) {
	t.Helper()
	token := signIn(t)
	v, err := Verifier(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	rules := httptest.NewServer(&fakeRules{})
	t.Cleanup(rules.Close)
	h := NewRouter(v, store.New(&fakeDynamo{rows: map[string]map[string]types.AttributeValue{}}, "lab"), replay.New(replay.NewRules(rules.URL)))
	return func(list []string, method, path, body string, want int) string {
		t.Helper()
		req := httptest.NewRequest(method, "/api/ml"+path, strings.NewReader(body))
		if list != nil {
			req.Header.Set("X-Access-Token", token("lab-web", list...))
		}
		rec := httptest.NewRecorder()
		h.ServeHTTP(rec, req)
		if rec.Code != want {
			t.Fatalf("%s %s %s with %v = %d, want %d: %s", method, path, body, list, rec.Code, want, rec.Body)
		}
		return rec.Body.String()
	}
}

// refuses checks that body is a closed app's refusal, with the feature's name.
func refuses(t *testing.T, what, body, feature string) {
	t.Helper()
	for _, part := range []string{`"error":"not_open"`, `"app":"monster-lab"`, `"feature":"` + feature + `"`} {
		if !strings.Contains(body, part) {
			t.Errorf("%s: no %s in %s", what, part, body)
		}
	}
}

// What ann can use.
var (
	all         = []string{"monster-lab", "monster-lab/community", "monster-lab/scratch"}
	noScratch   = []string{"monster-lab", "monster-lab/community"}
	noCommunity = []string{"monster-lab", "monster-lab/scratch"}
)

// With building from scratch closed nobody makes a new one. One that's there, or that's copied, is theirs as before.
func TestScratchClosed(t *testing.T) {
	send := signedIn(t)
	const step = `{"id":"01MB6MF1HAMT0AKRMWB916MEC0","v":1,"on":true,"kind":"roadmap","params":{"road_map":"brute","level":1}}`
	for what, body := range map[string]string{
		"an empty one":    `{}`,
		"with no base":    `{"name":"Boss","base":null}`,
		"with a road map": `{"name":"Boss","steps":[` + step + `]}`,
	} {
		refuses(t, what, send(noScratch, "POST", "/creatures", body, 403), "scratch")
		send(all, "POST", "/creatures", body, 201)
		send(nil, "POST", "/creatures", body, 401)
	}
	if list := send(all, "GET", "/creatures", "", 200); strings.Count(list, `"id"`) != 3 {
		t.Errorf("a refused one was kept: %s", list)
	}
	send(noScratch, "POST", "/creatures", fromBook, 201)
	id := parse[creatureJSON](t, []byte(send(all, "POST", "/creatures", `{}`, 201))).ID
	p := "/creatures/" + id
	send(noScratch, "GET", p, "", 200)
	send(noScratch, "PATCH", p, `{"name":"Renamed"}`, 200)
	road := parse[creatureJSON](t, []byte(send(all, "POST", "/creatures", `{"steps":[`+step+`]}`, 201)))
	send(noScratch, "PATCH", "/creatures/"+road.ID+"/steps/"+road.Steps[0].ID, `{"params":{"road_map":"sniper","level":3}}`, 200)
	send(noScratch, "POST", "/creatures/"+road.ID+"/steps", bonus, 201)
	send(noScratch, "DELETE", p, "", 204)
	copied := `{"name":"Boss","steps":[` + step + `],"copy_of":"01MB6MF1HAMT0AKRMWB916MECP"}` // from a browser, or someone's shared one
	if got := parse[creatureJSON](t, []byte(send(noScratch, "POST", "/creatures", copied, 201))); got.kinds() != "roadmap" {
		t.Errorf("the copy: %+v", got)
	}
	send(nil, "POST", "/replay", `{"name":"Boss","steps":[`+step+`]}`, 200) // signed out, it stays in the browser
}

// With the community closed nobody starts sharing. What's shared stays shared, and can be read, credited and taken down.
func TestCommunityClosed(t *testing.T) {
	send := signedIn(t)
	id := parse[creatureJSON](t, []byte(send(all, "POST", "/creatures", fromBook, 201))).ID
	p, ann := "/creatures/"+id, `{"author_name":"Ann"}`
	refuses(t, "sharing", send(noCommunity, "PUT", p+"/share", ann, 403), "community")
	send(nil, "GET", p+"/shared", "", 401)
	send(nil, "PUT", p+"/share", ann, 401)
	send(noCommunity, "PUT", "/creatures/nope/share", ann, 404)

	send(all, "PUT", p+"/share", ann, 200)
	send(noCommunity, "PUT", p+"/share", `{"author_name":"Annie"}`, 200)
	send(noCommunity, "PATCH", p, `{"name":"Renamed"}`, 200)
	for _, list := range [][]string{noCommunity, nil} {
		send(list, "GET", p+"/shared", "", 200)
		send(list, "GET", p+"/ref", "", 200)
		send(list, "POST", p+"/reports", `{"reason":"rude"}`, 204)
	}
	send(noCommunity, "DELETE", p+"/share", "", 200)
	refuses(t, "sharing again", send(noCommunity, "PUT", p+"/share", ann, 403), "community")
	send(nil, "GET", p+"/shared", "", 401)
}
