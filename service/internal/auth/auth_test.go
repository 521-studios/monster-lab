package auth

import (
	"context"
	"crypto/rand"
	"crypto/rsa"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/lestrrat-go/jwx/v2/jwa"
	"github.com/lestrrat-go/jwx/v2/jwk"
	"github.com/lestrrat-go/jwx/v2/jwt"
)

// testProvider stands up a fake OIDC provider: a discovery endpoint and a JWKS
// endpoint serving the public half of a freshly generated RSA key, plus a
// signer for minting tokens against it.
type testProvider struct {
	server   *httptest.Server
	issuer   string
	signKey  jwk.Key // private, kid set
	audience string

	down        atomic.Bool   // discovery 503s while set
	stall       chan struct{} // if non-nil, discovery blocks until closed
	discoveries atomic.Int32  // discovery requests served
	refuseKeys  atomic.Int32  // this many key requests get a 429
}

func newTestProvider(t *testing.T) *testProvider {
	t.Helper()
	raw, err := rsa.GenerateKey(rand.Reader, 2048)
	if err != nil {
		t.Fatalf("gen key: %v", err)
	}
	priv, err := jwk.FromRaw(raw)
	if err != nil {
		t.Fatalf("jwk from raw: %v", err)
	}
	_ = priv.Set(jwk.KeyIDKey, "test-key-1")
	_ = priv.Set(jwk.AlgorithmKey, jwa.RS256)
	pub, err := priv.PublicKey()
	if err != nil {
		t.Fatalf("public key: %v", err)
	}
	pubSet := jwk.NewSet()
	_ = pubSet.AddKey(pub)

	tp := &testProvider{signKey: priv, audience: "monster-lab-web-test"}
	mux := http.NewServeMux()
	mux.HandleFunc("/.well-known/openid-configuration", func(w http.ResponseWriter, r *http.Request) {
		tp.discoveries.Add(1)
		if tp.stall != nil {
			select {
			case <-tp.stall:
			case <-r.Context().Done():
				return
			}
		}
		if tp.down.Load() {
			w.WriteHeader(http.StatusServiceUnavailable)
			return
		}
		_ = json.NewEncoder(w).Encode(map[string]string{
			"issuer":   tp.issuer,
			"jwks_uri": tp.issuer + "/oauth/discovery/keys",
		})
	})
	mux.HandleFunc("/oauth/discovery/keys", func(w http.ResponseWriter, r *http.Request) {
		if tp.refuseKeys.Add(-1) >= 0 {
			w.WriteHeader(http.StatusTooManyRequests)
			return
		}
		_ = json.NewEncoder(w).Encode(pubSet)
	})
	tp.server = httptest.NewServer(mux)
	tp.issuer = tp.server.URL
	return tp
}

func (tp *testProvider) close() { tp.server.Close() }

// mint builds and signs a token, applying any per-test overrides.
func (tp *testProvider) mint(t *testing.T, build func(b *jwt.Builder) *jwt.Builder) string {
	t.Helper()
	b := jwt.NewBuilder().
		Issuer(tp.issuer).
		Subject("42").
		Audience([]string{tp.audience}).
		IssuedAt(time.Now()).
		Expiration(time.Now().Add(15 * time.Minute))
	if build != nil {
		b = build(b)
	}
	tok, err := b.Build()
	if err != nil {
		t.Fatalf("build token: %v", err)
	}
	signed, err := jwt.Sign(tok, jwt.WithKey(jwa.RS256, tp.signKey))
	if err != nil {
		t.Fatalf("sign: %v", err)
	}
	return string(signed)
}

func (tp *testProvider) verifier(t *testing.T) *Verifier {
	t.Helper()
	v, err := NewVerifier(context.Background(), Config{
		Issuer:   tp.issuer,
		Audience: tp.audience,
	})
	if err != nil {
		t.Fatalf("NewVerifier: %v", err)
	}
	return v
}

func TestVerify_ValidTokenYieldsSubject(t *testing.T) {
	tp := newTestProvider(t)
	defer tp.close()
	v := tp.verifier(t) // discovers JWKS from the fake issuer, no JWKSURL override

	tok, err := v.Verify(context.Background(), tp.mint(t, nil))
	if err != nil {
		t.Fatalf("expected valid token, got error: %v", err)
	}
	if tok.Subject() != "42" {
		t.Fatalf("subject = %q, want 42", tok.Subject())
	}
}

