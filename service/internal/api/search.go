package api

import (
	"errors"
	"log/slog"
	"math"
	"net/http"
	"net/url"
	"slices"
	"strconv"
	"strings"

	"github.com/521studios/monster-lab/internal/auth"
	"github.com/521studios/monster-lab/internal/lab"
	"github.com/521studios/monster-lab/internal/store"
)

const (
	pageSize = 50
	maxPage  = 100
)

// search finds creatures another app can show, last changed first: those with a
// finished block for /ref to return.
func (h creatures) search(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query()
	low, high, limit, offset := math.MinInt, math.MaxInt, pageSize, 0
	for name, n := range map[string]*int{"level_min": &low, "level_max": &high, "limit": &limit, "offset": &offset} {
		if err := number(q, name, n); err != nil {
			reply(w, 0, nil, err)
			return
		}
	}
	switch {
	case !slices.Contains([]string{"", "mine", "community"}, q.Get("scope")):
		reply(w, 0, nil, lab.InvalidError("scope must be mine or community"))
		return
	case limit < 1 || limit > maxPage || offset < 0:
		reply(w, 0, nil, lab.InvalidError("limit must be 1 to "+strconv.Itoa(maxPage)+", and offset 0 or more"))
		return
	}
	ctx, sub := r.Context(), auth.Subject(r.Context())
	// ponytail: reads the whole list and filters it here; an index when lists reach thousands.
	var list []lab.Summary
	var err error
	switch {
	case q.Get("scope") == "community":
		list, err = h.store.Community(ctx)
	case sub == "":
		err = errSignIn
	default:
		list, err = h.store.List(ctx, sub)
	}
	if err != nil {
		reply(w, 0, nil, err)
		return
	}
	words := strings.Fields(strings.ToLower(q.Get("q")))
	found := []lab.Summary{}
	for _, s := range list {
		if s.Behind { // saved before rows held the level: writing it again fills it in
			c, err := h.store.Get(ctx, sub, s.ID)
			if errors.Is(err, store.ErrNotFound) { // deleted just now
				continue
			}
			if err != nil {
				reply(w, 0, nil, err)
				return
			}
			s = c.Summary()
			if _, err := h.store.Refresh(ctx, sub, s.ID, func(*lab.Creature) error { return nil }); err != nil {
				slog.Error("search: filling in a list row", "creature", s.ID, "err", err) // the next search tries again
			}
		}
		if s.Base != nil && s.Level != nil && *s.Level >= low && *s.Level <= high && hasAll(strings.ToLower(s.Name), words) {
			found = append(found, s)
		}
	}
	total := len(found)
	found = found[min(offset, total):]
	found = found[:min(limit, len(found))]
	reply(w, http.StatusOK, map[string]any{"creatures": found, "total": total}, nil)
}

func hasAll(name string, words []string) bool {
	for _, w := range words {
		if !strings.Contains(name, w) {
			return false
		}
	}
	return true
}

// number reads a whole number into n, which keeps its value if there is none.
func number(q url.Values, name string, n *int) error {
	v := q.Get(name)
	if v == "" {
		return nil
	}
	i, err := strconv.Atoi(v)
	if err != nil {
		return lab.InvalidError(name + " must be a whole number")
	}
	*n = i
	return nil
}
