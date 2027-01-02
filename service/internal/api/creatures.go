package api

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/json"
	"errors"
	"io"
	"log/slog"
	"net/http"
	"slices"
	"strconv"
	"time"

	"github.com/521studios/monster-lab/internal/auth"
	"github.com/521studios/monster-lab/internal/engine"
	"github.com/521studios/monster-lab/internal/lab"
	"github.com/521studios/monster-lab/internal/replay"
	"github.com/521studios/monster-lab/internal/store"
	"github.com/521studios/monster-lab/internal/ulid"
	"github.com/go-chi/chi/v5"
)

const maxBody = 128 << 10 // all the parts of the biggest published creature are 67 KB

// replayTime is how long one request may spend replaying, however many times it
// has to: the Lambda and CloudFront stop at 30 seconds.
var replayTime = 12 * time.Second // a var for tests

type creatures struct {
	store  *store.Store
	replay *replay.Replayer
}

// creatureView is a creature as the API returns it: with its finished block.
type creatureView struct {
	lab.Creature
	Replay  string          `json:"replay"` // done, or pending: json and level are behind the steps
	Error   string          `json:"replay_error,omitempty"`
	Results []lab.Result    `json:"results"`
	Level   *int            `json:"level"`
	Reads   *int            `json:"read_level"`
	Mixed   bool            `json:"mixed"`
	JSON    json.RawMessage `json:"json"`
	// Whether sharing it adds a copyright line for its owner.
	Original bool `json:"original"`
}

func view(c lab.Creature) creatureView {
	v := creatureView{Creature: c, Replay: "done", Error: c.Finished.Error, Results: c.Finished.Results, Level: c.Finished.Level, Mixed: c.Mixed(), JSON: c.Finished.JSON, Original: c.Original()}
	if c.Finished.Key != replay.Key(&c) {
		v.Replay = lab.Pending
	}
	v.Reads = readLevel(c.ID, v.JSON)
	// The block carries the name you gave it. Renaming doesn't need a replay.
	var doc map[string]json.RawMessage
	if json.Unmarshal(v.JSON, &doc) == nil && doc != nil {
		doc["name"], _ = json.Marshal(c.Name)
		var block map[string]json.RawMessage
		if c.Base == nil && c.Custom == nil && json.Unmarshal(doc["stat_block"], &block) == nil && block != nil { // from scratch, it's the engine's placeholder
			block["name"] = doc["name"]
			doc["stat_block"], _ = json.Marshal(block)
		}
		v.JSON, _ = json.Marshal(doc)
		for _, l := range c.Lines() {
			credited, err := replay.CreditOwner(v.JSON, l.Title, l.Author, l.Year)
			if err != nil {
				slog.Error("credit owner", "creature", c.ID, "err", err)
			} else {
				v.JSON = credited
			}
		}
	}
	return v
}

// readLevel is the level the block's numbers read as (521-architect monster-lab.md
// §3). It's advice, so a block it can't be worked out for is still good. It isn't
// stored: it takes about a millisecond.
func readLevel(id string, doc json.RawMessage) *int {
	if doc == nil {
		return nil
	}
	ctx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
	defer cancel()
	n, err := engine.ReadLevel(ctx, doc)
	if err != nil {
		slog.Error("read level", "creature", id, "err", err)
	}
	return n
}

// finish replays c if it needs it, and reports whether that worked. If the rules
// service is down the last block stays, marked behind unless it matches the steps. It also stays, for
// up to holdTime for each build of the data, if a replay loses something that may be back, as while rules data is being published.
func (h creatures) finish(ctx context.Context, c *lab.Creature) bool {
	if h.replay.Current(ctx, c) {
		return true
	}
	ctx, cancel := context.WithTimeout(ctx, replayTime)
	defer cancel()
	f, done := h.replay.Run(ctx, c)
	if was := &c.Finished; was.Key == replay.Key(c) {
		if !done {
			return false
		}
		if f.Retry && was.Lost(f) {
			first := was.Held.IsZero() || was.HeldFor != f.Data
			keep := first || time.Since(was.Held) < holdTime
			slog.Warn("replay: lost something", "creature", c.ID, "build", f.Data, "kept_last", keep, "lost", lost(c, f)) // no reasons: they can quote the creature
			if first {
				was.Held, was.HeldFor = time.Now().UTC(), f.Data
			}
			if keep {
				return first // to be stored
			}
		}
	}
	if !done {
		f.JSON, f.Level = c.Finished.JSON, c.Finished.Level
	}
	c.Finished = f
	return done
}