func TestVerify_RejectsBadCases(t *testing.T) {
	tp := newTestProvider(t)
	defer tp.close()
	v := tp.verifier(t)

	// A token signed by a DIFFERENT key must fail signature verification.
	other := newTestProvider(t)
	defer other.close()
	foreign := other.mint(t, func(b *jwt.Builder) *jwt.Builder { return b.Issuer(tp.issuer) })

	cases := map[string]string{
		"wrong signature": foreign,
		"wrong audience":  tp.mint(t, func(b *jwt.Builder) *jwt.Builder { return b.Audience([]string{"some-other-app"}) }),
		"wrong issuer":    tp.mint(t, func(b *jwt.Builder) *jwt.Builder { return b.Issuer("https://evil.example.com") }),
		"expired":         tp.mint(t, func(b *jwt.Builder) *jwt.Builder { return b.Expiration(time.Now().Add(-1 * time.Hour)) }),
		"ID token":        tp.mint(t, func(b *jwt.Builder) *jwt.Builder { return b.Claim("azp", tp.audience) }),
	}
	for name, raw := range cases {
		if _, err := v.Verify(context.Background(), raw); err == nil {
			t.Errorf("%s: expected rejection, got nil error", name)
		}
	}
}

func TestMiddleware_401WithoutValidToken(t *testing.T) {
	tp := newTestProvider(t)
	defer tp.close()
	v := tp.verifier(t)

	protected := v.Middleware(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		_, _ = w.Write([]byte(Subject(r.Context())))
	}))

	// No token -> 401.
	rec := httptest.NewRecorder()
	protected.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/", nil))
	if rec.Code != http.StatusUnauthorized {
		t.Fatalf("no token: status = %d, want 401", rec.Code)
	}

	// Valid token -> 200 and the subject reaches the handler.
	rec = httptest.NewRecorder()
	req := httptest.NewRequest(http.MethodGet, "/", nil)
	req.Header.Set("Authorization", "Bearer "+tp.mint(t, nil))
	protected.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("valid token: status = %d, want 200", rec.Code)
	}
	if rec.Body.String() != "42" {
		t.Fatalf("handler saw subject %q, want 42", rec.Body.String())
	}
}

// The bearer rides in X-Access-Token behind CloudFront, which overwrites
// Authorization with its own signature.
func TestMiddleware_AcceptsForwardedBearerHeader(t *testing.T) {
	tp := newTestProvider(t)
	defer tp.close()
	v := tp.verifier(t)

	protected := v.Middleware(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		_, _ = w.Write([]byte(Subject(r.Context())))
	}))

	// No Authorization header — token only in X-Access-Token (raw JWT).
	rec := httptest.NewRecorder()
	req := httptest.NewRequest(http.MethodGet, "/", nil)
	req.Header.Set("X-Access-Token", tp.mint(t, nil))
	protected.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("forwarded bearer: status = %d, want 200", rec.Code)
	}
	if rec.Body.String() != "42" {
		t.Fatalf("handler saw subject %q, want 42", rec.Body.String())
	}
}

// TestMiddleware_RejectsInvalidToken guards the fail-open path: a present but
// invalid token must 401 AND must not reach the handler. (Without this, a
// regression that dropped the Verify-error early-return would go uncaught.)
func TestMiddleware_RejectsInvalidToken(t *testing.T) {
	tp := newTestProvider(t)
	defer tp.close()
	v := tp.verifier(t)

	reached := false
	protected := v.Middleware(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		reached = true
	}))

	tokens := map[string]string{
		"garbage":        "not-a-jwt",
		"expired":        tp.mint(t, func(b *jwt.Builder) *jwt.Builder { return b.Expiration(time.Now().Add(-time.Hour)) }),
		"wrong audience": tp.mint(t, func(b *jwt.Builder) *jwt.Builder { return b.Audience([]string{"evil"}) }),
		"ID token":       tp.mint(t, func(b *jwt.Builder) *jwt.Builder { return b.Claim("azp", tp.audience) }),
	}
	for name, token := range tokens {
		reached = false
		rec := httptest.NewRecorder()
		req := httptest.NewRequest(http.MethodGet, "/", nil)
		req.Header.Set("Authorization", "Bearer "+token)
		protected.ServeHTTP(rec, req)
		if rec.Code != http.StatusUnauthorized {
			t.Errorf("%s: status = %d, want 401", name, rec.Code)
		}
		if reached {
			t.Errorf("%s: handler was reached despite an invalid token (fail-open!)", name)
		}
	}
}

// Another app's sign-in works on the routes that only read, and nowhere else.
func TestReadMiddleware(t *testing.T) {
	tp := newTestProvider(t)
	defer tp.close()
	v, err := NewVerifier(context.Background(), Config{
		Issuer: tp.issuer, Audience: tp.audience, ReadAudiences: []string{"reader-web", "other-web"},
		APIAudience: "lab-api", APIScope: "ml",
	})
	if err != nil {
		t.Fatal(err)
	}
	ok := http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { _, _ = w.Write([]byte(Subject(r.Context()))) })
	for aud, want := range map[string][2]int{ // on ReadMiddleware, on Middleware
		tp.audience:  {200, 200},
		"reader-web": {200, 401},
		"other-web":  {200, 401},
		"evil":       {401, 401},
		"lab-api":    {403, 403}, // no scope
	} {
		token := tp.mint(t, func(b *jwt.Builder) *jwt.Builder { return b.Audience([]string{aud}) })
		for i, h := range []http.Handler{v.ReadMiddleware(ok), v.Middleware(ok)} {
			rec, req := httptest.NewRecorder(), httptest.NewRequest(http.MethodGet, "/", nil)
			req.Header.Set("X-Access-Token", token)
			h.ServeHTTP(rec, req)
			if rec.Code != want[i] || (rec.Code == 200 && rec.Body.String() != "42") {
				t.Errorf("%s, handler %d: %d %s, want %d", aud, i, rec.Code, rec.Body, want[i])
			}
		}
	}
}

