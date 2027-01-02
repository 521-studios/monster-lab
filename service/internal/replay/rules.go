package replay

import (
	"bytes"
	"cmp"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"mime"
	"mime/multipart"
	"net/http"
	"net/url"
	"strings"
	"sync/atomic"
	"time"

	"github.com/521studios/monster-lab/internal/engine"
	"github.com/521studios/monster-lab/internal/lab"
	"github.com/aws/aws-sdk-go-v2/aws"
	v4 "github.com/aws/aws-sdk-go-v2/aws/signer/v4"
)

const maxReply = 16 << 20

// Refused is the rules API's or the engine's own answer that it can't do this one
// thing. Any other error from Rules means it's down.
type Refused struct {
	Reason string
	Again  bool  // it may answer differently later
	Waits  bool  // what the step changes isn't on the creature
	fault  error // what broke, for the log. nil if nothing did
}

func (r Refused) Error() string { return r.Reason }

// Rules is the pfsrd2 rules API (pfsrd2-data-api).
type Rules struct {
	url  string
	http *http.Client

	// Set to call its Lambda function URL, which only takes requests signed by someone who may.
	Creds aws.CredentialsProvider

	Recheck time.Duration // how long to go by a build before asking again
	build   chan build    // whoever has received it owns it
	warned  atomic.Int64  // when a version fallback was last logged, in Unix ns: a request can cause thousands
}

type build struct {
	id    string
	asked time.Time
}

func NewRules(url string) *Rules {
	r := &Rules{url: strings.TrimSuffix(url, "/"), http: &http.Client{Timeout: 8 * time.Second}, Recheck: time.Minute, build: make(chan build, 1)}
	r.build <- build{}
	return r
}

// versionHeader is on each of the rules API's replies: which data and code the copy that answered has.
const versionHeader = "X-Rules-Version"

// watch is one run's look at the versions that answer it. While the rules API is released or its data published, copies
// of both versions answer for some minutes.
type watch struct {
	build string
	other atomic.Bool // a reply came from another version
}

type watchKey struct{}

// watching returns ctx for a run that goes by build.
func watching(ctx context.Context, build string) (context.Context, *watch) {
	w := &watch{build: build}
	return context.WithValue(ctx, watchKey{}, w), w
}

func saw(ctx context.Context, version string) {
	if w, ok := ctx.Value(watchKey{}).(*watch); ok && version != "" && w.build != "" && version != w.build {
		w.other.Store(true)
	}
}

// Build identifies the rules data and code now served: it changes each time either does. It's the last one known if the
// rules API can't say, or "".
func (r *Rules) Build(ctx context.Context) string {
	b := <-r.build
	defer func() { r.build <- b }()
	if !b.asked.IsZero() && time.Since(b.asked) < r.Recheck {
		return b.id
	}
	b.asked = time.Now()
	ctx, cancel := context.WithTimeout(context.WithoutCancel(ctx), 2*time.Second) // the answer is for later requests too
	defer cancel()
	var status struct {
		ID string `json:"local_etag"`
	}
	res, err := r.do(ctx, http.MethodGet, "/db/status", nil)
	if err == nil {
		defer func() { _ = res.Body.Close() }()
		err = json.NewDecoder(io.LimitReader(res.Body, 4096)).Decode(&status)
	}
	if err != nil || status.ID == "" {
		slog.Warn("replay: the rules data's build isn't known", "last", b.id, "err", err)
		return b.id
	}
	b.id = cmp.Or(res.Header.Get(versionHeader), status.ID)
	return b.id
}

// licenceOf is a published entry's licence, with the credits in it. "null" if it has none.
func licenceOf(doc json.RawMessage) (json.RawMessage, error) {
	var e struct {
		License json.RawMessage `json:"license"`
	}
	if err := json.Unmarshal(doc, &e); err != nil {
		return nil, fmt.Errorf("rules API: the entry: %w", err)
	}
	if e.License == nil {
		return json.RawMessage("null"), nil
	}
	return e.License, nil
}