// lost names the steps that c had and f doesn't, by kind.
func lost(c *lab.Creature, f lab.Finished) []string {
	out := []string{}
	for i, r := range c.Finished.Results {
		if r.Status == lab.Applied && (i >= len(f.Results) || f.Results[i].Status != lab.Applied) {
			out = append(out, c.Steps[i].Kind+" "+r.Step)
		}
	}
	return out
}

func (h creatures) routes(r chi.Router) {
	r.Get("/api/ml/me", func(w http.ResponseWriter, r *http.Request) {
		writeJSON(w, http.StatusOK, map[string]any{"sub": auth.Subject(r.Context()), "admin": auth.Admin(r.Context())})
	})
	r.Get("/api/ml/creatures", h.list)
	r.Post("/api/ml/creatures", h.create)
	r.Get("/api/ml/creatures/{id}", h.get)
	r.Patch("/api/ml/creatures/{id}", h.edit)
	r.Delete("/api/ml/creatures/{id}", h.delete)
	r.Post("/api/ml/creatures/{id}/steps", h.addStep)
	r.Post("/api/ml/creatures/{id}/groups", h.addGroup)
	r.Patch("/api/ml/creatures/{id}/steps/{step}", h.editStep)
	r.Delete("/api/ml/creatures/{id}/steps/{step}", h.deleteStep)
	r.Get("/api/ml/creatures/{id}/replay", h.row)
	r.Put("/api/ml/creatures/{id}/share", h.share)
	r.Delete("/api/ml/creatures/{id}/share", h.stopSharing)
}

// sharedRoutes are the ones other apps call with their own sign-in, and anyone can
// call without, so nothing here may change a creature. They can save what was worked out from it.
func (h creatures) sharedRoutes(r chi.Router) {
	r.Get("/api/ml/search", h.search)
	r.Get("/api/ml/creatures/{id}/ref", h.ref)
}

func (h creatures) list(w http.ResponseWriter, r *http.Request) {
	list, err := h.store.List(r.Context(), auth.Subject(r.Context()))
	reply(w, http.StatusOK, map[string]any{"creatures": list}, err)
}

func (h creatures) create(w http.ResponseWriter, r *http.Request) {
	in := struct {
		Name   string      `json:"name"`
		Base   *lab.Base   `json:"base"`
		Steps  recordSteps `json:"steps"`
		CopyOf string      `json:"copy_of"`
		copied
	}{Name: "New creature"}
	if !readJSON(w, r, &in) {
		return
	}
	if in.Base == nil && in.CopyOf == "" { // a copy, of one in a browser or a shared one, was made already
		if err := auth.CheckFeature(r.Context(), "scratch"); err != nil {
			reply(w, 0, nil, err)
			return
		}
	}
	steps, err := in.Steps.all()
	if err == nil && in.CopyOf != "" && !ulid.Valid(in.CopyOf) {
		err = lab.InvalidError("copy_of must be a ULID")
	}
	var c lab.Creature
	if err == nil {
		c, err = lab.Restore(in.Name, in.Base, steps)
	}
	if err == nil {
		err = c.CopiedFrom(in.Credits, in.Copied, lab.MaxCredits)
	}
	if err != nil {
		reply(w, 0, nil, err)
		return
	}
	c.Owner = auth.Subject(r.Context())
	if in.CopyOf != "" {
		c.ID = copyID(in.CopyOf, &c)
		if has, err := h.store.Get(r.Context(), c.Owner, c.ID); !errors.Is(err, store.ErrNotFound) { // sent again
			reply(w, http.StatusOK, view(has), err)
			return
		}
	}
	h.finish(r.Context(), &c)
	made, err := h.store.Create(r.Context(), c)
	if in.CopyOf != "" && errors.Is(err, store.ErrBusy) { // sent twice at once
		if has, gone := h.store.Get(r.Context(), c.Owner, c.ID); gone == nil {
			reply(w, http.StatusOK, view(has), nil)
			return
		} // the other is still being written: busy, so it's sent again
	}
	reply(w, http.StatusCreated, view(made), err)
}

