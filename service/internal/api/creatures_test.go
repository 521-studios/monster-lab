package api

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/521studios/monster-lab/internal/auth"
	"github.com/521studios/monster-lab/internal/lab"
	"github.com/521studios/monster-lab/internal/replay"
	"github.com/521studios/monster-lab/internal/store"
	"github.com/aws/aws-sdk-go-v2/aws"
	"github.com/aws/aws-sdk-go-v2/service/dynamodb"
	"github.com/aws/aws-sdk-go-v2/service/dynamodb/types"
	"github.com/go-chi/chi/v5"
	"github.com/lestrrat-go/jwx/v2/jwt"
)

// fakeDynamo holds rows by "pk|sk" and knows the conditions the store
// sends. beforeWrite, when set, runs once ahead of the next write: another
// request landing in between. The next conflicts writes are canceled because
// another transaction is running.
type fakeDynamo struct {
	rows        map[string]map[string]types.AttributeValue
	beforeWrite func()
	conflicts   int
	down        bool
}

func str(s string) types.AttributeValue { return &types.AttributeValueMemberS{Value: s} }

func text(v types.AttributeValue) string { return v.(*types.AttributeValueMemberS).Value }

func rowKey(k map[string]types.AttributeValue) string { return text(k["pk"]) + "|" + text(k["sk"]) }

func (f *fakeDynamo) GetItem(_ context.Context, in *dynamodb.GetItemInput, _ ...func(*dynamodb.Options)) (*dynamodb.GetItemOutput, error) {
	if f.down {
		return nil, errors.New("down")
	}
	if len(text(in.Key["pk"])) > 2048 {
		return nil, errors.New("ValidationException: key too long")
	}
	return &dynamodb.GetItemOutput{Item: f.rows[rowKey(in.Key)]}, nil
}

// Query returns one row a page, so a list that ignores paging fails.
func (f *fakeDynamo) Query(_ context.Context, in *dynamodb.QueryInput, _ ...func(*dynamodb.Options)) (*dynamodb.QueryOutput, error) {
	prefix, after := text(in.ExpressionAttributeValues[":pk"])+"|"+text(in.ExpressionAttributeValues[":sk"]), ""
	if in.ExclusiveStartKey != nil {
		after = rowKey(in.ExclusiveStartKey)
	}
	if len(prefix) > 1024 {
		return nil, errors.New("ValidationException: key too long")
	}
	next := ""
	for k := range f.rows {
		if strings.HasPrefix(k, prefix) && k > after && (next == "" || k < next) {
			next = k
		}
	}
	if next == "" {
		return &dynamodb.QueryOutput{}, nil
	}
	it := f.rows[next]
	return &dynamodb.QueryOutput{
		Items:            []map[string]types.AttributeValue{it},
		LastEvaluatedKey: map[string]types.AttributeValue{"pk": it["pk"], "sk": it["sk"]},
	}, nil
}

// UpdateItem knows only the update the replay limit sends.
func (f *fakeDynamo) UpdateItem(_ context.Context, in *dynamodb.UpdateItemInput, _ ...func(*dynamodb.Options)) (*dynamodb.UpdateItemOutput, error) {
	if f.down {
		return nil, errors.New("down")
	}
	if aws.ToString(in.UpdateExpression) != "ADD n :one SET #ttl = :ttl" || in.ExpressionAttributeNames["#ttl"] != "ttl" || aws.ToString(in.ConditionExpression) != "attribute_not_exists(n) OR n < :max" {
		return nil, errors.New("unknown update")
	}
	number := func(v types.AttributeValue) int {
		n, _ := strconv.Atoi(v.(*types.AttributeValueMemberN).Value)
		return n
	}
	k, n := rowKey(in.Key), 0
	if cur := f.rows[k]; cur != nil {
		if n = number(cur["n"]); n >= number(in.ExpressionAttributeValues[":max"]) {
			return nil, &types.ConditionalCheckFailedException{}
		}
	}
	f.rows[k] = map[string]types.AttributeValue{"pk": in.Key["pk"], "sk": in.Key["sk"], "ttl": in.ExpressionAttributeValues[":ttl"], "n": &types.AttributeValueMemberN{Value: strconv.Itoa(n + 1)}}
	return &dynamodb.UpdateItemOutput{}, nil
}

