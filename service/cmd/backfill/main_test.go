package main

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/521studios/monster-lab/internal/lab"
	"github.com/521studios/monster-lab/internal/store"
	"github.com/aws/aws-sdk-go-v2/service/dynamodb"
	"github.com/aws/aws-sdk-go-v2/service/dynamodb/types"
)

var answers = map[string]answer{
	"ogre": {EntryID: "E-ogre"}, "elite": {EntryID: "E-elite"}, "plate": {EntryID: "E-plate"}, "slow": {EntryID: "E-slow"},
	"minion": {Candidates: []candidate{{"E-spell", "spells", "Minion"}, {"E-monster", "monsters", "Minion"}}},
	"sword":  {Candidates: []candidate{{"E-gear", "equipment", "Sword"}, {"E-weapon", "weapons", "Sword"}}},
	"twins":  {Candidates: []candidate{{"E-1", "monsters", "Twin"}, {"E-2", "npcs", "Twin"}}},
	"old":    {Gone: true},
}

func creature(t *testing.T, base string, steps ...string) lab.Creature {
	t.Helper()
	c := lab.Creature{ID: "C", Owner: "ann", Name: "Boss"}
	if base != "" {
		c.Base = &lab.Base{GameID: base, Version: "1.5"}
	}
	for _, s := range steps {
		kind, params, _ := strings.Cut(s, " ")
		c.Steps = append(c.Steps, lab.Step{Kind: kind, Params: json.RawMessage(params)})
	}
	return c
}

func TestFill(t *testing.T) {
	for name, tc := range map[string]struct {
		base, step, wantBase, want string
		had, filled                int
		left                       string
	}{
		"a base takes the creature, not the spell": {"minion", `set {"target":"x","value":1}`, "E-monster", `{"target":"x","value":1}`, 0, 1, ""},
		"a base that fits two is left":             {"twins", `remove {"target":"x"}`, "", `{"target":"x"}`, 0, 0, "base:ambiguous"},
		"gone":                                     {"old", `remove {"target":"x"}`, "", `{"target":"x"}`, 0, 0, "base:the entry is gone"},
		"a template and its spell swaps": {"", `template {"game_id":"elite","name":"Elite","selections":[[{"from":"haste","replacement_game_id":"slow"},{"replacement_game_id":"minion"}]]}`, "",
			`{"entry_id":"E-elite","game_id":"elite","name":"Elite","selections":[[{"from":"haste","replacement_entry_id":"E-slow","replacement_game_id":"slow"},{"replacement_entry_id":"E-spell","replacement_game_id":"minion"}]]}`, 0, 3, ""},
		"a template that isn't one": {"", `template {"game_id":"minion"}`, "", `{"game_id":"minion"}`, 0, 0, "steps[0] template.game_id:ambiguous"},
		"equipping, with what it replaces and what's worn": {"", `equip {"game_id":"sword","replaced":{"game_id":"plate"},"worn":{"base-1":{"game_id":"plate"},"base-2":{"game_id":"nope"}}}`, "",
			`{"entry_id":"E-weapon","game_id":"sword","replaced":{"entry_id":"E-plate","game_id":"plate"},"worn":{"base-1":{"entry_id":"E-plate","game_id":"plate"},"base-2":{"game_id":"nope"}}}`, 0, 3, "steps[0] equip.worn.base-2.game_id:no match"},
		"a part borrowed from a creature; its own JSON is left": {"", `add {"section":"/x","from":{"game_id":"minion"},"item":{"game_id":"ogre","n":1.50}}`, "",
			`{"from":{"entry_id":"E-monster","game_id":"minion"},"item":{"game_id":"ogre","n":1.50},"section":"/x"}`, 0, 1, ""},
		"a Strike from a weapon": {"", `add {"from":{"game_id":"sword"}}`, "", `{"from":{"entry_id":"E-weapon","game_id":"sword"}}`, 0, 1, ""},
		"a value is left":        {"", `set {"target":"x","value":{"game_id":"ogre"}}`, "", `{"target":"x","value":{"game_id":"ogre"}}`, 0, 0, ""},
		"done already":           {"", `unequip { "game_id":"sword", "entry_id":"mine" }`, "", `{ "game_id":"sword", "entry_id":"mine" }`, 1, 0, ""},
	} {
		t.Run(name, func(t *testing.T) {
			c := creature(t, tc.base, tc.step)
			was, _ := json.Marshal(c)
			got := c
			res, err := fill(&got, answers)
			if err != nil {
				t.Fatal(err)
			}
			if string(got.Steps[0].Params) != tc.want {
				t.Errorf("got  %s\nwant %s", got.Steps[0].Params, tc.want)
			}
			if got.Base != nil && got.Base.EntryID != tc.wantBase {
				t.Errorf("base = %+v", got.Base)
			}
			var l []string
			for _, x := range res.left {
				l = append(l, x.path+":"+x.reason)
			}
			if res.had != tc.had || res.filled != tc.filled || strings.Join(l, ",") != tc.left {
				t.Errorf("had %d filled %d left %v", res.had, res.filled, l)
			}
			if now, _ := json.Marshal(c); !bytes.Equal(now, was) {
				t.Errorf("the original changed to %s", now)
			}
			if again, _ := fill(&got, answers); again.filled != 0 {
				t.Errorf("a second run filled %d more", again.filled)
			}
		})
	}
	bad := creature(t, "", `remove {`)
	if _, err := fill(&bad, nil); err == nil {
		t.Error("unreadable params: no error")
	}
}

