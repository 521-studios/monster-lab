package main

import (
	"bytes"
	"context"
	"errors"
	"strings"
	"testing"

	"github.com/521studios/monster-lab/internal/lab"
	"github.com/521studios/monster-lab/internal/store"
)

type fake struct {
	ids  []string
	fail string
}

func (f *fake) Person(context.Context, string) (all []store.PersonCreature, _ error) {
	for _, id := range f.ids {
		all = append(all, store.PersonCreature{Creature: lab.Creature{ID: id, Name: "Secret name"}, Reports: []store.Report{{}}})
	}
	return all, nil
}

func (f *fake) Delete(_ context.Context, _, id string) error {
	if id == f.fail {
		return errors.New("down")
	}
	f.ids = f.ids[1:]
	return nil
}

func TestRun(t *testing.T) {
	st := &fake{ids: []string{"a", "b"}, fail: "b"}
	step := func(del bool) (string, string, error) {
		var out, log bytes.Buffer
		err := run(t.Context(), &out, &log, st, "42", del)
		return out.String(), log.String(), err
	}
	if out, log, err := step(false); err != nil || len(st.ids) != 2 || !strings.Contains(out, "Secret name") || log != "found for sub 42: 2 creatures (0 shared, 0 hidden), 2 reports about them\n" {
		t.Fatalf("listing: %s %s %v, %v left", out, log, err, st.ids)
	}
	if out, log, err := step(true); err == nil || !strings.Contains(err.Error(), "deleted 1 of 2") || out+log != "" {
		t.Fatalf("a failure: %s %s %v", out, log, err)
	}
	st.fail = ""
	if out, log, err := step(true); err != nil || len(st.ids) != 0 || out != "" || log != "deleted for sub 42: 1 creatures (0 shared, 0 hidden), 1 reports about them\n" {
		t.Fatalf("again: %s %s %v", out, log, err)
	}
}

func TestParseArgs(t *testing.T) {
	if _, _, del, err := parseArgs([]string{"-table", "monster-lab-staging", "-sub", "42"}); err != nil || del {
		t.Fatalf("deletes %v, %v", del, err)
	}
	for _, args := range []string{"", "-sub 42", "-table monster-lab-staging", "-table lets-roll-staging -sub 42", "-table monster-lab-staging -sub 42 delete"} {
		if _, _, _, err := parseArgs(strings.Fields(args)); err == nil {
			t.Errorf("%q was accepted", args)
		}
	}
}