// copyID is the id of c as a copy of the creature called of in someone's browser. The same copy always has the same
// one, so sending it again makes no second creature.
func copyID(of string, c *lab.Creature) string {
	parts := []any{c.Owner, of, c.Name, c.Base, c.Steps}
	if c.Credits != nil || c.Copied != nil { // else the ids made before there were any would change
		parts = append(parts, c.Credits, c.Copied)
	}
	b, _ := json.Marshal(parts) // can't fail: params were checked on the way in
	sum := sha256.Sum256(b)
	return ulid.From([16]byte(sum[:16]))
}

// copied is what a copy of a shared creature came with.
type copied struct {
	Credits []lab.Credit `json:"credits"`
	Copied  []string     `json:"copied"`
}

// recordSteps are the steps of a record that someone else kept.
type recordSteps []struct {
	lab.Step
	On *bool `json:"on"` // left out, it would read as off
}

func (in recordSteps) all() ([]lab.Step, error) {
	steps := make([]lab.Step, len(in))
	for i, s := range in {
		if s.On == nil || s.ID == recordID {
			return nil, lab.InvalidError("every step needs on, and an id of its own")
		}
		steps[i], steps[i].On = s.Step, *s.On
	}
	return steps, nil
}

func (h creatures) get(w http.ResponseWriter, r *http.Request) {
	c, err := h.store.Get(r.Context(), auth.Subject(r.Context()), chi.URLParam(r, "id"))
	if err == nil {
		c = h.caughtUp(r.Context(), c)
	}
	reply(w, http.StatusOK, view(c), err)
}

// caughtUp replays the creature if a write couldn't, or if rules data was published since.
func (h creatures) caughtUp(ctx context.Context, c lab.Creature) lab.Creature {
	if h.replay.Current(ctx, &c) {
		return c
	}
	was := c.Finished
	if !h.finish(ctx, &c) || (was.Key == c.Finished.Key && was.Data == c.Finished.Data && was.Held.Equal(c.Finished.Held) && was.Retry == c.Finished.Retry && slices.Equal(was.Results, c.Finished.Results)) { // nothing new to keep
		return c
	}
	// Keep it, unless the creature has changed since. Failing to is only slower next time.
	key := replay.Key(&c)
	if _, err := h.store.Refresh(ctx, c.Owner, c.ID, func(now *lab.Creature) error {
		if replay.Key(now) != key {
			return errChanged
		}
		now.Finished = c.Finished
		return nil
	}); err != nil && !errors.Is(err, errChanged) {
		slog.Error("keeping a replay", "creature", c.ID, "err", err)
	}
	return c
}

// holdTime is a var for the tests.
var holdTime = time.Hour

var errUnchecked = errors.New("the other edition couldn't be checked just now; try again")

var errChanged = errors.New("changed since it was replayed")

// row returns one step with the creature before and after it.
func (h creatures) row(w http.ResponseWriter, r *http.Request) {
	c, err := h.store.Get(r.Context(), auth.Subject(r.Context()), chi.URLParam(r, "id"))
	if err != nil {
		reply(w, 0, nil, err)
		return
	}
	i := c.Find(r.URL.Query().Get("until"))
	if i < 0 {
		reply(w, 0, nil, lab.ErrStepNotFound)
		return
	}
	ctx, cancel := context.WithTimeout(r.Context(), replayTime)
	defer cancel()
	row, done := h.replay.Row(ctx, &c, i)
	if !done {
		writeError(w, http.StatusServiceUnavailable, "pending", "this couldn't be worked out just now; try again")
		return
	}
	reply(w, http.StatusOK, row, nil)
}

// contentRef is what other apps keep of a creature (521-architect content-ref.md).
// Without modifications it's the published creature itself.
type contentRef struct {
	*lab.Base     `json:",omitempty"`
	From          *lab.Base       `json:"base,omitempty"`
	Modifications []mod           `json:"modifications,omitempty"`
	JSON          json.RawMessage `json:"json,omitempty"`
}

type mod struct {
	Kind   string          `json:"kind"`
	ID     string          `json:"id"`
	V      int             `json:"v"`
	Params json.RawMessage `json:"params"`
}