type fakeStore struct {
	now   map[string]lab.Creature
	errs  map[string]error
	saves int
}

func (f *fakeStore) Refresh(_ context.Context, owner, id string, change func(*lab.Creature) error) (lab.Creature, error) {
	c, ok := f.now[id]
	if !ok || c.Owner != owner {
		return c, store.ErrNotFound
	}
	if err := change(&c); err != nil {
		return c, err
	}
	if err := f.errs[id]; err != nil { // a save fails after change has run
		return c, err
	}
	f.saves++
	f.now[id] = c
	return c, nil
}

func TestRun(t *testing.T) {
	named := func(id string, c lab.Creature) lab.Creature { c.ID = id; return c }
	setup := func() ([]row, *fakeStore) {
		st := &fakeStore{now: map[string]lab.Creature{}, errs: map[string]error{}}
		var rows []row
		for _, c := range []lab.Creature{
			named("a", creature(t, "ogre")), named("b", creature(t, "twins")), named("c", creature(t, "old")), named("d", creature(t, "", `template {"game_id":"elite"}`)),
		} {
			rows = append(rows, row{id: c.ID, creature: c})
			st.now[c.ID] = c
		}
		st.now["a"] = named("a", creature(t, "ogre", `template {"game_id":"elite"}`)) // changed since the scan, by an open page
		return rows, st
	}
	resolve := func(_ context.Context, ids []string) (map[string]answer, error) {
		if got := strings.Join(ids, ","); got != "ogre,twins,old,elite" {
			t.Errorf("resolved %s", got)
		}
		return answers, nil
	}
	try := func(rows []row, st *fakeStore, write bool, wantErr bool, says ...string) {
		t.Helper()
		var out bytes.Buffer
		if err := run(context.Background(), &out, rows, resolve, st, write); (err != nil) != wantErr {
			t.Errorf("err = %v", err)
		}
		for _, want := range says {
			if !strings.Contains(out.String(), want) {
				t.Errorf("missing %q in\n%s", want, out.String())
			}
		}
	}

	rows, st := setup()
	try(rows, st, false, false, `LEFT b "Boss" base "" twins: ambiguous; monsters "Twin" E-1; npcs "Twin" E-2`, `LEFT c "Boss" base "" old: the entry is gone`,
		"4 creatures, 4 distinct", "0 already done, 2 come to one entry, 0 written", "1 ambiguous, 1 gone, 0 no match")
	if st.saves != 0 {
		t.Errorf("a dry run saved %d", st.saves)
	}

	try(rows, st, true, false, "2 come to one entry, 3 written") // the template added since is filled too
	if a := st.now["a"]; a.Base.EntryID != "E-ogre" || string(a.Steps[0].Params) != `{"entry_id":"E-elite","game_id":"elite"}` || st.saves != 2 {
		t.Errorf("a = %+v, %d saves", a, st.saves)
	}
	try(rows, st, true, false, "0 written", "0 failed") // filled since this scan: not saved again
	if st.saves != 2 {
		t.Errorf("%d saves", st.saves)
	}

	rows, st = setup()
	st.errs["a"] = store.ErrBusy
	try(rows, st, true, true, "FAILED a: ", "1 written", "1 failed")
	delete(st.now, "a")
	try(rows, st, true, false, "1 deleted since the scan, 0 failed")
	try(append([]row{{id: "x", err: errors.New("bad")}}, rows...), st, false, true, "FAILED x: bad", "2 come to one entry")

	down := func(context.Context, []string) (map[string]answer, error) { return nil, errors.New("503") }
	rows, st = setup()
	if err := run(context.Background(), io.Discard, rows, down, st, true); err == nil || st.saves != 0 {
		t.Errorf("resolve down: err %v, %d saves", err, st.saves)
	}
}