func (f *fakeDynamo) TransactWriteItems(_ context.Context, in *dynamodb.TransactWriteItemsInput, _ ...func(*dynamodb.Options)) (*dynamodb.TransactWriteItemsOutput, error) {
	if hook := f.beforeWrite; hook != nil {
		f.beforeWrite = nil
		hook()
	}
	if f.conflicts > 0 {
		f.conflicts--
		return nil, &types.TransactionCanceledException{CancellationReasons: []types.CancellationReason{{Code: aws.String("None")}, {Code: aws.String("TransactionConflict")}}}
	}
	if len(in.TransactItems) > 100 {
		return nil, errors.New("ValidationException: too many items")
	}
	holds := func(k, cond map[string]types.AttributeValue, expr *string) bool {
		cur := f.rows[rowKey(k)]
		switch aws.ToString(expr) {
		case "":
			return true
		case "attribute_not_exists(pk)":
			return cur == nil
		case "attribute_exists(pk)":
			return cur != nil
		case "rev = :rev":
			return cur != nil && cur["rev"].(*types.AttributeValueMemberN).Value == cond[":rev"].(*types.AttributeValueMemberN).Value
		}
		panic("unknown condition " + *expr)
	}
	for _, it := range in.TransactItems {
		if (it.Put != nil && !holds(it.Put.Item, it.Put.ExpressionAttributeValues, it.Put.ConditionExpression)) ||
			(it.ConditionCheck != nil && !holds(it.ConditionCheck.Key, nil, it.ConditionCheck.ConditionExpression)) ||
			(it.Delete != nil && !holds(it.Delete.Key, nil, it.Delete.ConditionExpression)) {
			return nil, &types.TransactionCanceledException{CancellationReasons: []types.CancellationReason{{Code: aws.String("ConditionalCheckFailed")}}}
		}
	}
	for _, it := range in.TransactItems {
		if it.Put != nil {
			f.rows[rowKey(it.Put.Item)] = it.Put.Item
		} else if it.Delete != nil {
			delete(f.rows, rowKey(it.Delete.Key))
		}
	}
	return &dynamodb.TransactWriteItemsOutput{}, nil
}

type creatureJSON struct {
	ID    string
	Owner string
	Name  string
	Base  *lab.Base
	Steps []struct {
		ID, Kind string
		On       bool
		Group    string `json:"group,omitempty"`
		V        int
		Params   json.RawMessage
	}
	Error   string
	Updated time.Time

	Replay      string
	ReplayError string `json:"replay_error"`
	Results     []lab.Result
	Level       *int
	ReadLevel   *int `json:"read_level"`
	JSON        *struct {
		Name string
		Log  string // the templates applied, in order
	}
}

type client struct {
	t  *testing.T
	db *fakeDynamo
	h  http.Handler

	rules *fakeRules
}

func newClient(t *testing.T) client {
	db := &fakeDynamo{rows: map[string]map[string]types.AttributeValue{}}
	r := chi.NewRouter()
	r.Use(func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			sub := r.Header.Get("Test-Sub")
			ctx := auth.WithSubject(r.Context(), sub)
			if sub == "admin" {
				tok, _ := jwt.NewBuilder().Subject(sub).Claim("roles", []any{"admin"}).Build()
				ctx = auth.WithToken(ctx, tok)
			}
			next.ServeHTTP(w, r.WithContext(ctx))
		})
	})
	rules := &fakeRules{}
	srv := httptest.NewServer(rules)
	t.Cleanup(srv.Close)
	api := replay.NewRules(srv.URL)
	api.Recheck = 0
	h := creatures{store.New(db, "lab"), replay.New(api)}
	h.routes(r)
	h.sharedRoutes(r)
	h.publicRoutes(r)
	r.Post("/api/ml/replay", h.replayRecord)
	r.With(adminOnly).Group(h.adminRoutes)
	return client{t, db, r, rules}
}

// as sends a request as sub, checks the status and returns the raw body.
func (c client) as(sub, method, path, body string, want int) []byte {
	c.t.Helper()
	return c.at(sub, method, "/api/ml/creatures"+path, body, want)
}

// send sends a request as sub and returns whatever comes back.
func (c client) send(sub, method, path, body string) *httptest.ResponseRecorder {
	req := httptest.NewRequest(method, path, strings.NewReader(body))
	req.Header.Set("Test-Sub", sub)
	rec := httptest.NewRecorder()
	c.h.ServeHTTP(rec, req)
	return rec
}

