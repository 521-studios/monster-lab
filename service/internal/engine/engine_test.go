package engine

import (
	"context"
	"errors"
	"strings"
	"testing"
	"time"

	"github.com/dop251/goja"
)

func TestReadLevel(t *testing.T) {
	for doc, want := range map[string]int{
		`{"stat_block":{"defense":{"ac":{"value":16}}}}`:                                                 1,
		`{"stat_block":{"defense":{"ac":{"value":45},"hitpoints":[{"hp":400}]}}}`:                        20,
		`{"stat_block":{"offense":{"offensive_actions":[{"attack":{"damage":[{"formula":"2d8+9"}]}}]}}}`: 6,
	} {
		n, err := ReadLevel(context.Background(), []byte(doc))
		if err != nil || n == nil || *n != want {
			t.Errorf("%s: got %v, %v, want %d", doc, n, err, want)
		}
	}
	for _, doc := range []string{`{"stat_block":{}}`, `null`} { // null is how having no block is stored
		if n, err := ReadLevel(context.Background(), []byte(doc)); n != nil || err != nil {
			t.Errorf("%s: got %v, %v", doc, n, err)
		}
	}
	if _, err := ReadLevel(context.Background(), []byte(`{`)); err == nil {
		t.Error("bad JSON: no error")
	}
}

var forever = goja.MustCompile("forever.js", `() => { for (;;); }`, true)

func TestStopsWithTheContext(t *testing.T) {
	ctx, cancel := context.WithTimeout(context.Background(), 20*time.Millisecond)
	defer cancel()
	start := time.Now()
	if _, err := run(ctx, forever); !errors.Is(err, context.DeadlineExceeded) || time.Since(start) > 5*time.Second {
		t.Fatalf("got %v after %v", err, time.Since(start))
	}
}

// What the engine throws can quote the creature, and errors are logged.
func TestThrownTextIsDropped(t *testing.T) {
	throws := goja.MustCompile("throws.js", `(s) => { throw new Error('no such ' + s) }`, true)
	_, err := run(t.Context(), throws, "XYZZY")
	if err == nil || strings.Contains(err.Error(), "XYZZY") || !strings.Contains(err.Error(), "throws.js:1") {
		t.Errorf("got %v", err)
	}
}