// An app that's closed to someone refuses its own page's tokens and its API tokens, and no others.
func TestClosedApp(t *testing.T) {
	tp := newTestProvider(t)
	defer tp.close()
	v, err := NewVerifier(context.Background(), Config{
		Issuer: tp.issuer, Audience: tp.audience, ReadAudiences: []string{"reader-web"}, APIAudience: "lab-api", APIScope: "ml", App: "monster-lab",
	})
	if err != nil {
		t.Fatal(err)
	}
	h := AllowAnonymous(v.ReadMiddleware)(http.HandlerFunc(func(http.ResponseWriter, *http.Request) {}))
	for _, c := range []struct {
		aud  string
		apps any
		want int
	}{
		{tp.audience, []string{"account", "monster-lab"}, 200},
		{tp.audience, []string{"account", "monster-lab/community"}, 403},
		{tp.audience, "monster-lab", 403},
		{tp.audience, nil, 403},
		{"lab-api", []string{"monster-lab"}, 200},
		{"lab-api", []string{}, 403},
		{"reader-web", nil, 200},
	} {
		rec, req := httptest.NewRecorder(), httptest.NewRequest(http.MethodGet, "/", nil)
		req.Header.Set("X-Access-Token", tp.mint(t, func(b *jwt.Builder) *jwt.Builder {
			if c.apps != nil {
				b = b.Claim("apps", c.apps)
			}
			return b.Audience([]string{c.aud}).Claim("scope", "ml.read")
		}))
		h.ServeHTTP(rec, req)
		if rec.Code != c.want || (c.want == 403) != strings.Contains(rec.Body.String(), `"error":"not_open"`) {
			t.Errorf("%s with %v: %d %s, want %d", c.aud, c.apps, rec.Code, rec.Body, c.want)
		}
	}
	rec := httptest.NewRecorder()
	if h.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/", nil)); rec.Code != 200 {
		t.Errorf("with no token: %d", rec.Code)
	}
}

// A feature that's closed to someone is refused to the tokens that the app itself is, and to no others.
func TestCheckFeature(t *testing.T) {
	tp := newTestProvider(t)
	defer tp.close()
	v, err := NewVerifier(context.Background(), Config{
		Issuer: tp.issuer, Audience: tp.audience, ReadAudiences: []string{"reader-web"}, APIAudience: "lab-api", APIScope: "ml", App: "monster-lab",
		ServiceAudience: "lab-svc", ServiceScope: "ml.read",
	})
	if err != nil {
		t.Fatal(err)
	}
	h := AllowAnonymous(v.ReadMiddleware)(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var closed NotOpenError
		if errors.As(CheckFeature(r.Context(), "community"), &closed) {
			WriteNotOpen(w, closed)
		}
	}))
	const refused = `{"app":"monster-lab","error":"not_open","error_description":"this isn't open to your account","feature":"community"}`
	for _, c := range []struct {
		name, header, aud string
		apps              []string
		want              int
	}{
		{"listed", "X-Access-Token", tp.audience, []string{"monster-lab", "monster-lab/community"}, 200},
		{"another feature", "X-Access-Token", tp.audience, []string{"monster-lab", "monster-lab/scratch"}, 403},
		{"another app's", "X-Access-Token", tp.audience, []string{"monster-lab", "encounter-builder/community"}, 403},
		{"an API token, listed", "X-Access-Token", "lab-api", []string{"monster-lab", "monster-lab/community"}, 200},
		{"an API token", "X-Access-Token", "lab-api", []string{"monster-lab"}, 403},
		{"another app's page", "X-Access-Token", "reader-web", nil, 200},
		{"another service", ServiceTokenHeader, "lab-svc", nil, 200},
		{"no token", "", "", nil, 200},
	} {
		rec, req := httptest.NewRecorder(), httptest.NewRequest(http.MethodGet, "/", nil)
		if c.header == ServiceTokenHeader {
			req = httptest.NewRequest(http.MethodGet, "/?on_behalf_of=ann", nil)
		}
		if c.header != "" {
			req.Header.Set(c.header, tp.mint(t, func(b *jwt.Builder) *jwt.Builder {
				return b.Audience([]string{c.aud}).Claim("scope", "ml.read").Claim("apps", c.apps).Expiration(time.Now().Add(time.Minute))
			}))
		}
		h.ServeHTTP(rec, req)
		if rec.Code != c.want || (c.want == 403) != (strings.TrimSpace(rec.Body.String()) == refused) {
			t.Errorf("%s: %d %s, want %d", c.name, rec.Code, rec.Body, c.want)
		}
	}
}

