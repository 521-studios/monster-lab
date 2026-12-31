package api

import (
	"strings"
	"testing"
)

func TestSwitchEdition(t *testing.T) {
	const white, rime = `{"game_id":"white","version":"1.4"}`, `{"game_id":"rime","version":"1.5"}`
	c := newClient(t)
	made := c.do("POST", "", `{"name":"Altered White Dragon","base":`+white+`}`, 201)
	p := "/" + made.ID
	step := "/" + c.do("POST", p+"/steps", `{"kind":"template","params":{"game_id":"old","version":"1.4","name":"Elite"}}`, 201).Steps[0].ID
	params := func(id string) string {
		return `"params":{"` + id[1:] + `":{"game_id":"new","version":"1.5","name":"Elite"}}`
	}
	is := func(when, name, base string) {
		t.Helper()
		got := c.do("GET", p, "", 200)
		if got.Name != name || got.Base == nil || got.Base.GameID != base || len(got.Steps) != 1 {
			t.Fatalf("%s: %q on %+v with %d steps", when, got.Name, got.Base, len(got.Steps))
		}
	}

	for _, bad := range []string{
		`{}`,
		`{` + params(step) + `}`,
		`{"name":"X","base":{"game_id":"g1","version":"1.4"}}`,      // another creature
		`{"name":"X","base":{"game_id":"unnamed","version":"1.4"}}`, // no links, no ids
		`{"name":"X","base":{"game_id":"gone","version":"1.4"}}`,
		`{"name":"X","base":{"game_id":"rime"}}`,
		`{"name":"X","base":` + rime + `,` + params("/nope") + `}`,
		`{"name":"X","base":` + rime + `,"params":{"` + step[1:] + `":null}}`,
		`{"name":"X","base":` + rime + `,"params":{"` + step[1:] + `":{"name":"Elite"}}}`,
		`{"name":" ","base":` + rime + `}`,
	} {
		c.do("PATCH", p, bad, 400)
		is("after "+bad, "Altered White Dragon", "white")
	}
	other := newClient(t) // with nothing kept from before
	other.rules.down = true
	away := "/" + other.do("POST", "", `{"name":"W","base":`+white+`}`, 201).ID
	other.do("PATCH", away, `{"base":`+rime+`}`, 503)
	if got := other.do("GET", away, "", 200); got.Base.GameID != "white" {
		t.Fatalf("switched without the check: %+v", got.Base)
	}

	both := `{"name":"Altered Rime Dragon","base":` + rime + `,` + params(step) + `}`
	got := c.do("PATCH", p, both, 200)
	is("switched", "Altered Rime Dragon", "rime")
	if got.Level == nil || *got.Level != 8 || !strings.Contains(string(got.Steps[0].Params), `"new"`) {
		t.Fatalf("level %v, step %s", got.Level, got.Steps[0].Params)
	}
	c.do("PATCH", p, both, 200)                                               // sent again
	c.do("PATCH", p, `{"name":"Altered White Dragon","base":`+white+`}`, 200) // the link goes the other way
	is("switched back", "Altered White Dragon", "white")

	was := fakeEntries["unnamed"]
	t.Cleanup(func() { fakeEntries["unnamed"] = was })
	// A link that's corrected as data is published counts from then on.
	fakeEntries["unnamed"] = strings.Replace(fakeEntries["unnamed"], `"aonid":null`, `"aonid":1`, 1)
	c.do("PATCH", p, `{"base":`+rime+`}`, 200)
	c.do("PATCH", p, `{"base":{"game_id":"unnamed","version":"1.4"}}`, 400) // as it was read before
	c.rules.build = "second"
	fakeEntries["unnamed"] = strings.Replace(fakeEntries["unnamed"], `"alternate_link":null`, `"alternate_link":{"game-obj":"NPCs","aonid":2}`, 1)
	c.do("PATCH", p, `{"base":{"game_id":"unnamed","version":"1.4"}}`, 200)

	scratch := "/" + c.do("POST", "", `{"name":"Blob"}`, 201).ID
	c.do("PATCH", scratch, `{"base":`+rime+`}`, 400)
}