func (c client) at(sub, method, path, body string, want int) []byte {
	c.t.Helper()
	rec := c.send(sub, method, path, body)
	if rec.Code != want {
		c.t.Fatalf("%s %s %s = %d, want %d: %s", method, path, body, rec.Code, want, rec.Body)
	}
	return rec.Body.Bytes()
}

func (c client) do(method, path, body string, want int) (out creatureJSON) {
	c.t.Helper()
	if b := c.as("ann", method, path, body, want); len(b) > 0 {
		if err := json.Unmarshal(b, &out); err != nil {
			c.t.Fatal(err)
		}
	}
	return out
}

func (c creatureJSON) kinds() string {
	var k []string
	for _, s := range c.Steps {
		k = append(k, s.Kind)
	}
	return strings.Join(k, " ")
}

const (
	bonus    = `{"kind":"bonus","params":{"target":"skills.stealth","amount":5,"on":"value"}}`
	setSize  = `{"kind":"set","params":{"target":"size","value":"large","level":"x"}}`
	template = `{"kind":"template","params":{"game_id":"abc","version":"1.4","name":"Elite","selections":[{"id":"x"}]}}`
	roadmap  = `{"kind":"roadmap","params":{"road_map":"brute","toughness":"high","level":0}}`
	fromBook = `{"name":" Boss goblin ","base":{"game_id":"g1","version":"1.4"}}`
)

func TestCreatureLifecycle(t *testing.T) {
	c := newClient(t)
	if got := string(c.as("ann", "GET", "", "", 200)); got != "{\"creatures\":[]}\n" {
		t.Errorf("empty list = %s", got)
	}
	made := c.do("POST", "", fromBook, 201)
	if made.Name != "Boss goblin" || made.Owner != "ann" || made.Base.Version != "1.4" || made.Steps == nil || made.Updated.IsZero() {
		t.Errorf("created %+v", made)
	}
	if blank := c.do("POST", "", `{}`, 201); blank.Name != "New creature" || blank.Base != nil {
		t.Errorf("from scratch %+v", blank)
	}
	time.Sleep(2 * time.Millisecond) // updated is kept to the millisecond
	c.do("PATCH", "/"+made.ID, `{"name":"Goblin king"}`, 200)
	c.do("PATCH", "/"+made.ID, `{"name":" "}`, 400)

	var list struct{ Creatures []creatureJSON }
	_ = json.Unmarshal(c.as("ann", "GET", "", "", 200), &list)
	if l := list.Creatures; len(l) != 2 || l[0].Name != "Goblin king" || l[1].Name != "New creature" {
		t.Errorf("list = %+v", list)
	}

	c.do("DELETE", "/"+made.ID, "", 204)
	c.do("DELETE", "/"+made.ID, "", 404)
	c.do("GET", "/"+made.ID, "", 404)
	if len(c.db.rows) != 2 {
		t.Errorf("%d rows left, want the other creature's 2", len(c.db.rows))
	}
}