// Without a token a request goes through as nobody. A bad token never does.
func TestAllowAnonymous(t *testing.T) {
	tp := newTestProvider(t)
	defer tp.close()
	who := http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		_, _ = fmt.Fprintf(w, "%q admin=%v", Subject(r.Context()), Admin(r.Context()))
	})
	h := AllowAnonymous(tp.verifier(t).Middleware)(who)
	roles := func(roles []string, act bool) string {
		return tp.mint(t, func(b *jwt.Builder) *jwt.Builder {
			if act {
				b = b.Claim("act", map[string]any{"sub": "1"})
			}
			return b.Claim("roles", roles)
		})
	}
	for name, c := range map[string]struct {
		header, token, want string
		code                int
	}{
		"no token":              {"", "", `"" admin=false`, 200},
		"a user":                {"X-Access-Token", tp.mint(t, nil), `"42" admin=false`, 200},
		"another role":          {"X-Access-Token", roles([]string{"impersonator"}, false), `"42" admin=false`, 200},
		"an admin":              {"X-Access-Token", roles([]string{"impersonator", "admin"}, false), `"42" admin=true`, 200},
		"impersonating":         {"X-Access-Token", roles([]string{"admin"}, true), `"42" admin=false`, 200},
		"a bad token":           {"X-Access-Token", "junk", "invalid_token", 401},
		"a bad bearer":          {"Authorization", "Bearer junk", "invalid_token", 401},
		"a refused kind of one": {ServiceTokenHeader, "junk", "invalid_token", 401},
	} {
		rec, req := httptest.NewRecorder(), httptest.NewRequest(http.MethodGet, "/", nil)
		if c.header != "" {
			req.Header.Set(c.header, c.token)
		}
		h.ServeHTTP(rec, req)
		if rec.Code != c.code || !strings.Contains(rec.Body.String(), c.want) {
			t.Errorf("%s: %d %s", name, rec.Code, rec.Body)
		}
	}
	// A service's token doesn't make its user an admin.
	tok, _ := jwt.NewBuilder().Subject("lets-roll").Claim("roles", []any{"admin"}).Build()
	if Admin(WithSubject(WithToken(context.Background(), tok), "42")) {
		t.Error("a service passed for an admin")
	}
}

