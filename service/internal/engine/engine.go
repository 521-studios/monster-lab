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
	vm := goja.New()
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
	if err != nil {
		return nil, fmt.Errorf("engine: %w", err)
	}
	return v, nil
}