func TestSteps(t *testing.T) {
	c := newClient(t)
	p := "/" + c.do("POST", "", fromBook, 201).ID + "/steps"
	c.do("POST", p, bonus, 201)
	c.do("POST", p, setSize, 201)
	got := c.do("POST", p, template, 201)
	if got.kinds() != "bonus set template" || !got.Steps[0].On || got.Steps[0].V != 1 {
		t.Fatalf("appended %+v", got)
	}
	if string(got.Steps[1].Params) != `{"target":"size","value":"large","level":"x"}` {
		t.Errorf("params changed: %s", got.Steps[1].Params)
	}
	first, last := p+"/"+got.Steps[0].ID, p+"/"+got.Steps[2].ID

	if got = c.do("PATCH", last, `{"index":0}`, 200); got.kinds() != "template bonus set" {
		t.Errorf("moved to the front: %s", got.kinds())
	}
	if got = c.do("PATCH", last, `{"index":2,"on":false}`, 200); got.kinds() != "bonus set template" || got.Steps[2].On {
		t.Errorf("moved to the end and off: %+v", got)
	}
	got = c.do("PATCH", first, `{"params":{"target":"skills.stealth","amount":7,"on":"value"}}`, 200)
	if !strings.Contains(string(got.Steps[0].Params), `7`) || !got.Steps[0].On {
		t.Errorf("edited: %+v", got.Steps[0])
	}
	if got = c.do("PATCH", last, `{"on":true}`, 200); !got.Steps[2].On {
		t.Error("the step didn't turn back on")
	}
	if p := string(got.Steps[2].Params); p != `{"game_id":"abc","version":"1.4","name":"Elite","selections":[{"id":"x"}]}` {
		t.Errorf("template params = %s", p)
	}
	c.do("PATCH", last, `{"params":{"game_id":"abc","version":"1.5","name":"Elite"}}`, 200)
	c.do("PATCH", last, `{"params":{"game_id":"abc","version":"1.5","name":"Elite","selections":{}}}`, 400)
	for _, bad := range []string{`{}`, `{"index":3}`, `{"index":-1}`, `{"params":null}`, `{"params":{"target":"x"}}`, `{"kind":"set"}`} {
		c.do("PATCH", first, bad, 400)
	}
	if got = c.do("DELETE", first, "", 200); got.kinds() != "set template" {
		t.Errorf("deleted: %s", got.kinds())
	}
	if got = c.do("POST", p, `{"index":1,"on":false,`+bonus[1:], 201); got.kinds() != "set bonus template" || got.Steps[1].On {
		t.Errorf("added in the middle, off: %+v", got)
	}
	c.do("POST", p, `{"index":4,`+bonus[1:], 400)
	c.do("POST", p, `{"index":-1,`+bonus[1:], 400)
	if got = c.do("POST", p, `{"index":3,`+setSize[1:], 201); got.kinds() != "set bonus template set" {
		t.Errorf("added at the end by index: %s", got.kinds())
	}
	c.do("DELETE", first, "", 404)
	c.do("PATCH", first, `{"on":true}`, 404)
}

func TestGroups(t *testing.T) {
	c := newClient(t)
	at := "/" + c.do("POST", "", fromBook, 201).ID
	c.do("POST", at+"/steps", template, 201)
	got := c.do("POST", at+"/groups", `{"steps":[`+bonus+`,`+setSize+`]}`, 201)
	g := got.Steps[1:]
	if got.kinds() != "template bonus set" || g[0].Group == "" || g[0].Group != g[1].Group || got.Steps[0].Group != "" || !g[1].On || g[1].V != 1 {
		t.Fatalf("added %+v", got.Steps)
	}
	last, first := at+"/steps/"+g[1].ID, at+"/steps/"+got.Steps[0].ID
	if got = c.do("PATCH", last, `{"on":false}`, 200); got.Steps[1].On || got.Steps[2].On || !got.Steps[0].On {
		t.Errorf("switched off: %+v", got.Steps)
	}
	if got = c.do("PATCH", last, `{"params":{"target":"size","value":"huge"}}`, 200); strings.Contains(string(got.Steps[1].Params), "huge") || !strings.Contains(string(got.Steps[2].Params), "huge") {
		t.Errorf("edited: %+v", got.Steps)
	}
	if got = c.do("PATCH", last, `{"index":0}`, 200); got.kinds() != "bonus set template" {
		t.Errorf("moved: %s", got.kinds())
	}
	c.do("PATCH", last, `{"index":2}`, 400)
	c.do("PATCH", first, `{"index":1}`, 400) // inside the group
	c.do("POST", at+"/steps", `{"index":1,`+bonus[1:], 400)
	group, _ := json.Marshal(got.Steps[:2])
	c.do("POST", at+"/groups", `{"steps":`+string(group)+`}`, 400) // still there
	if got = c.do("DELETE", last, "", 200); got.kinds() != "template" {
		t.Errorf("deleted: %s", got.kinds())
	}
	if got = c.do("POST", at+"/groups", `{"index":0,"steps":`+string(group)+`}`, 201); got.kinds() != "bonus set template" || got.Steps[1].ID != g[1].ID || got.Steps[1].Group != g[1].Group || got.Steps[1].On {
		t.Errorf("put back: %+v", got.Steps)
	}
	for _, bad := range []string{
		`{}`, `{"steps":[` + bonus + `]}`,
		`{"steps":[` + bonus + `,{"kind":"set","params":{}}]}`,
		`{"steps":[` + bonus + `,{"x":1,` + bonus[1:] + `]}`,
		`{"steps":[` + bonus + `,{"on":false,` + bonus[1:] + `]}`,
		`{"steps":[` + bonus + `,{"group":"` + g[0].Group + `",` + bonus[1:] + `]}`,
	} {
		c.do("POST", at+"/groups", bad, 400)
	}
	c.do("POST", at+"/steps", `{"group":"`+g[0].Group+`",`+bonus[1:], 400)
	if got = c.do("GET", at, "", 200); got.kinds() != "bonus set template" {
		t.Errorf("a refused group left something: %s", got.kinds())
	}
}