// A service reads for the user it names, on the routes that only read. A user can't
// name anyone, and a service token gets in nowhere else.
func TestReadMiddleware_ServiceTokens(t *testing.T) {
	tp := newTestProvider(t)
	defer tp.close()
	cfg := Config{Issuer: tp.issuer, Audience: tp.audience, ReadAudiences: []string{"reader-web"}, APIAudience: "lab-api", APIScope: "ml"}
	off, err := NewVerifier(context.Background(), cfg)
	if err != nil {
		t.Fatal(err)
	}
	cfg.ServiceAudience = "lab-svc"
	if _, err := NewVerifier(context.Background(), cfg); err == nil {
		t.Error("a service audience without a scope must be refused")
	}
	cfg.ServiceScope = "ml:read"
	v, err := NewVerifier(context.Background(), cfg)
	if err != nil {
		t.Fatal(err)
	}
	mint := func(aud, scope string, life time.Duration) string {
		return tp.mint(t, func(b *jwt.Builder) *jwt.Builder {
			return b.Subject("lets-roll").Audience([]string{aud}).Claim("scope", scope).Expiration(time.Now().Add(life))
		})
	}
	good := mint("lab-svc", "ml:read", 5*time.Minute)
	spa, pat := mint(tp.audience, "", time.Hour), mint("lab-api", "ml.read", time.Hour)
	who := http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { _, _ = w.Write([]byte(Subject(r.Context()))) })
	const svc, user = ServiceTokenHeader, "X-Access-Token"
	for name, c := range map[string]struct {
		h       http.Handler
		headers map[string]string
		query   string
		code    int
		want    string // the user it reads for, or part of the error
	}{
		"for a user":                    {v.ReadMiddleware(who), map[string]string{svc: good}, "?on_behalf_of=ann", 200, "ann"},
		"5 minutes by a fast clock":     {v.ReadMiddleware(who), map[string]string{svc: mint("lab-svc", "ml:read", 5*time.Minute+20*time.Second)}, "?on_behalf_of=ann", 200, "ann"},
		"for nobody":                    {v.ReadMiddleware(who), map[string]string{svc: good}, "", 400, "invalid_request"},
		"for a blank":                   {v.ReadMiddleware(who), map[string]string{svc: good}, "?on_behalf_of=+", 400, "invalid_request"},
		"for two users":                 {v.ReadMiddleware(who), map[string]string{svc: good}, "?on_behalf_of=ann&on_behalf_of=bob", 400, "invalid_request"},
		"without the scope":             {v.ReadMiddleware(who), map[string]string{svc: mint("lab-svc", "ml.read ml:write", 5*time.Minute)}, "?on_behalf_of=ann", 403, `"scope":"ml:read"`},
		"another service's":             {v.ReadMiddleware(who), map[string]string{svc: mint("dice-svc", "ml:read", 5*time.Minute)}, "?on_behalf_of=ann", 401, "invalid_token"},
		"living too long":               {v.ReadMiddleware(who), map[string]string{svc: mint("lab-svc", "ml:read", 6*time.Minute)}, "?on_behalf_of=ann", 401, "invalid_token"},
		"expired":                       {v.ReadMiddleware(who), map[string]string{svc: mint("lab-svc", "ml:read", -time.Hour)}, "?on_behalf_of=ann", 401, "invalid_token"},
		"a user's token as a service's": {v.ReadMiddleware(who), map[string]string{svc: spa}, "?on_behalf_of=ann", 401, "invalid_token"},
		"another app's ID token": {v.ReadMiddleware(who), map[string]string{user: tp.mint(t, func(b *jwt.Builder) *jwt.Builder {
			return b.Audience([]string{"reader-web"}).Claim("azp", "reader-web")
		})}, "", 401, "invalid_token"},
		"a service's token as a user's":  {v.ReadMiddleware(who), map[string]string{user: good}, "?on_behalf_of=ann", 401, "invalid_token"},
		"both tokens":                    {v.ReadMiddleware(who), map[string]string{svc: good, user: spa}, "?on_behalf_of=ann", 401, "invalid_token"},
		"both tokens, as a bearer":       {v.ReadMiddleware(who), map[string]string{svc: good, "Authorization": "Bearer " + spa}, "?on_behalf_of=ann", 401, "invalid_token"},
		"not configured":                 {off.ReadMiddleware(who), map[string]string{svc: good}, "?on_behalf_of=ann", 401, "invalid_token"},
		"on another route":               {v.Middleware(who), map[string]string{svc: good}, "?on_behalf_of=ann", 401, "invalid_token"},
		"on another route, as a user's":  {v.Middleware(who), map[string]string{user: good}, "?on_behalf_of=ann", 401, "invalid_token"},
		"a user naming someone":          {v.ReadMiddleware(who), map[string]string{user: spa}, "?on_behalf_of=ann", 400, "invalid_request"},
		"an API token naming someone":    {v.ReadMiddleware(who), map[string]string{user: pat}, "?on_behalf_of=ann", 400, "invalid_request"},
		"another app naming someone":     {v.ReadMiddleware(who), map[string]string{user: mint("reader-web", "", time.Hour)}, "?on_behalf_of=ann", 400, "invalid_request"},
		"a user naming someone, writing": {v.Middleware(who), map[string]string{user: spa}, "?on_behalf_of=ann", 400, "invalid_request"},
	} {
		rec, req := httptest.NewRecorder(), httptest.NewRequest(http.MethodGet, "/"+c.query, nil)
		for k, h := range c.headers {
			req.Header.Set(k, h)
		}
		c.h.ServeHTTP(rec, req)
		if body := rec.Body.String(); rec.Code != c.code || (c.code == 200 && body != c.want) || !strings.Contains(body, c.want) {
			t.Errorf("%s: %d %s, want %d %s", name, rec.Code, body, c.code, c.want)
		}
	}
}

// TestVerify_RejectsAlgNone covers the classic alg=none JWT bypass vector.
func TestVerify_RejectsAlgNone(t *testing.T) {
	tp := newTestProvider(t)
	defer tp.close()
	v := tp.verifier(t)

	header := base64.RawURLEncoding.EncodeToString([]byte(`{"alg":"none","typ":"JWT"}`))
	payload, _ := json.Marshal(map[string]any{
		"sub": "42", "iss": tp.issuer, "aud": tp.audience, "exp": time.Now().Add(time.Hour).Unix(),
	})
	none := header + "." + base64.RawURLEncoding.EncodeToString(payload) + "."
	if _, err := v.Verify(context.Background(), none); err == nil {
		t.Fatal("alg=none token was accepted")
	}
}

// TestVerify_RejectsUnknownKid: a token whose kid isn't in the JWKS is rejected
// (key not found), distinct from the same-kid wrong-signature case.
func TestVerify_RejectsUnknownKid(t *testing.T) {
	tp := newTestProvider(t)
	defer tp.close()
	v := tp.verifier(t)

	raw, _ := rsa.GenerateKey(rand.Reader, 2048)
	k, _ := jwk.FromRaw(raw)
	_ = k.Set(jwk.KeyIDKey, "unknown-kid")
	_ = k.Set(jwk.AlgorithmKey, jwa.RS256)
	tok, _ := jwt.NewBuilder().Issuer(tp.issuer).Subject("42").
		Audience([]string{tp.audience}).Expiration(time.Now().Add(time.Hour)).Build()
	signed, _ := jwt.Sign(tok, jwt.WithKey(jwa.RS256, k))
	if _, err := v.Verify(context.Background(), string(signed)); err == nil {
		t.Fatal("token with an unknown kid was accepted")
	}
}

