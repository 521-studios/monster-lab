// Package engine runs the parts of 521-engine the API needs. It is JavaScript, so
// the web app and the API do the same maths; goja runs it here. engine.js is a
// copy, as is web/src/engine.js: scripts/bundle-engine.sh updates both.
package engine

import (
	"bytes"
	"context"
	"crypto/sha256"
	_ "embed"
	"encoding/json"
	"errors"
	"fmt"
	"math"

	"github.com/dop251/goja"
)

//go:embed engine.js
var source string

// Sum changes whenever engine.js does.
var Sum = fmt.Sprintf("%x", sha256.Sum256([]byte(source)))

var program = goja.MustCompile("engine.js", source, true)

// readLevel gives null if the creature has none of the numbers the formula reads.
var readLevel = goja.MustCompile("read_level.js", `(doc) => {
  doc = JSON.parse(doc) ?? {};
  const some = Object.values(engine.levelInputs(doc)).some((v) => v !== undefined);
  return some ? engine.calculatedLevel(doc).level : null;
}`, true)

var tagItems = goja.MustCompile("tag_items.js", `(doc, origin) => JSON.stringify(engine.tag(JSON.parse(doc), origin))`, true)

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

var option = goja.MustCompile("option.js", `(entry, params) => JSON.stringify(engine.option(JSON.parse(entry), JSON.parse(params)))`, true)

// Option is what the rules API needs to apply an option that a published creature prints, or
// the Reason it can't be.
type Option struct {
	Template   json.RawMessage `json:"template"`
	Selections json.RawMessage `json:"selections"`
	Reason     string          `json:"reason"`
}

// OptionOf reads the option that an option step's params name from its published creature.
func OptionOf(ctx context.Context, entry, params json.RawMessage) (o Option, err error) {
	out, err := text(run(ctx, option, string(entry), string(params)))
	if err != nil {
		return o, err
	}
	return o, json.Unmarshal(out, &o)
}

// Applied is what became of a step. Creature and Patches are set if Status is
// applied, Reason if not.
type Applied struct {
	Status   string          `json:"status"` // applied, waiting or failed
	Reason   string          `json:"reason"`
	Creature json.RawMessage `json:"creature"`
	Patches  json.RawMessage `json:"patches"` // shaped like the rules API's
}

var applyStep = goja.MustCompile("apply.js", `(doc, step) => JSON.stringify(engine.apply(JSON.parse(doc), JSON.parse(step)))`, true)

// ApplyStep applies one step to a creature whose items are tagged. A roadmap step
// takes null.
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

// maxCallStack is the rules API's limit too. goja has none of its own.
const maxCallStack = 10_000

// run calls the function fn evaluates to, in a new VM: they can't be shared, and
// one takes 0.2 ms to make. It stops when ctx does.
func run(ctx context.Context, fn *goja.Program, args ...any) (goja.Value, error) {
	if err := ctx.Err(); err != nil { // a short run could finish before the interrupt lands
		return nil, fmt.Errorf("engine: %w", err)
	}
	vm := goja.New()
	vm.SetMaxCallStackSize(maxCallStack)
	defer context.AfterFunc(ctx, func() { vm.Interrupt(ctx.Err()) })()
	if _, err := vm.RunProgram(program); err != nil {
		return nil, fmt.Errorf("engine: %w", err)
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
	var thrown *goja.Exception
	switch {
	case errors.As(err, &thrown): // errors are logged, and what was thrown can quote the creature (521-architect monster-lab.md §5.1)
		var at bytes.Buffer
		for _, f := range thrown.Stack() {
			at.WriteString(" < ")
			f.Write(&at)
		}
		return nil, fmt.Errorf("engine: threw%s", at.String())
	case err != nil:
		return nil, fmt.Errorf("engine: %w", err)
	}
	return v, nil
}