// ref returns the finished creature for another app to keep. Only the steps that
// were applied are in it, so replaying it gives the same block.
func (h creatures) ref(w http.ResponseWriter, r *http.Request) {
	c, err := h.readable(r)
	if err != nil {
		reply(w, 0, nil, err)
		return
	}
	v := view(c)
	var block struct {
		Name string `json:"name"`
	}
	_ = json.Unmarshal(c.Finished.JSON, &block) // before view put the creature's name in
	switch {
	case v.Replay != "done":
		writeError(w, http.StatusServiceUnavailable, "pending", "this couldn't be worked out just now; try again")
		return
	case v.Level == nil:
		why := v.Error
		if why == "" {
			why = "it was started from scratch and has nothing in it yet"
		}
		writeError(w, http.StatusConflict, "no_block", "there is no finished stat block: "+why)
		return
	}
	if lines := c.Lines(); len(lines) > 0 { // for the replay of an app that lets its GM change it
		if v.JSON, err = with(v.JSON, "lab_credits", lines); err != nil {
			reply(w, 0, nil, err)
			return
		}
	}
	if c.Base == nil {
		v.JSON, err = with(v.JSON, "lab", c.ID) // so another app can open it in the Lab
		reply(w, http.StatusOK, contentRef{JSON: v.JSON}, err)
		return
	}
	ref := refTo(c, v, block.Name)
	if ref.From != nil {
		ref.JSON = v.JSON
	}
	reply(w, http.StatusOK, ref, nil)
}

// with is doc with value under key.
func with(doc json.RawMessage, key string, value any) (json.RawMessage, error) {
	var fields map[string]json.RawMessage
	err := json.Unmarshal(doc, &fields)
	if err == nil && fields != nil {
		fields[key], err = json.Marshal(value)
	}
	if err != nil || fields == nil {
		return doc, err
	}
	return json.Marshal(fields)
}

// refTo is c's ContentRef without its json, so it's empty for a creature that is all json. was is the name of the block c.Name replaced.
func refTo(c lab.Creature, v creatureView, was string) contentRef {
	if c.Base == nil {
		return contentRef{}
	}
	var mods []mod
	for i, s := range c.Steps {
		if v.Results[i].Status == lab.Applied {
			mods = append(mods, mod{s.Kind, s.ID, s.V, s.Params})
		}
	}
	if c.Name != was { // the name isn't a step
		params, _ := json.Marshal(map[string]string{"target": "/name", "value": c.Name})
		mods = append(mods, mod{"set", c.ID, lab.StepVersion, params})
	}
	if mods == nil {
		return contentRef{Base: c.Base}
	}
	return contentRef{From: c.Base, Modifications: mods}
}

// recordID stands for a creature the Lab doesn't keep. It's the id of the modification that
// names it, so it has to be the same each time.
const recordID = "0000000000000000000000NAME"

// replayRecord works out a creature that another app keeps, and keeps nothing.
func (h creatures) replayRecord(w http.ResponseWriter, r *http.Request) {
	ok, err := h.store.AllowReplay(r.Context(), r.Header.Get(viewerIPHeader))
	if err == nil && !ok {
		w.Header().Set("Retry-After", strconv.Itoa(int(store.ReplayWindow.Seconds())))
		writeError(w, http.StatusTooManyRequests, "slow_down", "too many requests; try again in a few minutes")
		return
	}
	if err != nil {
		reply(w, 0, nil, err)
		return
	}
	var in struct {
		Name string `json:"name"`
		Base *struct {
			lab.Base
			JSON json.RawMessage `json:"json"`
		} `json:"base"`
		Steps recordSteps `json:"steps"`
		copied
	}
	if !readJSON(w, r, &in) {
		return
	}
	steps, err := in.Steps.all()
	if err != nil {
		reply(w, 0, nil, err)
		return
	}
	var base *lab.Base
	var custom json.RawMessage
	switch {
	case in.Base == nil:
	case in.Base.JSON == nil:
		base = &in.Base.Base
	case in.Base.Base != lab.Base{}:
		writeError(w, http.StatusBadRequest, "invalid_request", "base is a published creature's ids or a whole creature in json, not both")
		return
	default:
		custom = in.Base.JSON
	}
	c, err := lab.Restore(in.Name, base, steps)
	if err == nil {
		err = c.CopiedFrom(in.Credits, in.Copied, lab.MaxCredits+1) // what /ref gave: those the creature keeps and its owner's own
	}
	if err == nil && custom != nil {
		if len(in.Credits) > 0 {
			reply(w, 0, nil, lab.InvalidError("base.json's license has its credits already, so credits can't be sent with it"))
			return
		}
		if err = c.StartFrom(custom); err == nil {
			var ok bool
			if c.Custom, ok = replay.Creditable(c.Custom); !ok {
				err = lab.InvalidError("base.json's license or other_licenses isn't in a form the Lab can add to")
			}
		}
	}
	if err != nil {
		reply(w, 0, nil, err)
		return
	}
	c.ID = recordID
	h.finish(r.Context(), &c)
	c.NameTemplates()
	var block struct {
		Name string `json:"name"`
	}
	_ = json.Unmarshal(c.Finished.JSON, &block) // before view put the creature's name in
	v := view(c)
	if v.JSON != nil && len(c.Credits) > 0 {
		if v.JSON, err = with(v.JSON, "lab_credits", c.Credits); err != nil {
			reply(w, 0, nil, err)
			return
		}
	}
	out := struct {
		Replay  string          `json:"replay"`
		Error   string          `json:"replay_error,omitempty"`
		Results []lab.Result    `json:"results"`
		Level   *int            `json:"level"`
		Reads   *int            `json:"read_level"`
		Mixed   bool            `json:"mixed"`
		JSON    json.RawMessage `json:"json"`
		Ref     *contentRef     `json:"ref"`
	}{v.Replay, v.Error, v.Results, v.Level, v.Reads, v.Mixed, v.JSON, nil}
	if v.Replay == "done" && v.Level != nil {
		ref := refTo(c, v, block.Name)
		out.Ref = &ref
	}
	reply(w, http.StatusOK, out, nil)
}

