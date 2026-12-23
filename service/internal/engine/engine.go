// Package engine runs the parts of 521-engine the API needs. It is JavaScript, so
// the web app and the API do the same maths; goja runs it here. engine.js is a
// copy: scripts/bundle-engine.sh updates it.
package engine

import (
	"context"
	_ "embed"
	"encoding/json"
	"fmt"
	"math"

	"github.com/dop251/goja"
)

//go:embed engine.js
var source string

var program = goja.MustCompile("engine.js", source, true)

// readLevel gives null if the creature has none of the numbers the formula reads.
var readLevel = goja.MustCompile("read_level.js", `(doc) => {
  doc = JSON.parse(doc) ?? {};
  const some = Object.values(engine.levelInputs(doc)).some((v) => v !== undefined);
  return some ? engine.calculatedLevel(doc).level : null;
}`, true)

// tag is engine.tagItems for a creature that may hold copies: a template can add a
// Strike by copying one, lab_id and all. The later of two gets an id of its own.
var tag = goja.MustCompile("tag.js", `const tag = (doc, origin) => {
  const walk = (v) => {
    if (v === null || typeof v !== 'object') return;
    if (Array.isArray(v)) {
      const seen = new Set();
      for (const item of v) {
        if (seen.has(item?.lab_id)) delete item.lab_id;
        else if (item?.lab_id !== undefined) seen.add(item.lab_id);
      }
    }
    Object.values(v).forEach(walk);
  };
  walk(doc);
  return engine.tagItems(doc, origin);
};`, true)

var tagItems = goja.MustCompile("tag_items.js", `(doc, origin) => JSON.stringify(tag(JSON.parse(doc), origin))`, true)

// TagItems gives every list item without a lab_id of its own one that starts with
// origin.
func TagItems(ctx context.Context, creature json.RawMessage, origin string) (json.RawMessage, error) {
	return text(run(ctx, tagItems, string(creature), origin))
}

var untagItems = goja.MustCompile("untag.js", `(doc) => JSON.stringify(engine.untagItems(JSON.parse(doc)))`, true)

// UntagItems takes the lab_ids out again.
func UntagItems(ctx context.Context, creature json.RawMessage) (json.RawMessage, error) {
	return text(run(ctx, untagItems, string(creature)))
}

// Applied is what became of a step. Creature and Patches are set if Status is
// applied, Reason if not.
type Applied struct {
	Status   string          `json:"status"` // applied, waiting or failed
	Reason   string          `json:"reason"`
	Creature json.RawMessage `json:"creature"`
	Patches  json.RawMessage `json:"patches"` // shaped like the rules API's
}

// Items the step adds are tagged with its id.
var applyStep = goja.MustCompile("apply.js", `(doc, step) => {
  doc = JSON.parse(doc);
  step = JSON.parse(step);
  const { doc: after, status, reason } = engine.applyStep(doc, step);
  if (status !== 'applied') return JSON.stringify({ status, reason });
  const creature = tag(after, step.id);
  return JSON.stringify({ status, creature, patches: { applied_patches: [{ change_category: step.kind, operations: engine.diff(doc, creature) }] } });
}`, true)

// ApplyStep applies one bonus or set step to a creature whose items are tagged.
func ApplyStep(ctx context.Context, creature, step json.RawMessage) (a Applied, err error) {
	out, err := text(run(ctx, applyStep, string(creature), string(step)))
	if err != nil {
		return a, err
	}
	return a, json.Unmarshal(out, &a)
}

// text is the JSON text a function returned.
func text(v goja.Value, err error) (json.RawMessage, error) {
	if err != nil {
		return nil, err
	}
	return json.RawMessage(v.String()), nil
}

// ReadLevel is the level creature's numbers read as, or nil if it has none to read.
func ReadLevel(ctx context.Context, creature json.RawMessage) (*int, error) {
	v, err := run(ctx, readLevel, string(creature))
	if err != nil || goja.IsNull(v) {
		return nil, err
	}
	f := v.ToFloat() // not an integer to goja when it's -0
	if math.IsNaN(f) || math.IsInf(f, 0) {
		return nil, fmt.Errorf("engine: read level is %v", f)
	}
	n := int(f)
	return &n, nil
}

// run calls the function fn evaluates to, in a new VM: they can't be shared, and
// one takes 0.2 ms to make. It stops when ctx does.
func run(ctx context.Context, fn *goja.Program, args ...any) (goja.Value, error) {
	if err := ctx.Err(); err != nil { // a short run could finish before the interrupt lands
		return nil, fmt.Errorf("engine: %w", err)
	}
	vm := goja.New()
	defer context.AfterFunc(ctx, func() { vm.Interrupt(ctx.Err()) })()
	for _, p := range []*goja.Program{program, tag} {
		if _, err := vm.RunProgram(p); err != nil {
			return nil, fmt.Errorf("engine: %w", err)
		}
	}
	f, err := vm.RunProgram(fn)
	if err != nil {
		return nil, fmt.Errorf("engine: %w", err)
	}
	call, ok := goja.AssertFunction(f)
	if !ok {
		return nil, fmt.Errorf("engine: not a function: %v", f)
	}
	in := make([]goja.Value, len(args))
	for i, a := range args {
		in[i] = vm.ToValue(a)
	}
	v, err := call(goja.Undefined(), in...)
	if err != nil {
		return nil, fmt.Errorf("engine: %w", err)
	}
	return v, nil
}
