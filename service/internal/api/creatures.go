package api

import (
	"encoding/json"
	"errors"
	"io"
	"log/slog"
	"net/http"

	"github.com/521studios/monster-lab/internal/auth"
	"github.com/521studios/monster-lab/internal/lab"
	"github.com/521studios/monster-lab/internal/store"
	"github.com/521studios/monster-lab/internal/ulid"
	"github.com/go-chi/chi/v5"
)

const maxBody = 64 << 10

type creatures struct{ store *store.Store }

func (h creatures) routes(r chi.Router) {
	r.Get("/api/ml/creatures", h.list)
	r.Post("/api/ml/creatures", h.create)
	r.Get("/api/ml/creatures/{id}", h.get)
	r.Patch("/api/ml/creatures/{id}", h.rename)
	r.Delete("/api/ml/creatures/{id}", h.delete)
	r.Post("/api/ml/creatures/{id}/steps", h.addStep)
	r.Patch("/api/ml/creatures/{id}/steps/{step}", h.editStep)
	r.Delete("/api/ml/creatures/{id}/steps/{step}", h.deleteStep)
}

func (h creatures) list(w http.ResponseWriter, r *http.Request) {
	list, err := h.store.List(r.Context(), auth.Subject(r.Context()))
	reply(w, http.StatusOK, map[string]any{"creatures": list}, err)
}

func (h creatures) create(w http.ResponseWriter, r *http.Request) {
	in := struct {
		Name string    `json:"name"`
		Base *lab.Base `json:"base"`
	}{Name: "New creature"}
	if !readJSON(w, r, &in) {
		return
	}
	c, err := lab.New(auth.Subject(r.Context()), in.Name, in.Base)
	if err == nil {
		c, err = h.store.Create(r.Context(), c)
	}
	reply(w, http.StatusCreated, c, err)
}

func (h creatures) get(w http.ResponseWriter, r *http.Request) {
	c, err := h.store.Get(r.Context(), auth.Subject(r.Context()), chi.URLParam(r, "id"))
	reply(w, http.StatusOK, c, err)
}

func (h creatures) rename(w http.ResponseWriter, r *http.Request) {
	var in struct {
		Name string `json:"name"`
	}
	if readJSON(w, r, &in) {
		h.update(w, r, http.StatusOK, func(c *lab.Creature) error { return c.Rename(in.Name) })
	}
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
	c, err := h.store.Update(r.Context(), auth.Subject(r.Context()), chi.URLParam(r, "id"), change)
	reply(w, status, c, err)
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
		writeError(w, http.StatusRequestEntityTooLarge, "too_big", "the request body can be at most 64 KB")
		return false
	}
	writeError(w, http.StatusBadRequest, "invalid_request", "bad request body: "+err.Error())
	return false
}

// reply writes body, or the response err calls for.
func reply(w http.ResponseWriter, status int, body any, err error) {
	var bad lab.InvalidError
	switch {
	case err == nil:
		writeJSON(w, status, body)
	case errors.As(err, &bad):
		writeError(w, http.StatusBadRequest, "invalid_request", bad.Error())
	case errors.Is(err, store.ErrNotFound), errors.Is(err, lab.ErrStepNotFound):
		writeError(w, http.StatusNotFound, "not_found", err.Error())
	case errors.Is(err, lab.ErrStepExists):
		writeError(w, http.StatusConflict, "step_exists", err.Error())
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