// viewerIPHeader is set by a CloudFront Function to the viewer's address, over any the
// viewer sent. Where it isn't set up, everyone shares one limit.
const viewerIPHeader = "X-Viewer-Ip"

// edit renames a creature, puts it on its base's other edition, or both in one write.
func (h creatures) edit(w http.ResponseWriter, r *http.Request) {
	var in struct {
		Name   *string                    `json:"name"`
		Base   *lab.Base                  `json:"base"`
		Params map[string]json.RawMessage `json:"params"`
	}
	if !readJSON(w, r, &in) {
		return
	}
	if in.Name == nil && in.Base == nil || in.Params != nil && in.Base == nil {
		reply(w, 0, nil, lab.InvalidError("send name, base or both, and params only with base"))
		return
	}
	ctx, cancel := context.WithTimeout(r.Context(), replayTime)
	defer cancel()
	h.update(w, r, http.StatusOK, func(c *lab.Creature) error {
		if in.Name != nil {
			if err := c.Rename(*in.Name); err != nil {
				return err
			}
		}
		if in.Base == nil {
			return nil
		}
		was := c.Base
		if err := c.Switch(*in.Base, in.Params); err != nil {
			return err
		}
		if *was == *in.Base { // sent again, as after a lost answer
			return nil
		}
		ok, err := h.replay.Counterparts(ctx, *was, *in.Base)
		switch {
		case err != nil:
			slog.Warn("switch edition: couldn't check", "creature", c.ID, "err", err)
			return errUnchecked
		case !ok:
			return lab.InvalidError("base must be the same creature in the other edition")
		}
		return nil
	})
}

