// Package auth verifies the RS256 bearer access tokens minted by auth-service.
// Copied from encounter-builder-api's internal/auth without its service-token and
// token-forwarding parts, which Monster Lab doesn't need. It is app-level authorization on top of the Function URL's
// AWS_IAM/CloudFront-OAC network gate: the JWT proves *which user* is calling.
//
// The signing keys are fetched from the provider's JWKS (discovered from its
// issuer's /.well-known/openid-configuration) and cached with periodic refresh,
// so key rotation is picked up without a redeploy and verification is offline
// on the request path.
package auth

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"slices"
	"strings"
	"time"

	"github.com/lestrrat-go/jwx/v2/jwk"
	"github.com/lestrrat-go/jwx/v2/jwt"
)

type ctxKey string

const (
	subjectKey ctxKey = "oidc.subject"
	tokenKey   ctxKey = "oidc.token"
)

// Config configures a Verifier.
type Config struct {
	// Issuer is the OIDC issuer, e.g. https://auth.staging.521studios.com.
	// It is both the discovery base and the expected `iss` claim.
	Issuer string
	// Audience, when non-empty, is the required `aud` claim (the SPA client_id,
	// e.g. monster-lab-web-staging). Empty accepts any audience.
	Audience string
	// ReadAudiences are also accepted by ReadMiddleware: the client ids of the
	// other apps that show creatures (521-architect lab-creatures-elsewhere.md §3).
	ReadAudiences []string
	// APIAudience, when non-empty, is also accepted as `aud`: a token minted
	// from a user's API token (PAT), e.g. monster-lab-staging-api
	// (public-api.md). Such a token is scope-checked; see APIScope.
	APIAudience string
	// APIScope prefixes the scopes an APIAudience token must carry: GET and
	// HEAD need <APIScope>.read or <APIScope>.write, anything else
	// <APIScope>.write. SPA tokens (Audience) aren't scope-checked.
	APIScope string
	// JWKSURL overrides discovery (mainly for tests). Empty = discover from Issuer.
	JWKSURL string
	// HTTPClient is used for discovery + JWKS fetch. nil = http.DefaultClient.
	HTTPClient *http.Client
}

// Verifier validates bearer tokens against a cached JWKS. jwksURL is resolved
// via OIDC discovery and may be empty until the first authed request if the
// provider was unreachable at startup (see NewVerifier).
//
// sem is a 1-slot channel: holding the slot is what owns jwksURL. A channel, not
// a Mutex, so a request queued behind a slow discovery gives up on its OWN ctx
// rather than waiting out the holder's fetch (and sync.Once can't retry).
type Verifier struct {
	issuer      string
	audience    string
	readers     []string
	apiAudience string
	apiScope    string
	httpClient  *http.Client
	cache       *jwk.Cache
	sem         chan struct{}
	jwksURL     string
}

// NewVerifier returns a Verifier for the issuer. With Config.JWKSURL set it
// registers that URL directly (tests); otherwise it discovers the JWKS from the
// issuer.
//
// OIDC discovery is NOT a fatal startup dependency: a transient provider outage
// would otherwise crash every
// Lambda cold start into a 502 at the edge. A startup discovery failure is
// logged and deferred to the first authed request, which retries; the public
// routes never touch the provider. JWKS
// warming is likewise best-effort.
func NewVerifier(ctx context.Context, cfg Config) (*Verifier, error) {
	if cfg.Issuer == "" {
		return nil, errors.New("auth: Issuer is required")
	}
	if cfg.APIAudience != "" && cfg.APIScope == "" {
		return nil, errors.New("auth: APIAudience needs an APIScope")
	}
	if cfg.Audience == "" {
		slog.Warn("auth: no Audience configured — access tokens for any client will be accepted")
	}
	httpClient := cfg.HTTPClient
	if httpClient == nil {
		httpClient = http.DefaultClient
	}
	// The JWKS cache's background refresh goroutine lives for the ctx passed to
	// NewCache. Callers hand us a short startup-timeout ctx, which would kill that
	// goroutine ~30s after boot and freeze key rotation — so detach it (keep
	// values, drop the deadline). The passed ctx still bounds the startup fetches.
	v := &Verifier{
		issuer:      cfg.Issuer,
		audience:    cfg.Audience,
		readers:     cfg.ReadAudiences,
		apiAudience: cfg.APIAudience,
		apiScope:    cfg.APIScope,
		httpClient:  httpClient,
		cache:       jwk.NewCache(context.WithoutCancel(ctx)),
		sem:         make(chan struct{}, 1),
	}

	var err error
	jwksURL := cfg.JWKSURL
	if jwksURL != "" {
		if err := v.register(jwksURL); err != nil {
			return nil, err
		}
	} else if jwksURL, err = v.resolve(ctx); err != nil {
		slog.Warn("auth: OIDC discovery failed at startup; will retry on first authed request",
			"issuer", cfg.Issuer, "err", err)
	}

	// Best-effort warm when the jwks url is known, so a healthy boot serves the
	// first authed request without a fetch stall. A blip is fine — the first
	// authed request triggers the fetch; a persistent failure is a 401 there.
	if jwksURL != "" {
		if _, err := v.cache.Refresh(ctx, jwksURL); err != nil {
			slog.Warn("auth: initial JWKS fetch failed; will retry on first request",
				"jwks", jwksURL, "err", err)
		}
	}

	return v, nil
}