// TestVerify_RejectsMissingAudience: when an audience is required, a token with
// no aud claim at all must be rejected (absence, not just mismatch).
func TestVerify_RejectsMissingAudience(t *testing.T) {
	tp := newTestProvider(t)
	defer tp.close()
	v := tp.verifier(t) // audience = monster-lab-web-test

	tok, _ := jwt.NewBuilder().Issuer(tp.issuer).Subject("42").
		Expiration(time.Now().Add(time.Hour)).Build() // no Audience()
	signed, _ := jwt.Sign(tok, jwt.WithKey(jwa.RS256, tp.signKey))
	if _, err := v.Verify(context.Background(), string(signed)); err == nil {
		t.Fatal("token with no audience claim was accepted despite a required audience")
	}
}

func TestNewVerifier_NonFatalWhenDiscoveryUnreachable(t *testing.T) {
	v, err := NewVerifier(context.Background(), Config{Issuer: "http://127.0.0.1:1"})
	if err != nil {
		t.Fatalf("NewVerifier must tolerate an unreachable provider at startup: %v", err)
	}
	if _, err := v.Verify(context.Background(), "x.y.z"); err == nil {
		t.Fatal("Verify should error while the provider is unreachable")
	}
}

func TestNewVerifier_RecoversAfterStartupDiscoveryDown(t *testing.T) {
	tp := newTestProvider(t)
	defer tp.close()
	tp.down.Store(true)
	v := tp.verifier(t)

	tp.down.Store(false)
	got, err := v.Verify(context.Background(), tp.mint(t, nil))
	if err != nil {
		t.Fatalf("Verify after provider recovery: %v", err)
	}
	if got.Subject() != "42" {
		t.Fatalf("subject = %q, want 42", got.Subject())
	}
}

// jwje: one refused key fetch at startup used to 401 every request after it.
func TestMiddleware_KeyFetchRefused(t *testing.T) {
	for _, c := range []struct {
		name   string
		refuse int32
		want   int
		body   string
	}{
		{"at startup and once more", 2, http.StatusOK, ""},
		{"every time", 1000, http.StatusServiceUnavailable, "temporarily_unavailable"},
	} {
		t.Run(c.name, func(t *testing.T) {
			tp := newTestProvider(t)
			defer tp.close()
			tp.refuseKeys.Store(c.refuse)
			h := tp.verifier(t).Middleware(http.HandlerFunc(func(http.ResponseWriter, *http.Request) {}))
			req := httptest.NewRequest(http.MethodGet, "/", nil)
			req.Header.Set("X-Access-Token", tp.mint(t, nil))
			rec := httptest.NewRecorder()
			h.ServeHTTP(rec, req)
			if rec.Code != c.want || !strings.Contains(rec.Body.String(), c.body) {
				t.Fatalf("got %d %s, want %d %q", rec.Code, rec.Body, c.want, c.body)
			}
			// Once it has keys it keeps them.
			tp.refuseKeys.Store(1000)
			rec = httptest.NewRecorder()
			h.ServeHTTP(rec, req)
			if rec.Code != c.want {
				t.Fatalf("second request: got %d, want %d", rec.Code, c.want)
			}
		})
	}
}

// A provider that accepts the connection and never answers. The caller's ctx has no
// deadline, as in the cache's background refresh, so only the client's timeout ends it.
func TestHungProviderTimesOut(t *testing.T) {
	stall := make(chan struct{})
	srv := httptest.NewServer(http.HandlerFunc(func(http.ResponseWriter, *http.Request) { <-stall }))
	defer srv.Close()
	defer close(stall)
	done := make(chan error, 1)
	go func() {
		v, err := NewVerifier(context.Background(), Config{Issuer: srv.URL, JWKSURL: srv.URL})
		if err == nil {
			if _, err := v.Verify(context.Background(), "x"); !errors.Is(err, errNoKeys) {
				t.Errorf("want errNoKeys, got %v", err)
			}
		}
		done <- err
	}()
	select {
	case err := <-done:
		if err != nil {
			t.Fatal(err)
		}
	case <-time.After(fetchTimeout + 7*time.Second):
		t.Fatal("the key fetch has no timeout, or the wait for keys no cap")
	}
}

func TestVerify_ConcurrentFirstUseDiscoversOnce(t *testing.T) {
	tp := newTestProvider(t)
	defer tp.close()
	tp.down.Store(true)
	v := tp.verifier(t)
	tp.discoveries.Store(0)
	tp.down.Store(false)

	tok := tp.mint(t, nil)
	var wg sync.WaitGroup
	errs := make(chan error, 8)
	for range 8 {
		wg.Add(1)
		go func() {
			defer wg.Done()
			_, err := v.Verify(context.Background(), tok)
			errs <- err
		}()
	}
	wg.Wait()
	close(errs)
	for err := range errs {
		if err != nil {
			t.Fatalf("Verify: %v", err)
		}
	}
	if n := tp.discoveries.Load(); n != 1 {
		t.Fatalf("discovery ran %d times, want 1", n)
	}
}

