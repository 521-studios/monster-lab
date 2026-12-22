// Applies every creature template to the sketch creatures with the data API's own engine.
// It imports an internal package, so copy pfsrd2-data-api/service somewhere, put this in cmd/bake/ and run it there:
//
//	go run ./cmd/bake OUT_DIR creature.json... -- template.json...
//
// Then: python3 sketch_templates.py OUT_DIR
package main

import (
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"strings"

	"github.com/521studios/pfsrd2-data-api/internal/template"
)

func load(p string, v any) {
	b, err := os.ReadFile(p)
	if err == nil {
		err = json.Unmarshal(b, v)
	}
	if err != nil {
		panic(err)
	}
}
func main() {
	var cs, ts []string
	t := false
	for _, a := range os.Args[2:] {
		if a == "--" {
			t = true
		} else if t {
			ts = append(ts, a)
		} else {
			cs = append(cs, a)
		}
	}
	base := func(p string) string { return strings.TrimSuffix(filepath.Base(p), ".json") }
	for _, tp := range ts {
		for _, cp := range cs {
			var c map[string]any
			var tm template.TemplateJSON
			load(cp, &c)
			load(tp, &tm)
			r, err := template.Apply(c, tm)
			if err != nil {
				fmt.Println("ERR", base(tp), base(cp), err)
				continue
			}
			b, _ := json.Marshal(map[string]any{"creature": r.Creature, "selections": r.PatchDoc.Selections})
			if err := os.WriteFile(filepath.Join(os.Args[1], filepath.Base(filepath.Dir(tp))+"__"+base(tp)+"__"+base(cp)+".json"), b, 0o644); err != nil {
				panic(err)
			}
		}
	}
}