// register adds jwksURL to the cache and records it. The caller holds v.sem
// (resolve) or runs at init before the Verifier is shared.
func (v *Verifier) register(jwksURL string) error {
	if err := v.cache.Register(jwksURL,
		jwk.WithHTTPClient(v.httpClient),
		jwk.WithMinRefreshInterval(15*time.Minute),
	); err != nil {
		return fmt.Errorf("auth: register jwks: %w", err)
	}
	v.jwksURL = jwksURL
	return nil
}

// resolve returns the jwks url, discovering and registering it on first need.
func (v *Verifier) resolve(ctx context.Context) (string, error) {
	select {
	case v.sem <- struct{}{}:
	case <-ctx.Done():
		return "", ctx.Err()
	}
	defer func() { <-v.sem }()
	if v.jwksURL != "" {
		return v.jwksURL, nil
	}
	jwksURL, err := discoverJWKS(ctx, v.httpClient, v.issuer)
	if err != nil {
		return "", err
	}
	if err := v.register(jwksURL); err != nil {
		return "", err
	}
	return v.jwksURL, nil
}

// discoverJWKS reads jwks_uri from the issuer's OIDC discovery document.
func discoverJWKS(ctx context.Context, client *http.Client, issuer string) (string, error) {
	url := strings.TrimRight(issuer, "/") + "/.well-known/openid-configuration"
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, url, nil)
	if err != nil {
		return "", err
	}
	req.Header.Set("Accept", "application/json")
	resp, err := client.Do(req)
	if err != nil {
		return "", fmt.Errorf("auth: discovery %s: %w", url, err)
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return "", fmt.Errorf("auth: discovery %s: status %d", url, resp.StatusCode)
	}
	var doc struct {
		JWKSURI string `json:"jwks_uri"`
	}
	if err := json.NewDecoder(resp.Body).Decode(&doc); err != nil {
		return "", fmt.Errorf("auth: decode discovery: %w", err)
	}
	if doc.JWKSURI == "" {
		return "", fmt.Errorf("auth: discovery %s has no jwks_uri", url)
	}
	return doc.JWKSURI, nil
}

// Verify parses and validates a raw bearer token, enforcing signature (against
// the current JWKS), issuer, expiry, and — when configured — audience.
func (v *Verifier) Verify(ctx context.Context, raw string) (jwt.Token, error) {
	return v.verify(ctx, raw, v.audience)
}

// verify is Verify with the audience given per call: Middleware passes "" and
// checks the claim against its own allowlist.
func (v *Verifier) verify(ctx context.Context, raw, audience string) (jwt.Token, error) {
	// Resolve the jwks url on first use if startup discovery was deferred (the
	// provider was down at boot); a persistent failure surfaces here as a 401.
	jwksURL, err := v.resolve(ctx)
	if err != nil {
		return nil, fmt.Errorf("auth: jwks unavailable: %w", err)
	}
	set, err := v.cache.Get(ctx, jwksURL)
	if err != nil {
		return nil, fmt.Errorf("auth: jwks unavailable: %w", err)
	}
	opts := []jwt.ParseOption{
		jwt.WithKeySet(set),
		jwt.WithValidate(true),
		jwt.WithIssuer(v.issuer),
		jwt.WithRequiredClaim(jwt.ExpirationKey), // jwx accepts a token with no exp otherwise
		jwt.WithAcceptableSkew(30 * time.Second),
	}
	if audience != "" {
		opts = append(opts, jwt.WithAudience(audience))
	}
	return jwt.ParseString(raw, opts...)
}

// hasScope reads the RFC 9068 space-delimited `scope` claim.
func hasScope(tok jwt.Token, want string) bool {
	s, _ := tok.PrivateClaims()["scope"].(string)
	return slices.Contains(strings.Fields(s), want)
}

// Middleware requires a valid bearer token on every wrapped request and stashes
// the verified subject + token on the request context. It fails closed: any
// missing/invalid token is a 401.
func (v *Verifier) Middleware(next http.Handler) http.Handler { return v.middleware(next, nil) }

// ReadMiddleware is Middleware that also takes the sign-in tokens of the apps in
// ReadAudiences. They aren't scope-checked, so wrap only routes
// that change nothing of the user's.
func (v *Verifier) ReadMiddleware(next http.Handler) http.Handler {
	return v.middleware(next, v.readers)
}