func (r *Rules) entry(ctx context.Context, b lab.Base) (json.RawMessage, error) {
	get := func(id string) (*http.Response, error) {
		return r.do(ctx, http.MethodGet, "/entries/"+url.PathEscape(id)+"/full?version="+url.QueryEscape(b.Version), nil)
	}
	res, err := get(b.Key())
	if no := (Refused{}); b.EntryID != "" && errors.As(err, &no) && no.Again { // not found
		res, err = get(b.GameID)
	}
	if err != nil {
		return nil, err
	}
	defer func() { _ = res.Body.Close() }()
	doc, err := io.ReadAll(io.LimitReader(res.Body, maxReply))
	if err != nil {
		return nil, err
	}
	if !json.Valid(doc) {
		return nil, errors.New("rules API: the entry isn't JSON")
	}
	doc, err = fold(doc)
	return doc, ours(ctx, err)
}

// On puts a rune or a material on item, which is base with what went on it before.
func (r *Rules) On(ctx context.Context, item json.RawMessage, base lab.Base, on Fitting) (json.RawMessage, error) {
	q := url.Values{}
	if on.Grade != nil {
		q.Set("grade", strings.Trim(string(on.Grade), `"`)) // a rune's is a number, a material's a word
	}
	if on.Choices != nil {
		q.Set("choices", string(on.Choices))
	}
	res, err := r.do(ctx, http.MethodPost, "/entries/"+url.PathEscape(base.Key())+"/apply/"+url.PathEscape(on.Key())+"?"+q.Encode(), item)
	if err != nil {
		return nil, err
	}
	defer func() { _ = res.Body.Close() }()
	var out struct {
		Item json.RawMessage `json:"item"`
	}
	if err := json.NewDecoder(io.LimitReader(res.Body, maxReply)).Decode(&out); err != nil {
		return nil, fmt.Errorf("rules API: the item: %w", err)
	}
	if !isCreature(out.Item) { // an item has a stat block too
		return nil, errors.New("rules API: the reply has no item")
	}
	return out.Item, nil
}

// Fitting is a rune or a material as an equip step names it.
type Fitting struct {
	lab.Base
	Grade   json.RawMessage `json:"grade,omitempty"`
	Choices json.RawMessage `json:"choices,omitempty"`
}

// Apply applies a template step to creature, and returns the result with the
// patches that made it.
func (r *Rules) Apply(ctx context.Context, creature, params json.RawMessage) (after, patches json.RawMessage, err error) {
	var p struct {
		lab.Base
		Selections json.RawMessage `json:"selections"`
	}
	if err := json.Unmarshal(params, &p); err != nil {
		return nil, nil, err
	}
	in := map[string]any{"creature": creature, "template_game_id": p.GameID, "template_version": p.Version, "selections": p.Selections}
	if p.EntryID != "" {
		in["template_entry_id"] = p.EntryID // it goes first there
	}
	return r.apply(ctx, in)
}

// ApplyOption applies an option that the creature's own entry prints.
func (r *Rules) ApplyOption(ctx context.Context, creature json.RawMessage, o engine.Option) (after, patches json.RawMessage, err error) {
	return r.apply(ctx, map[string]any{"creature": creature, "template": o.Template, "selections": o.Selections})
}

func (r *Rules) apply(ctx context.Context, in map[string]any) (after, patches json.RawMessage, err error) {
	body, err := json.Marshal(in)
	if err != nil {
		return nil, nil, err
	}
	res, err := r.do(ctx, http.MethodPost, "/templates/apply", body)
	if err != nil {
		return nil, nil, err
	}
	defer func() { _ = res.Body.Close() }()
	_, mt, err := mime.ParseMediaType(res.Header.Get("Content-Type"))
	if err != nil {
		return nil, nil, fmt.Errorf("rules API: content type: %w", err)
	}
	parts := multipart.NewReader(io.LimitReader(res.Body, maxReply), mt["boundary"])
	for {
		part, err := parts.NextPart()
		if err == io.EOF {
			break
		}
		if err != nil {
			return nil, nil, fmt.Errorf("rules API: %w", err)
		}
		b, err := io.ReadAll(part)
		if err != nil {
			return nil, nil, fmt.Errorf("rules API: %w", err)
		}
		// The parts are "inline; name=…", which part.FormName doesn't read.
		_, cd, _ := mime.ParseMediaType(part.Header.Get("Content-Disposition"))
		switch cd["name"] {
		case "creature":
			after = b
		case "patches":
			patches = b
		}
	}
	if !isCreature(after) || !json.Valid(patches) {
		return nil, nil, fmt.Errorf("rules API: the reply has no creature or no patches")
	}
	after, err = fold(after)
	return after, patches, ours(ctx, err)
}