// A request queued behind a hung discovery must give up on its own deadline,
// not wait out the holder's fetch.
func TestVerify_WaiterHonoursOwnContext(t *testing.T) {
	tp := newTestProvider(t)
	defer tp.close()
	tp.down.Store(true)
	v := tp.verifier(t)
	tp.discoveries.Store(0)
	tp.stall = make(chan struct{})
	defer close(tp.stall)

	go func() { _, _ = v.Verify(context.Background(), "x.y.z") }() // holds the slot
	for tp.discoveries.Load() == 0 {
		time.Sleep(time.Millisecond)
	}

	ctx, cancel := context.WithTimeout(context.Background(), 50*time.Millisecond)
	defer cancel()
	start := time.Now()
	if _, err := v.Verify(ctx, "x.y.z"); !errors.Is(err, context.DeadlineExceeded) {
		t.Fatalf("Verify err = %v, want context.DeadlineExceeded", err)
	}
	if d := time.Since(start); d > time.Second {
		t.Fatalf("waiter took %v; it should give up on its own 50ms ctx", d)
	}
}

func TestNewVerifier_JWKSURLSkipsDiscovery(t *testing.T) {
	tp := newTestProvider(t)
	defer tp.close()
	v, err := NewVerifier(context.Background(), Config{
		Issuer:   tp.issuer,
		Audience: tp.audience,
		JWKSURL:  tp.issuer + "/oauth/discovery/keys",
	})
	if err != nil {
		t.Fatalf("NewVerifier: %v", err)
	}
	if _, err := v.Verify(context.Background(), tp.mint(t, nil)); err != nil {
		t.Fatalf("Verify: %v", err)
	}
	if n := tp.discoveries.Load(); n != 0 {
		t.Fatalf("discovery ran %d times with JWKSURL set, want 0", n)
	}
}

// TestLiveProvider_JWKSLoads proves the seam against the REAL auth-service OIDC
// provider: discovery + JWKS actually fetch and parse. Opt-in (needs network)
// via OIDC_ISSUER, so CI stays hermetic; run locally with e.g.
//
//	OIDC_ISSUER=https://auth.staging.521studios.com go test ./internal/auth -run Live
func TestLiveProvider_JWKSLoads(t *testing.T) {
	issuer := os.Getenv("OIDC_ISSUER")
	if issuer == "" {
		t.Skip("set OIDC_ISSUER to run the live-provider check")
	}
	ctx, cancel := context.WithTimeout(context.Background(), 20*time.Second)
	defer cancel()
	if _, err := NewVerifier(ctx, Config{Issuer: issuer, Audience: ""}); err != nil {
		t.Fatalf("live provider %s: %v", issuer, err)
	}
}