func TestStepID(t *testing.T) {
	c := newClient(t)
	p := "/" + c.do("POST", "", fromBook, 201).ID + "/steps"
	body := `{"id":"01JFQ0000000000000000000AB",` + bonus[1:]
	if got := c.do("POST", p, body, 201); got.Steps[0].ID != "01JFQ0000000000000000000AB" {
		t.Errorf("id = %s", got.Steps[0].ID)
	}
	if got := c.do("POST", p, body, 409); got.Error != "step_exists" {
		t.Errorf("error = %s", got.Error)
	}
	c.do("POST", p, `{"id":"nope",`+bonus[1:], 400)
}

func TestBadInput(t *testing.T) {
	c := newClient(t)
	for _, b := range []string{
		``, `[]`, `{} {}`, `{"nmae":"x"}`, `{"name":" "}`, `{"name":"` + strings.Repeat("x", 201) + `"}`,
		`{"base":{"game_id":"g1"}}`, `{"base":{"game_id":"g1","version":"1.4","json":{}}}`,
	} {
		c.do("POST", "", b, 400)
	}
	p := "/" + c.do("POST", "", fromBook, 201).ID + "/steps"
	deep := strings.Repeat("[", 101) + strings.Repeat("]", 101)
	for _, b := range []string{
		`{"kind":"nope","params":{}}`, `{"kind":"set"}`, `{"kind":"set","params":[]}`,
		`{"kind":"set","params":{"target":"size"}}`,
		`{"kind":"bonus","params":{"target":"ac","amount":"5","on":"value"}}`,
		`{"kind":"bonus","params":{"target":"ac","amount":5,"on":"both"}}`,
		`{"kind":"template","params":{"version":"1.4","name":"Elite"}}`,
		`{"kind":"template","params":{"game_id":"abc","name":"Elite"}}`,
		`{"kind":"template","params":{"game_id":"abc","version":"1.4"}}`,
		`{"kind":"template","params":{"game_id":"abc","version":"1.4","name":"Elite","selections":` + deep + `}}`,
		`{"kind":"template","template_game_id":"abc","template_name":"Elite","template_version":"1.4"}`,
		`{"kind":"bonus","params":{"target":"ac","amount":null,"on":"value"}}`,
		`{"kind":"bonus","params":{"target":"ac","amount":5,"on":"value","note":{}}}`,
		`{"kind":"level","params":{"by":0,"mode":"keep"}}`,
		`{"kind":"training","params":{"skill":"stealth","rank":"godly"}}`,
		`{"kind":"add","params":{"section":"strikes"}}`,
		`{"kind":"add","params":{"section":"strikes","item":"jaws"}}`,
		`{"kind":"remove","params":{"section":"strikes","item":"x1"}}`,
		`{"v":2,` + bonus[1:],
		`{"kind":"level","params":{"by":1,"mode":"bogus","Mode":"keep"}}`,
		`{"kind":"set","params":null}`,
		`{"kind":"set","params":{"target":"size","value":` + deep + `}}`,
		`{"kind":"set","params":{"target":"size","n":1e999,"value":` + deep + `}}`,
		"{\"kind\":\"set\",\"params\":{\"target\":\"size\",\"value\":\"\xff\"}}",
		roadmap, // this creature has a base
		`{"kind":"roadmap","params":{"road_map":"brute","toughness":"normal","level":0}}`,
	} {
		c.do("POST", p, b, 400)
	}
	c.do("POST", "", "{}"+strings.Repeat(" ", maxBody), 413)
	c.do("GET", "/"+strings.Repeat("x", 3000), "", 404)
	c.do("POST", p, `{"kind":"set","params":{"target":"size","value":"`+strings.Repeat("x", maxBody)+`"}}`, 413)
	if got := c.do("GET", strings.TrimSuffix(p, "/steps"), "", 200); len(got.Steps) != 0 {
		t.Errorf("a refused step was stored: %+v", got.Steps)
	}
}