func (h creatures) delete(w http.ResponseWriter, r *http.Request) {
	if err := h.store.Delete(r.Context(), auth.Subject(r.Context()), chi.URLParam(r, "id")); err != nil {
		reply(w, 0, nil, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func (h creatures) addStep(w http.ResponseWriter, r *http.Request) {
	in := struct {
		lab.Step
		Index *int `json:"index"`
	}{Step: lab.Step{ID: ulid.New(), On: true, V: lab.StepVersion}}
	if readJSON(w, r, &in) {
		h.update(w, r, http.StatusCreated, func(c *lab.Creature) error { return c.Add(in.Step, in.Index) })
	}
}

// newStep is a step as it's sent: what's left out gets its default.
type newStep lab.Step

func (s *newStep) UnmarshalJSON(b []byte) error {
	type plain newStep // without this method
	p := plain{ID: ulid.New(), On: true, V: lab.StepVersion}
	dec := json.NewDecoder(bytes.NewReader(b))
	dec.DisallowUnknownFields()
	err := dec.Decode(&p)
	*s = newStep(p)
	return err
}

func (h creatures) addGroup(w http.ResponseWriter, r *http.Request) {
	var in struct {
		Steps    []newStep `json:"steps"`
		Index    *int      `json:"index"`
		Replaces *string   `json:"replaces"`
	}
	if readJSON(w, r, &in) {
		steps := make([]lab.Step, len(in.Steps))
		for i, s := range in.Steps {
			steps[i] = lab.Step(s)
		}
		if in.Replaces != nil && in.Index != nil {
			writeError(w, http.StatusBadRequest, "invalid_request", "send index or replaces, not both")
			return
		}
		h.update(w, r, http.StatusCreated, func(c *lab.Creature) error {
			if in.Replaces != nil {
				return c.Replace(*in.Replaces, steps)
			}
			return c.AddGroup(steps, in.Index)
		})
	}
}

func (h creatures) editStep(w http.ResponseWriter, r *http.Request) {
	var in lab.StepEdit
	if readJSON(w, r, &in) {
		h.update(w, r, http.StatusOK, func(c *lab.Creature) error { return c.Edit(chi.URLParam(r, "step"), in) })
	}
}

func (h creatures) deleteStep(w http.ResponseWriter, r *http.Request) {
	h.update(w, r, http.StatusOK, func(c *lab.Creature) error { return c.Remove(chi.URLParam(r, "step")) })
}

func (h creatures) update(w http.ResponseWriter, r *http.Request, status int, change func(*lab.Creature) error) {
	ctx, cancel := context.WithTimeout(r.Context(), replayTime) // for every try together
	defer cancel()
	c, err := h.store.Update(r.Context(), auth.Subject(r.Context()), chi.URLParam(r, "id"), func(c *lab.Creature) error {
		if err := change(c); err != nil {
			return err
		}
		h.finish(ctx, c)
		return nil
	})
	reply(w, status, view(c), err)
}

// readJSON decodes the body into v, or answers the request and returns false.
// An unknown field is an error: dropping it would lose what the caller sent.
func readJSON(w http.ResponseWriter, r *http.Request, v any) bool {
	dec := json.NewDecoder(http.MaxBytesReader(w, r.Body, maxBody))
	dec.DisallowUnknownFields()
	err := dec.Decode(v)
	if err == nil {
		if _, err = dec.Token(); errors.Is(err, io.EOF) {
			return true
		}
		if err == nil {
			err = errors.New("more than one JSON value")
		}
	}
	var tooBig *http.MaxBytesError
	if errors.As(err, &tooBig) {
		writeError(w, http.StatusRequestEntityTooLarge, "too_big", "the request body can be at most 128 KB")
		return false
	}
	writeError(w, http.StatusBadRequest, "invalid_request", "bad request body: "+err.Error())
	return false
}

// reply writes body, or the response err calls for.
func reply(w http.ResponseWriter, status int, body any, err error) {
	var bad lab.InvalidError
	var notOpen auth.NotOpenError
	switch {
	case err == nil:
		writeJSON(w, status, body)
	case errors.As(err, &notOpen):
		auth.WriteNotOpen(w, notOpen)
	case errors.As(err, &bad):
		writeError(w, http.StatusBadRequest, "invalid_request", bad.Error())
	case errors.Is(err, store.ErrNotFound), errors.Is(err, lab.ErrStepNotFound):
		writeError(w, http.StatusNotFound, "not_found", err.Error())
	case errors.Is(err, errSignIn):
		writeError(w, http.StatusUnauthorized, "invalid_token", err.Error())
	case errors.Is(err, lab.ErrHidden):
		writeError(w, http.StatusConflict, "hidden", err.Error())
	case errors.Is(err, lab.ErrNoBlock):
		writeError(w, http.StatusConflict, "no_block", err.Error())
	case errors.Is(err, lab.ErrStepExists):
		writeError(w, http.StatusConflict, "step_exists", err.Error())
	case errors.Is(err, errUnchecked):
		writeError(w, http.StatusServiceUnavailable, "pending", err.Error())
	case errors.Is(err, store.ErrBusy):
		writeError(w, http.StatusConflict, "busy", err.Error()+"; try again")
	case errors.Is(err, store.ErrTooBig):
		writeError(w, http.StatusRequestEntityTooLarge, "too_big", err.Error())
	default:
		slog.Error("request failed", "err", err)
		writeError(w, http.StatusInternalServerError, "internal", "something went wrong")
	}
}

// writeError uses the same body as the auth errors.
func writeError(w http.ResponseWriter, status int, code, desc string) {
	writeJSON(w, status, map[string]string{"error": code, "error_description": desc})
}
