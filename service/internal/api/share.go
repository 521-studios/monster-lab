package api

import (
	"encoding/json"
	"errors"
	"log/slog"
	"net/http"
	"slices"

	"github.com/521studios/monster-lab/internal/auth"
	"github.com/521studios/monster-lab/internal/lab"
	"github.com/521studios/monster-lab/internal/store"
	"github.com/go-chi/chi/v5"
)

// errSignIn is the answer to a request without a token for something that isn't
// shared, whether or not it exists.
var errSignIn = errors.New("sign in to see this, unless its owner shares it")

// publicRoutes work without signing in, on creatures that are shared.
func (h creatures) publicRoutes(r chi.Router) {
	r.Get("/api/ml/creatures/{id}/shared", h.shared)
	r.Post("/api/ml/creatures/{id}/reports", h.report)
}

func (h creatures) adminRoutes(r chi.Router) {
	r.Get("/api/ml/reports", h.reports)
	r.Delete("/api/ml/creatures/{id}/reports/{report}", h.dismiss)
	r.Put("/api/ml/creatures/{id}/hidden", h.hide)
}

func adminOnly(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if !auth.Admin(r.Context()) {
			writeError(w, http.StatusForbidden, "forbidden", "only an admin can do this")
			return
		}
		next.ServeHTTP(w, r)
	})
}

// readable gets a creature the request may read, replayed if it was behind: your own, or a
// shared one. An admin can also read one that's hidden, to decide whether it should stay so.
func (h creatures) readable(r *http.Request) (lab.Creature, error) {
	ctx, sub := r.Context(), auth.Subject(r.Context())
	c, err := h.store.Find(ctx, chi.URLParam(r, "id"))
	switch {
	case err == nil && sub != "" && c.Owner == sub:
		return h.caughtUp(ctx, c), nil
	case err == nil && (c.Listed() || (c.Share != nil && c.Share.On && auth.Admin(ctx))):
		return h.caughtUp(ctx, c), nil
	case err != nil && !errors.Is(err, store.ErrNotFound):
		return lab.Creature{}, err
	}
	if sub == "" {
		return lab.Creature{}, errSignIn
	}
	return lab.Creature{}, store.ErrNotFound
}

func (h creatures) share(w http.ResponseWriter, r *http.Request) {
	var in struct {
		Author string `json:"author_name"`
	}
	if !readJSON(w, r, &in) {
		return
	}
	c, err := h.store.Update(r.Context(), auth.Subject(r.Context()), chi.URLParam(r, "id"), func(c *lab.Creature) error {
		if c.Share == nil || !c.Share.On { // one that's shared stays so, and its credit can change
			if err := auth.CheckFeature(r.Context(), "community"); err != nil {
				return err
			}
		}
		h.finish(r.Context(), c)
		return c.ShareAs(in.Author)
	})
	reply(w, http.StatusOK, view(c), err)
}

func (h creatures) stopSharing(w http.ResponseWriter, r *http.Request) {
	h.update(w, r, http.StatusOK, func(c *lab.Creature) error { c.StopSharing(); return nil })
}

// shared is a creature as its page shows it to anyone, with what it takes to copy it. It never names the owner.
func (h creatures) shared(w http.ResponseWriter, r *http.Request) {
	c, err := h.readable(r)
	if err == nil && c.Share == nil { // your own, never shared
		err = store.ErrNotFound
	}
	if err != nil {
		reply(w, 0, nil, err)
		return
	}
	v := view(c)
	var copied *lab.Copy
	if c.Listed() && v.Replay == "done" && v.Level != nil {
		it := c.Copy()
		if b, _ := json.Marshal(it); len(b) > maxBody-2<<10 { // it has to fit in the request that makes the copy
			it = lab.Copy{Refused: "it has too many changes"}
		}
		copied = &it
	}
	reply(w, http.StatusOK, struct {
		lab.Summary
		Mine    bool            `json:"mine"`
		Hidden  bool            `json:"hidden"`
		Replay  string          `json:"replay"`
		JSON    json.RawMessage `json:"json"`
		Changed bool            `json:"changed"`
		Credits []lab.Credit    `json:"credits,omitempty"` // those it came with
		Copy    *lab.Copy       `json:"copy,omitempty"`
	}{v.Listing(), c.Owner == auth.Subject(r.Context()), c.Share.Hidden, v.Replay, v.JSON, slices.ContainsFunc(c.Steps, func(s lab.Step) bool { return s.On }), c.Credits, copied}, nil)
}

func (h creatures) report(w http.ResponseWriter, r *http.Request) {
	var in struct {
		Reason string `json:"reason"`
	}
	if !readJSON(w, r, &in) {
		return
	}
	reason, err := lab.ReportReason(in.Reason)
	if err == nil {
		err = h.store.Report(r.Context(), chi.URLParam(r, "id"), reason)
	}
	if err != nil {
		reply(w, 0, nil, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

// reports lists the creatures that were reported or are hidden.
func (h creatures) reports(w http.ResponseWriter, r *http.Request) {
	type reported struct {
		lab.Summary
		Shared  bool           `json:"shared"` // false: its owner stopped sharing it
		Hidden  bool           `json:"hidden"`
		Reports []store.Report `json:"reports"`
	}
	ctx := r.Context()
	all, err := h.store.Reports(ctx)
	if err != nil {
		reply(w, 0, nil, err)
		return
	}
	hidden, err := h.store.Hidden(ctx)
	if err != nil {
		reply(w, 0, nil, err)
		return
	}
	var ids []string
	about := map[string][]store.Report{}
	for _, p := range all {
		if about[p.Creature] == nil {
			ids = append(ids, p.Creature)
		}
		about[p.Creature] = append(about[p.Creature], p)
	}
	for _, s := range hidden {
		if about[s.ID] == nil {
			ids = append(ids, s.ID)
			about[s.ID] = []store.Report{}
		}
	}
	list := []reported{}
	for _, id := range ids {
		// ponytail: one read for each creature on the list; there are few.
		c, err := h.store.Find(ctx, id)
		if errors.Is(err, store.ErrNotFound) { // deleted since the list was read
			continue
		}
		if err != nil {
			reply(w, 0, nil, err)
			return
		}
		list = append(list, reported{c.Listing(), c.Share.On, c.Share.Hidden, about[id]})
	}
	reply(w, http.StatusOK, map[string]any{"creatures": list}, nil)
}

func (h creatures) dismiss(w http.ResponseWriter, r *http.Request) {
	if err := h.store.Dismiss(r.Context(), chi.URLParam(r, "id"), chi.URLParam(r, "report")); err != nil {
		reply(w, 0, nil, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func (h creatures) hide(w http.ResponseWriter, r *http.Request) {
	var in struct {
		Hidden *bool `json:"hidden"`
	}
	if !readJSON(w, r, &in) {
		return
	}
	if in.Hidden == nil {
		reply(w, 0, nil, lab.InvalidError("hidden must be true or false"))
		return
	}
	id := chi.URLParam(r, "id")
	if err := h.store.Hide(r.Context(), id, *in.Hidden); err != nil {
		reply(w, 0, nil, err)
		return
	}
	slog.Info("moderated", "creature", id, "hidden", *in.Hidden, "sub", auth.Subject(r.Context()))
	w.WriteHeader(http.StatusNoContent)
}