func TestEveryKindIsAccepted(t *testing.T) {
	c := newClient(t)
	p := "/" + c.do("POST", "", `{}`, 201).ID + "/steps"
	steps := []string{roadmap, bonus, setSize, template,
		`{"kind":"add","params":{"section":"strikes","item":{"name":"jaws"}}}`,
		`{"kind":"remove","params":{"target":"/strikes/@x1"}}`,
		`{"kind":"equip","params":{"game_id":"sword","version":"1.0","name":"Longsword","replaces":"x1"}}`,
		`{"kind":"set","params":{"target":"notes","value":[` + strings.Repeat("[],", 200) + `[]]}}`, // many lists, not deep
		`{"kind":"training","params":{"skill":"perception","rank":"expert"}}`,
		`{"kind":"level","params":{"by":-1,"mode":"move"}}`,
	}
	var got creatureJSON
	for _, s := range steps {
		got = c.do("POST", p, s, 201)
	}
	c.do("POST", p, roadmap, 400) // only one, and only first
	c.do("PATCH", p+"/"+got.Steps[0].ID, `{"index":1}`, 400)
	c.do("PATCH", p+"/"+got.Steps[1].ID, `{"index":0}`, 400)
	c.do("DELETE", p+"/"+got.Steps[0].ID, "", 200)
	c.do("POST", p, `{"index":0,`+roadmap[1:], 201) // undoing that delete
}

func TestSomeoneElsesCreatureIsNotFound(t *testing.T) {
	c := newClient(t)
	made := c.do("POST", "", fromBook, 201)
	step := c.do("POST", "/"+made.ID+"/steps", bonus, 201).Steps[0].ID
	for _, rq := range [][3]string{
		{"GET", "", ""}, {"PATCH", "", `{"name":"mine"}`}, {"DELETE", "", ""},
		{"POST", "/steps", bonus}, {"PATCH", "/steps/" + step, `{"on":false}`}, {"DELETE", "/steps/" + step, ""},
	} {
		c.as("bob", rq[0], "/"+made.ID+rq[1], rq[2], 404)
	}
	if got := string(c.as("bob", "GET", "", "", 200)); strings.Contains(got, made.ID) {
		t.Errorf("bob's list has ann's creature: %s", got)
	}
	if got := c.do("GET", "/"+made.ID, "", 200); got.Name != "Boss goblin" || !got.Steps[0].On {
		t.Errorf("changed by bob: %+v", got)
	}
}

func TestWritesThatOverlap(t *testing.T) {
	c := newClient(t)
	id := c.do("POST", "", fromBook, 201).ID
	c.db.beforeWrite = func() { c.do("POST", "/"+id+"/steps", setSize, 201) }
	if got := c.do("POST", "/"+id+"/steps", bonus, 201); got.kinds() != "set bonus" {
		t.Errorf("kept %q, want both steps", got.kinds())
	}
	c.db.conflicts = 1
	c.do("POST", "/"+id+"/steps", template, 201)
	c.db.conflicts = 10
	if got := c.do("PATCH", "/"+id, `{"name":"never"}`, 409); got.Error != "busy" {
		t.Errorf("error = %s", got.Error)
	}
	c.db.conflicts = 0
	// A change that loses to a delete must not bring the creature back.
	c.db.beforeWrite = func() { c.do("DELETE", "/"+id, "", 204) }
	c.do("PATCH", "/"+id, `{"name":"ghost"}`, 404)
	if len(c.db.rows) != 0 {
		t.Errorf("rows left: %v", c.db.rows)
	}
}

func TestCreatureTooBig(t *testing.T) {
	c := newClient(t)
	p := "/" + c.do("POST", "", fromBook, 201).ID + "/steps"
	big := fmt.Sprintf(`{"kind":"set","params":{"target":"notes","value":"%s"}}`, strings.Repeat("x", 60_000))
	for range 6 {
		c.do("POST", p, big, 201)
	}
	c.do("POST", p, big, 413)
}