// sign signs req for the function URL. Without Creds the request goes through a site's CloudFront, which
// signs it, and needs only the hash of a body.
func (r *Rules) sign(ctx context.Context, req *http.Request, body []byte) error {
	sum := sha256.Sum256(body)
	hash := hex.EncodeToString(sum[:])
	if body != nil {
		req.Header.Set("X-Amz-Content-Sha256", hash)
	}
	if r.Creds == nil {
		return nil
	}
	creds, err := r.Creds.Retrieve(ctx)
	if err != nil {
		return err
	}
	return v4.NewSigner().SignHTTP(ctx, creds, req, hash, "lambda", "us-east-2", time.Now())
}

// do sends a request and returns a 200's response, a Refused, or another error.
func (r *Rules) do(ctx context.Context, method, path string, body []byte) (*http.Response, error) {
	req, err := http.NewRequestWithContext(ctx, method, r.url+path, bytes.NewReader(body))
	if err != nil {
		return nil, err
	}
	if body != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	if err := r.sign(ctx, req, body); err != nil {
		return nil, fmt.Errorf("rules API: signing: %w", err)
	}
	res, err := r.http.Do(req)
	if method == http.MethodPost { // what a GM chose for a rune is in its query, and none of that is logged
		path, _, _ = strings.Cut(path, "?")
	}
	if at := (*url.Error)(nil); errors.As(err, &at) {
		return nil, fmt.Errorf("rules API: %s %s: %w", method, path, at.Err)
	}
	if err != nil {
		return nil, err
	}
	saw(ctx, res.Header.Get(versionHeader))
	if res.StatusCode == http.StatusOK {
		// The version asked for is gone, so this is another one's record. The page says so if a saved creature's numbers
		// change; this is for whoever runs the service.
		now, last := time.Now().UnixNano(), r.warned.Load()
		if f := res.Header.Values("X-Version-Fallback"); len(f) > 0 && now-last > int64(time.Minute) && r.warned.CompareAndSwap(last, now) {
			slog.Warn("replay: the rules API served another version than asked for", "method", method, "path", path, "fallback", f)
		}
		return res, nil
	}
	defer func() { _ = res.Body.Close() }()
	var e struct {
		Error string `json:"error"`
	}
	_ = json.NewDecoder(io.LimitReader(res.Body, 4096)).Decode(&e)
	err = fmt.Errorf("rules API: %s %s: %d", method, path, res.StatusCode) // logged, so without e.Error, which can quote the creature
	if e.Error == "" {                                                     // it isn't the rules API answering
		return nil, err
	}
	switch res.StatusCode {
	case http.StatusBadRequest, http.StatusConflict, http.StatusRequestEntityTooLarge, http.StatusUnprocessableEntity:
		return nil, Refused{Reason: e.Error}
	case http.StatusNotFound: // or not there just now, while the data is being published
		return nil, Refused{Reason: e.Error, Again: true}
	case http.StatusInternalServerError:
		if method == http.MethodPost { // up, but applying this breaks it, perhaps every time
			return nil, Refused{Reason: "the rules service had a problem with it", Again: true, fault: err}
		}
	}
	return nil, err
}

func isCreature(doc []byte) bool {
	var c struct {
		StatBlock map[string]json.RawMessage `json:"stat_block"`
	}
	return json.Unmarshal(doc, &c) == nil && c.StatBlock != nil
}
