package replay

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"io"
	"mime"
	"mime/multipart"
	"net/http"
	"net/url"
	"strings"
	"time"

	"github.com/521studios/monster-lab/internal/lab"
)

const maxReply = 16 << 20

// Refused is the rules API saying no to a request. Asking again won't help,
// unlike any other error from Rules.
type Refused string

func (r Refused) Error() string { return string(r) }

// Rules is the public pfsrd2 rules API (pfsrd2-data-api).
type Rules struct {
	url  string
	http *http.Client
}

func NewRules(url string) *Rules {
	return &Rules{url: strings.TrimSuffix(url, "/"), http: &http.Client{Timeout: 8 * time.Second}}
}

// Creature gets a published creature.
func (r *Rules) Creature(ctx context.Context, b lab.Base) (json.RawMessage, error) {
	res, err := r.do(ctx, http.MethodGet, "/entries/"+url.PathEscape(b.GameID)+"/full?version="+url.QueryEscape(b.Version), nil)
	if err != nil {
		return nil, err
	}
	defer func() { _ = res.Body.Close() }()
	doc, err := io.ReadAll(io.LimitReader(res.Body, maxReply))
	if err != nil {
		return nil, err
	}
	if !isCreature(doc) {
		return nil, Refused("the base isn't a creature")
	}
	return doc, nil
}

// Apply applies a template step to creature, and returns the result with the
// patches that made it.
func (r *Rules) Apply(ctx context.Context, creature, params json.RawMessage) (after, patches json.RawMessage, err error) {
	var p struct {
		GameID     string          `json:"game_id"`
		Version    string          `json:"version"`
		Selections json.RawMessage `json:"selections"`
	}
	if err := json.Unmarshal(params, &p); err != nil {
		return nil, nil, err
	}
	body, err := json.Marshal(map[string]any{
		"creature": creature, "template_game_id": p.GameID, "template_version": p.Version, "selections": p.Selections,
	})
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
	return after, patches, nil
}

// do sends a request and returns a 200's response, a Refused, or another error.
func (r *Rules) do(ctx context.Context, method, path string, body []byte) (*http.Response, error) {
	req, err := http.NewRequestWithContext(ctx, method, r.url+path, bytes.NewReader(body))
	if err != nil {
		return nil, err
	}
	if body != nil {
		req.Header.Set("Content-Type", "application/json")
		// CloudFront signs requests to the rules API and needs the body's hash.
		sum := sha256.Sum256(body)
		req.Header.Set("X-Amz-Content-Sha256", hex.EncodeToString(sum[:]))
	}
	res, err := r.http.Do(req)
	if err != nil {
		return nil, err
	}
	if res.StatusCode == http.StatusOK {
		return res, nil
	}
	defer func() { _ = res.Body.Close() }()
	var e struct {
		Error string `json:"error"`
	}
	_ = json.NewDecoder(io.LimitReader(res.Body, 4096)).Decode(&e)
	switch res.StatusCode {
	case http.StatusBadRequest, http.StatusNotFound, http.StatusRequestEntityTooLarge, http.StatusUnprocessableEntity:
		if e.Error != "" { // else it isn't the rules API answering
			return nil, Refused(e.Error)
		}
	}
	return nil, fmt.Errorf("rules API: %s %s: %d %s", method, path, res.StatusCode, e.Error)
}

func isCreature(doc []byte) bool {
	var c struct {
		StatBlock map[string]json.RawMessage `json:"stat_block"`
	}
	return json.Unmarshal(doc, &c) == nil && c.StatBlock != nil
}