func TestResolve(t *testing.T) {
	var sizes []int
	reply := func(refs []answer) (int, []answer) { return 200, refs }
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		body, _ := io.ReadAll(r.Body)
		if sum := sha256.Sum256(body); r.Header.Get("x-amz-content-sha256") != hex.EncodeToString(sum[:]) {
			t.Error("wrong body hash")
		}
		var in struct{ Refs []answer }
		if err := json.Unmarshal(body, &in); err != nil {
			t.Error(err)
		}
		sizes = append(sizes, len(in.Refs))
		status, out := reply(in.Refs)
		w.WriteHeader(status)
		_ = json.NewEncoder(w).Encode(out)
	}))
	defer srv.Close()
	res := &resolver{url: srv.URL, http: srv.Client()}
	ids := make([]string, maxResolveRefs+1)
	for i := range ids {
		ids[i] = fmt.Sprint("g", i)
	}
	got, err := res.resolve(context.Background(), ids)
	if err != nil || len(got) != len(ids) || fmt.Sprint(sizes) != "[500 1]" {
		t.Errorf("%d answers in calls of %v, err %v", len(got), sizes, err)
	}
	for name, bad := range map[string]func([]answer) (int, []answer){
		"status":    func(a []answer) (int, []answer) { return 503, a },
		"too few":   func(a []answer) (int, []answer) { return 200, a[:1] },
		"reordered": func(a []answer) (int, []answer) { a[0], a[1] = a[1], a[0]; return 200, a },
	} {
		reply = bad
		if _, err := res.resolve(context.Background(), ids[:2]); err == nil {
			t.Errorf("%s: no error", name)
		}
	}
}

// fakeScan gives one row a page.
type fakeScan []map[string]types.AttributeValue

func (f fakeScan) Scan(_ context.Context, in *dynamodb.ScanInput, _ ...func(*dynamodb.Options)) (*dynamodb.ScanOutput, error) {
	n := 0
	if in.ExclusiveStartKey != nil {
		n = 1
	}
	out := &dynamodb.ScanOutput{Items: f[n : n+1]}
	if n+1 < len(f) {
		out.LastEvaluatedKey = f[n]
	}
	return out, nil
}

func TestScan(t *testing.T) {
	item := func(id, payload string) map[string]types.AttributeValue {
		return map[string]types.AttributeValue{"pk": &types.AttributeValueMemberS{Value: "LABCREATURE#" + id}, "payload": &types.AttributeValueMemberS{Value: payload}}
	}
	rows, err := scan(context.Background(), fakeScan{item("a", `{"owner":"ann","base":{"game_id":"g"}}`), item("b", `{`)}, "t")
	if err != nil || len(rows) != 2 {
		t.Fatalf("%d rows, err %v", len(rows), err)
	}
	if r := rows[0]; r.id != "a" || r.creature.Owner != "ann" || r.creature.Base.GameID != "g" || r.err != nil {
		t.Errorf("row 0 = %+v", r)
	}
	if rows[1].id != "b" || rows[1].err == nil {
		t.Errorf("row 1 = %+v", rows[1])
	}
}

func TestParseArgs(t *testing.T) {
	if env, write, err := parseArgs([]string{"-env", "staging"}); env != "staging" || write || err != nil {
		t.Errorf("default: %s %v %v", env, write, err)
	}
	if env, write, err := parseArgs([]string{"-env", "production", "-write"}); env != "production" || !write || err != nil {
		t.Errorf("write: %s %v %v", env, write, err)
	}
	for _, args := range [][]string{nil, {"-env", "prod"}, {"-env", "staging", "-wirte"}, {"-env", "staging", "write"}} {
		if _, _, err := parseArgs(args); err == nil {
			t.Errorf("%v: no error", args)
		}
	}
}