// we5k.2.6: service tokens (client credentials) from X-Service-Token only, with
// the service aud, the route's scope, and a <=5 min lifetime.
func TestMiddleware_APIAudienceIsScopeChecked(t *testing.T) {
	tp := newTestProvider(t)
	defer tp.close()
	const apiAud = "monster-lab-test-api"
	v, err := NewVerifier(context.Background(), Config{Issuer: tp.issuer, Audience: tp.audience, APIAudience: apiAud, APIScope: "ml"})
	if err != nil {
		t.Fatal(err)
	}
	h := v.Middleware(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if Subject(r.Context()) != "42" {
			t.Errorf("subject = %q", Subject(r.Context()))
		}
		w.WriteHeader(http.StatusNoContent)
	}))
	api := func(scope string) string {
		return tp.mint(t, func(b *jwt.Builder) *jwt.Builder {
			return b.Audience([]string{apiAud}).Claim("scope", scope)
		})
	}
	spa := tp.mint(t, nil)
	other := tp.mint(t, func(b *jwt.Builder) *jwt.Builder { return b.Audience([]string{"monster-lab-test-svc"}) })
	cases := []struct {
		name, method, token string
		want                int
	}{
		{"SPA token reads", http.MethodGet, spa, http.StatusNoContent},
		{"SPA token writes, no scope check", http.MethodPut, spa, http.StatusNoContent},
		{"read token reads", http.MethodGet, api("ml.read"), http.StatusNoContent},
		{"read token can't write", http.MethodPost, api("ml.read"), http.StatusForbidden},
		{"write token reads", http.MethodGet, api("ml.write"), http.StatusNoContent},
		{"write token deletes", http.MethodDelete, api("ml.write"), http.StatusNoContent},
		{"no scope", http.MethodGet, api(""), http.StatusForbidden},
		{"another app's scope", http.MethodGet, api("pt.read pt.write"), http.StatusForbidden},
		{"scope prefix is not the scope", http.MethodGet, api("ml.reader"), http.StatusForbidden},
		{"service audience", http.MethodGet, other, http.StatusUnauthorized},
	}
	for _, c := range cases {
		req := httptest.NewRequest(c.method, "/x", nil)
		req.Header.Set("X-Access-Token", c.token)
		rec := httptest.NewRecorder()
		h.ServeHTTP(rec, req)
		if rec.Code != c.want {
			t.Errorf("%s: %d, want %d (%s)", c.name, rec.Code, c.want, rec.Body)
		}
		if c.want == http.StatusForbidden && !strings.Contains(rec.Header().Get("WWW-Authenticate"), "insufficient_scope") {
			t.Errorf("%s: WWW-Authenticate = %q", c.name, rec.Header().Get("WWW-Authenticate"))
		}
		// The body is the contract (zf78): the RFC 6750 code, and the scope on a 403.
		if c.want == http.StatusForbidden || c.want == http.StatusUnauthorized {
			var body map[string]string
			_ = json.Unmarshal(rec.Body.Bytes(), &body)
			code, scope := "invalid_token", ""
			if c.want == http.StatusForbidden {
				code, scope = "insufficient_scope", "ml.read"
				if c.method != http.MethodGet {
					scope = "ml.write"
				}
			}
			if body["error"] != code || body["error_description"] == "" || body["scope"] != scope {
				t.Errorf("%s: body = %v", c.name, body)
			}
		}
	}
	// No SPA audience configured (local dev): another app's API or service token
	// still doesn't pass as an unscoped user token.
	open, err := NewVerifier(context.Background(), Config{Issuer: tp.issuer, APIAudience: apiAud, APIScope: "ml"})
	if err != nil {
		t.Fatal(err)
	}
	oh := open.Middleware(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) { w.WriteHeader(http.StatusNoContent) }))
	for tokName, c := range map[string]struct {
		token string
		want  int
	}{
		"any SPA aud":   {spa, http.StatusNoContent},
		"own API token": {api("ml.read"), http.StatusNoContent},
		"another app's API token": {tp.mint(t, func(b *jwt.Builder) *jwt.Builder {
			return b.Audience([]string{"party-treasure-test-api"}).Claim("scope", "pt.read")
		}), http.StatusUnauthorized},
		"a service token": {other, http.StatusUnauthorized},
	} {
		req := httptest.NewRequest(http.MethodGet, "/x", nil)
		req.Header.Set("X-Access-Token", c.token)
		rec := httptest.NewRecorder()
		oh.ServeHTTP(rec, req)
		if rec.Code != c.want {
			t.Errorf("no SPA audience, %s: %d, want %d", tokName, rec.Code, c.want)
		}
	}
	if _, err := NewVerifier(context.Background(), Config{Issuer: tp.issuer, APIAudience: apiAud}); err == nil {
		t.Error("an API audience without a scope prefix must be refused")
	}
}

func TestActor(t *testing.T) {
	tp := newTestProvider(t)
	defer tp.close()
	v := tp.verifier(t)
	for name, c := range map[string]struct {
		act  any
		want string
	}{"impersonated": {map[string]any{"sub": "7"}, "7"}, "own": {nil, ""}, "junk": {"7", ""}} {
		raw := tp.mint(t, func(b *jwt.Builder) *jwt.Builder {
			if c.act != nil {
				b = b.Claim("act", c.act)
			}
			return b
		})
		tok, err := v.Verify(context.Background(), raw)
		if err != nil {
			t.Fatalf("%s: verify: %v", name, err)
		}
		if got := Actor(tok); got != c.want {
			t.Errorf("%s: Actor = %q, want %q", name, got, c.want)
		}
	}
}

// jwx accepts a token with no exp claim as never expiring, so the verifier
// must require one.
func TestVerify_RejectsNoExpiry(t *testing.T) {
	tp := newTestProvider(t)
	defer tp.close()
	tok, err := jwt.NewBuilder().Issuer(tp.issuer).Subject("42").Audience([]string{tp.audience}).IssuedAt(time.Now()).Build()
	if err != nil {
		t.Fatal(err)
	}
	signed, err := jwt.Sign(tok, jwt.WithKey(jwa.RS256, tp.signKey))
	if err != nil {
		t.Fatal(err)
	}
	if _, err := tp.verifier(t).Verify(context.Background(), string(signed)); err == nil {
		t.Fatal("accepted a token with no exp")
	}
}

// A provider that hangs (rather than refusing) must not hold startup past ctx.
func TestNewVerifier_NonFatalWhenDiscoveryHangs(t *testing.T) {
	tp := newTestProvider(t)
	tp.stall = make(chan struct{})
	defer tp.close()
	defer close(tp.stall)
	ctx, cancel := context.WithTimeout(context.Background(), 100*time.Millisecond)
	defer cancel()
	start := time.Now()
	if _, err := NewVerifier(ctx, Config{Issuer: tp.issuer, Audience: tp.audience}); err != nil {
		t.Fatalf("startup failed: %v", err)
	}
	if d := time.Since(start); d > 2*time.Second {
		t.Fatalf("startup took %v", d)
	}
}