func (v *Verifier) middleware(next http.Handler, readers []string) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		raw := bearerToken(r)
		if raw == "" {
			writeUnauthorized(w, "missing bearer token")
			return
		}
		tok, err := v.verify(r.Context(), raw, "") // aud is checked below, against the allowlist
		if err == nil && !v.audienceOK(tok) && !slices.ContainsFunc(readers, func(r string) bool { return slices.Contains(tok.Audience(), r) }) {
			err = fmt.Errorf("aud %v not accepted", tok.Audience())
		}
		if err != nil {
			slog.Warn("auth: token rejected", "err", err)
			writeUnauthorized(w, "invalid token")
			return
		}
		if need := v.missingScope(tok, r.Method); need != "" {
			// RFC 6750 §3.1: authenticated, but the token can't do this.
			w.Header().Set("WWW-Authenticate", `Bearer error="insufficient_scope", scope="`+need+`"`)
			writeAuthError(w, http.StatusForbidden, "insufficient_scope", "this API token needs the "+need+" scope", need)
			return
		}
		if a := Actor(tok); a != "" && r.Method != http.MethodGet && r.Method != http.MethodHead {
			// impersonation.md: writes made while impersonating name the real actor.
			slog.Info("impersonated write", "act", a, "sub", tok.Subject(), "method", r.Method, "path", r.URL.Path)
		}
		ctx := context.WithValue(r.Context(), subjectKey, tok.Subject())
		ctx = context.WithValue(ctx, tokenKey, tok)
		next.ServeHTTP(w, r.WithContext(ctx))
	})
}

// audienceOK: the token is for the SPA (Audience) or, when configured, the user
// API audience. An empty Audience (local dev) accepts any aud except another
// app's API or service audience: those would otherwise pass here as unscoped,
// full-rights user tokens.
func (v *Verifier) audienceOK(tok jwt.Token) bool {
	aud := tok.Audience()
	if v.apiAudience != "" && slices.Contains(aud, v.apiAudience) {
		return true
	}
	if v.audience != "" {
		return slices.Contains(aud, v.audience)
	}
	return !slices.ContainsFunc(aud, func(a string) bool {
		return strings.HasSuffix(a, "-api") || strings.HasSuffix(a, "-svc")
	})
}

// missingScope returns the scope an API-audience token lacks for method, or ""
// when it may go ahead. Tokens for any other audience (the SPA's) aren't
// scope-checked: they carry the user's full rights (public-api.md, decision 3).
// Role checks (GM of the game, owner of the module) apply to both, unchanged.
func (v *Verifier) missingScope(tok jwt.Token, method string) string {
	if v.apiAudience == "" || !slices.Contains(tok.Audience(), v.apiAudience) {
		return ""
	}
	write := v.apiScope + ".write"
	if hasScope(tok, write) {
		return ""
	}
	if read := v.apiScope + ".read"; (method == http.MethodGet || method == http.MethodHead) && hasScope(tok, read) {
		return ""
	}
	if method == http.MethodGet || method == http.MethodHead {
		return v.apiScope + ".read"
	}
	return write
}

func bearerToken(r *http.Request) string {
	h := r.Header.Get("Authorization")
	const prefix = "Bearer "
	if len(h) > len(prefix) && strings.EqualFold(h[:len(prefix)], prefix) {
		return strings.TrimSpace(h[len(prefix):])
	}
	// Fallback: behind CloudFront Lambda OAC the viewer's Authorization header is
	// overwritten by the OAC SigV4 signature, so the bearer can't ride there. The
	// SPA forwards the raw OIDC JWT in X-Access-Token, which the CloudFront
	// origin-request-policy passes through untouched. The token is still fully
	// verified downstream, so this is transport only — no trust in the header.
	if t := strings.TrimSpace(r.Header.Get("X-Access-Token")); t != "" {
		return t
	}
	return ""
}

func writeUnauthorized(w http.ResponseWriter, msg string) {
	writeAuthError(w, http.StatusUnauthorized, "invalid_token", msg, "")
}

// writeAuthError is the auth error contract (public-api.md §2, zf78): `error`
// is the RFC 6750 code, `error_description` the human text, `scope` only on
// insufficient_scope. Clients read the body, since the Function URL renames
// WWW-Authenticate to x-amzn-remapped-www-authenticate.
func writeAuthError(w http.ResponseWriter, status int, code, desc, scope string) {
	body := map[string]string{"error": code, "error_description": desc}
	if scope != "" {
		body["scope"] = scope
	}
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(body)
}

// Subject returns the verified user id (`sub`) from a request context, or "".
func Subject(ctx context.Context) string {
	s, _ := ctx.Value(subjectKey).(string)
	return s
}

// Token returns the verified token from a request context, or nil.
func Token(ctx context.Context) jwt.Token {
	t, _ := ctx.Value(tokenKey).(jwt.Token)
	return t
}

// Actor returns act.sub (RFC 8693) for an impersonation token, or "".
func Actor(tok jwt.Token) string {
	v, _ := tok.Get("act")
	m, _ := v.(map[string]interface{})
	s, _ := m["sub"].(string)
	return s
}

// WithToken seeds the verified token the middleware sets, for tests of
// handlers that read auth.Token.
func WithToken(ctx context.Context, tok jwt.Token) context.Context {
	return context.WithValue(ctx, tokenKey, tok)
}

// WithSubject seeds the verified subject the middleware sets, for tests of
// handlers that read auth.Subject.
func WithSubject(ctx context.Context, sub string) context.Context {
	return context.WithValue(ctx, subjectKey, sub)
}
