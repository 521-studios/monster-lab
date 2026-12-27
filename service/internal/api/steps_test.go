package api

import (
	"encoding/json"
	"fmt"
	"os"
	"strings"
	"testing"
)

// The cases in testdata/steps.json, which web/src/store.test.js runs on the store that hosts
// of the editor get: both have to keep steps the same way. A step is written as its value,
// with - when it's off, and a group in brackets. "again" puts back steps by where they were first seen.
func TestStepCases(t *testing.T) {
	raw, err := os.ReadFile("testdata/steps.json")
	if err != nil {
		t.Fatal(err)
	}
	type op struct {
		Op    string
		Steps []string
		At    json.RawMessage
		Index *int
		Repl  *int `json:"replaces"`
		On    *bool
		To    string
		Name  string
		Is    string `json:"name_is"`
		Want  any
	}
	type step struct {
		Kind   string          `json:"kind"`
		ID     string          `json:"id,omitempty"`
		On     bool            `json:"on"`
		V      int             `json:"v"`
		Group  string          `json:"group,omitempty"`
		Params json.RawMessage `json:"params"`
	}
	for _, tc := range parse[[]struct {
		About string
		Do    []op
	}](t, raw) {
		t.Run(tc.About, func(t *testing.T) {
			c := newClient(t)
			var now struct {
				ID, Name string
				Steps    []step
			}
			now.ID = c.do("POST", "", `{}`, 201).ID
			at := "/" + now.ID
			var seen []step // every step, as first saved
			params := func(value string) json.RawMessage {
				return json.RawMessage(fmt.Sprintf(`{"target":"/name","value":%q}`, value))
			}
			for i, o := range tc.Do {
				var id string
				var many []int
				if json.Unmarshal(o.At, &many) != nil {
					var n int
					if id = "01ARZ3NDEKTSV4RRFFQ69G5FAV"; json.Unmarshal(o.At, &n) == nil && o.At != nil {
						id = now.Steps[n].ID
					}
				}
				body := map[string]any{}
				if o.Index != nil {
					body["index"] = *o.Index
				}
				steps := []step{}
				for _, s := range o.Steps {
					steps = append(steps, step{Kind: "set", On: !strings.HasSuffix(s, "-"), V: 1, Params: params(strings.TrimSuffix(s, "-"))})
				}
				for _, n := range many {
					steps = append(steps, seen[n])
				}
				method, path, ok := "POST", at+"/steps", 201
				switch {
				case o.Op == "edit":
					method, path, ok = "PATCH", at+"/steps/"+id, 200
					if o.On != nil {
						body["on"] = *o.On
					}
					if o.To != "" {
						body["params"] = params(o.To)
					}
				case o.Op == "remove":
					method, path, ok = "DELETE", at+"/steps/"+id, 200
				case o.Op == "rename":
					method, path, ok = "PATCH", at, 200
					body["name"] = o.Name
				case o.Op == "group" || len(steps) > 1 || o.Repl != nil:
					path = at + "/groups"
					if o.Repl != nil {
						body["replaces"] = "01ARZ3NDEKTSV4RRFFQ69G5FAV"
						if *o.Repl < 0 {
							body["replaces"] = ""
						} else if *o.Repl < len(now.Steps) {
							body["replaces"] = now.Steps[*o.Repl].ID
						}
					}
					body["steps"] = steps
				default:
					b, _ := json.Marshal(steps[0])
					_ = json.Unmarshal(b, &body)
				}
				send := ""
				if method != "DELETE" {
					b, _ := json.Marshal(body)
					send = string(b)
				}
				if code, refused := o.Want.(float64); refused {
					c.as("ann", method, path, send, int(code))
					continue
				}
				now = parse[struct {
					ID, Name string
					Steps    []step
				}](t, c.as("ann", method, path, send, ok))
				var got strings.Builder
				for j, s := range now.Steps {
					prev, next := "", ""
					if j > 0 {
						prev = now.Steps[j-1].Group
					}
					if j+1 < len(now.Steps) {
						next = now.Steps[j+1].Group
					}
					if j > 0 {
						got.WriteString(" ")
					}
					if s.Group != "" && s.Group != prev {
						got.WriteString("(")
					}
					var p struct{ Value string }
					_ = json.Unmarshal(s.Params, &p)
					got.WriteString(p.Value)
					if !s.On {
						got.WriteString("-")
					}
					if s.Group != "" && s.Group != next {
						got.WriteString(")")
					}
					known := false
					for _, x := range seen {
						known = known || x.ID == s.ID
					}
					if !known {
						seen = append(seen, s)
					}
				}
				if got.String() != o.Want || (o.Is != "" && now.Name != o.Is) {
					t.Fatalf("%d %s: %q, named %q; want %q", i, o.Op, got.String(), now.Name, o.Want)
				}
			}
		})
	}
}
