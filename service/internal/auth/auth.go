// Package auth verifies the RS256 bearer access tokens minted by auth-service.
// Copied from encounter-builder-api's internal/auth without its token-forwarding
// part, which Monster Lab doesn't need. It is app-level authorization on top of the Function URL's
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
	listKey    ctxKey = "oidc.apps"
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
	// ServiceAudience, when non-empty, lets ReadMiddleware take another service's
	// own token, e.g. monster-lab-staging-svc. It needs ServiceScope, and names the
	// user it reads for in on_behalf_of.
	ServiceAudience string
	ServiceScope    string
	// APIAudience, when non-empty, is also accepted as `aud`: a token minted
	// from a user's API token (PAT), e.g. monster-lab-staging-api
	// (public-api.md). Such a token is scope-checked; see APIScope.
	APIAudience string
	// APIScope prefixes the scopes an APIAudience token must carry: GET and
	// HEAD need <APIScope>.read or <APIScope>.write, anything else
	// <APIScope>.write. SPA tokens (Audience) aren't scope-checked.
	APIScope string
	// App, when non-empty, is this app's name in a token's `apps` claim, the apps its holder can use
	// (521-architect admin-app.md §3). A token for Audience or APIAudience that lacks it is a 403
	// not_open. Other apps' tokens, service tokens and requests without one aren't checked.
	// Parts of the app are in the same claim, as "app/feature"; see CheckFeature.
	App string
	// JWKSURL overrides discovery (mainly for tests). Empty = discover from Issuer.
	JWKSURL string
}

// Verifier validates bearer tokens against a cached JWKS. jwksURL is resolved
// via OIDC discovery and may be empty until the first authed request if the
// provider was unreachable at startup (see NewVerifier).
//
// sem is a 1-slot channel: holding the slot is what owns jwksURL and interim. A
// channel, not a Mutex, so a request queued behind a slow discovery gives up on its OWN ctx
// rather than waiting out the holder's fetch (and sync.Once can't retry).
type Verifier struct {
	issuer      string
	audience    string
	readers     []string
	svcAudience string
	svcScope    string
	apiAudience string
	apiScope    string
	app         string
	httpClient  *http.Client
	cache       *jwk.Cache
	sem         chan struct{}
	jwksURL     string
	interim     jwk.Set // held by sem; used while cache is empty (fetchKeys)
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
	if cfg.ServiceAudience != "" && cfg.ServiceScope == "" {
		return nil, errors.New("auth: ServiceAudience needs a ServiceScope")
	}
	if cfg.Audience == "" {
		slog.Warn("auth: no Audience configured — access tokens for any client will be accepted")
	}
	// The JWKS cache's background refresh goroutine lives for the ctx passed to
	// NewCache. Callers hand us a short startup-timeout ctx, which would kill that
	// goroutine ~30s after boot and freeze key rotation — so detach it (keep
	// values, drop the deadline). The passed ctx still bounds the startup fetches.
	v := &Verifier{
		issuer:      cfg.Issuer,
		audience:    cfg.Audience,
		readers:     cfg.ReadAudiences,
		svcAudience: cfg.ServiceAudience,
		svcScope:    cfg.ServiceScope,
		apiAudience: cfg.APIAudience,
		apiScope:    cfg.APIScope,
		app:         cfg.App,
		httpClient:  &http.Client{Timeout: fetchTimeout},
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
	// authed request triggers the fetch; a persistent failure is a 503 there.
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

// errNoKeys: the provider's keys can't be had, so the token was never judged.
var errNoKeys = errors.New("auth: jwks unavailable")

// fetchTimeout bounds every fetch from the provider. The cache's background refresh
// has no other deadline, and while it hangs, cache.Get waits for it whatever the
// request's ctx says.
const fetchTimeout = 3 * time.Second

// keys returns the provider's keys. It retries for about a second, because the
// auth service answers a burst with 429 (jwje), and starts nothing new after 5.
func (v *Verifier) keys(ctx context.Context) (jwk.Set, error) {
	ctx, cancel := context.WithTimeout(ctx, 5*time.Second)
	defer cancel()
	for wait := 100 * time.Millisecond; ; wait *= 3 {
		set, err := v.fetchKeys(ctx)
		if err == nil || wait > time.Second {
			return set, err
		}
		select {
		case <-time.After(wait):
		case <-ctx.Done():
			return nil, err
		}
	}
}

func (v *Verifier) fetchKeys(ctx context.Context) (jwk.Set, error) {
	jwksURL, err := v.resolve(ctx)
	if err != nil {
		return nil, err
	}
	if set, err := v.cache.Get(ctx, jwksURL); err == nil {
		return set, nil
	}
	// Get never fetches again after a failed first fetch; it stays empty until the
	// background refresh, at least 15 minutes later. Fetch our own set to use until
	// then. Not cache.Refresh: each failed one adds another background refresh for good.
	select {
	case v.sem <- struct{}{}:
	case <-ctx.Done():
		return nil, ctx.Err()
	}
	defer func() { <-v.sem }()
	if v.interim == nil {
		set, err := fetchJWKS(ctx, v.httpClient, jwksURL)
		if err != nil {
			return nil, err
		}
		v.interim = set
	}
	return v.interim, nil
}

func fetchJWKS(ctx context.Context, client *http.Client, url string) (jwk.Set, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, url, nil)
	if err != nil {
		return nil, err
	}
	resp, err := client.Do(req)
	if err != nil {
		return nil, fmt.Errorf("auth: jwks %s: %w", url, err)
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("auth: jwks %s: status %d", url, resp.StatusCode)
	}
	return jwk.ParseReader(resp.Body)
}

// Verify parses and validates a raw bearer token, enforcing signature (against
// the current JWKS), issuer, expiry, and — when configured — audience.
func (v *Verifier) Verify(ctx context.Context, raw string) (jwt.Token, error) {
	return v.verify(ctx, raw, v.audience)
}

// verify is Verify with the audience given per call: Middleware passes "" and
// checks the claim against its own allowlist.
func (v *Verifier) verify(ctx context.Context, raw, audience string) (jwt.Token, error) {
	set, err := v.keys(ctx)
	if err != nil {
		return nil, fmt.Errorf("%w: %w", errNoKeys, err)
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
	tok, err := jwt.ParseString(raw, opts...)
	if err != nil {
		return nil, err
	}
	// An ID token has an access token's iss, aud and key, and only it has azp. It travels
	// in the sign-out URL (id_token_hint), so it must not work as a bearer (bdbgo).
	if _, ok := tok.Get("azp"); ok {
		return nil, errors.New("an ID token is not a bearer token")
	}
	return tok, nil
}

// hasScope reads the RFC 9068 space-delimited `scope` claim.
func hasScope(tok jwt.Token, want string) bool {
	s, _ := tok.PrivateClaims()["scope"].(string)
	return slices.Contains(strings.Fields(s), want)
}

// Middleware requires a valid bearer token on every wrapped request and stashes
// the verified subject + token on the request context. It fails closed: any
// missing/invalid token is a 401, and a 503 if the provider's keys can't be had.
func (v *Verifier) Middleware(next http.Handler) http.Handler { return v.middleware(next, nil) }

// ReadMiddleware is Middleware that also takes the sign-in tokens of the apps in
// ReadAudiences, and service tokens. The apps' tokens aren't scope-checked, and a
// service can name any user, so wrap only routes that change nothing of the user's.
func (v *Verifier) ReadMiddleware(next http.Handler) http.Handler {
	users, services := v.middleware(next, v.readers), v.serviceMiddleware(next)
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch service := r.Header.Get(ServiceTokenHeader) != ""; {
		case service && bearerToken(r) != "":
			writeUnauthorized(w, "send one token, not a service token and a user token")
		case service:
			services.ServeHTTP(w, r)
		default:
			users.ServeHTTP(w, r)
		}
	})
}

// AllowAnonymous runs mw only on a request that carries a token. Without one the
// Subject is "", and the handler decides what anyone may see. A token that mw
// refuses is still refused.
func AllowAnonymous(mw func(http.Handler) http.Handler) func(http.Handler) http.Handler {
	return func(next http.Handler) http.Handler {
		signedIn := mw(next)
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			switch {
			case bearerToken(r) != "" || r.Header.Get(ServiceTokenHeader) != "":
				signedIn.ServeHTTP(w, r)
			case r.URL.Query().Has(onBehalfOf):
				writeUnauthorized(w, "on_behalf_of needs a service token")
			default:
				next.ServeHTTP(w, r)
			}
		})
	}
}

// ServiceTokenHeader carries a service's own (client-credentials) token. It never
// rides in X-Access-Token or Authorization, nor a user's token here
// (521-architect auth-service.md, "Service tokens").
const ServiceTokenHeader = "X-Service-Token"

// maxServiceTTL caps a service token's remaining lifetime: they are minted for 5
// minutes at most, and get the same 30 seconds of skew as exp.
const maxServiceTTL = 5*time.Minute + 30*time.Second

// onBehalfOf is the query parameter that names the user a service reads for.
const onBehalfOf = "on_behalf_of"

// serviceMiddleware takes a service token, and makes the user in on_behalf_of the
// request's Subject: the token's own sub is a client id.
func (v *Verifier) serviceMiddleware(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if v.svcAudience == "" {
			writeUnauthorized(w, "service tokens aren't accepted here")
			return
		}
		tok, err := v.verify(r.Context(), strings.TrimSpace(r.Header.Get(ServiceTokenHeader)), v.svcAudience)
		if err == nil && time.Until(tok.Expiration()) > maxServiceTTL {
			err = errors.New("lives longer than 5 minutes")
		}
		if err != nil {
			slog.Warn("auth: service token rejected", "err", err)
			writeRejected(w, err, "invalid service token")
			return
		}
		if !hasScope(tok, v.svcScope) {
			writeMissingScope(w, "this service token", v.svcScope)
			return
		}
		user := r.URL.Query()[onBehalfOf]
		if len(user) != 1 || strings.TrimSpace(user[0]) == "" {
			writeAuthError(w, http.StatusBadRequest, "invalid_request", "a service token needs one on_behalf_of: the user to read for", "")
			return
		}
		slog.Info("service read", "client", tok.Subject(), "sub", user[0], "path", r.URL.Path)
		ctx := context.WithValue(r.Context(), subjectKey, user[0])
		next.ServeHTTP(w, r.WithContext(context.WithValue(ctx, tokenKey, tok)))
	})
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
			writeRejected(w, err, "invalid token")
			return
		}
		list := v.list(tok)
		if list.closed("") {
			WriteNotOpen(w, NotOpenError{App: v.app})
			return
		}
		if need := v.missingScope(tok, r.Method); need != "" {
			writeMissingScope(w, "this API token", need)
			return
		}
		if r.URL.Query().Has(onBehalfOf) { // refused, so nobody takes their own creatures for that user's
			writeAuthError(w, http.StatusBadRequest, "invalid_request", "on_behalf_of needs a service token, and works on GET /search and /creatures/{id}/ref only", "")
			return
		}
		if a := Actor(tok); a != "" && r.Method != http.MethodGet && r.Method != http.MethodHead {
			// impersonation.md: writes made while impersonating name the real actor.
			slog.Info("impersonated write", "act", a, "sub", tok.Subject(), "method", r.Method, "path", r.URL.Path)
		}
		ctx := context.WithValue(r.Context(), subjectKey, tok.Subject())
		ctx = context.WithValue(ctx, tokenKey, tok)
		ctx = context.WithValue(ctx, listKey, list)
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

// appList is what a token's holder can use: app, and its parts as "app/feature". With no app, nothing is checked.
type appList struct {
	app   string
	names []any
}

// list reads the `apps` claim of one of this app's own tokens. No claim is an empty list. Any other token isn't checked.
func (v *Verifier) list(tok jwt.Token) appList {
	own := func(a string) bool { return a != "" && (a == v.audience || a == v.apiAudience) }
	if !slices.ContainsFunc(tok.Audience(), own) {
		return appList{}
	}
	names, _ := tok.PrivateClaims()["apps"].([]any)
	return appList{v.app, names}
}

// closed reports whether the app, or a feature of it, is missing from a list that's checked.
func (l appList) closed(feature string) bool {
	name := l.app
	if feature != "" {
		name += "/" + feature
	}
	return l.app != "" && !slices.Contains(l.names, any(name))
}

// NotOpenError is a refusal because the person can't use the app now, or a feature of it.
type NotOpenError struct{ App, Feature string }

func (e NotOpenError) Error() string {
	if e.Feature == "" {
		return "this app isn't open to your account"
	}
	return "this isn't open to your account"
}

// CheckFeature is a NotOpenError if the request's token is this app's own and doesn't list the feature. As with the app
// itself, other apps' tokens, service tokens and requests without one aren't checked. It's for starting something new: what was
// made with a feature keeps working when it closes (521-architect admin-app.md §5).
func CheckFeature(ctx context.Context, feature string) error {
	if l, _ := ctx.Value(listKey).(appList); l.closed(feature) {
		return NotOpenError{l.app, feature}
	}
	return nil
}

// WriteNotOpen answers a NotOpenError.
func WriteNotOpen(w http.ResponseWriter, e NotOpenError) {
	body := map[string]string{"error": "not_open", "error_description": e.Error(), "app": e.App}
	if e.Feature != "" {
		body["feature"] = e.Feature
	}
	writeJSON(w, http.StatusForbidden, body)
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

// writeRejected answers a token that failed verify: a 401, or a 503 when there
// were no keys to judge it by, as signing in again wouldn't help.
func writeRejected(w http.ResponseWriter, err error, msg string) {
	if errors.Is(err, errNoKeys) {
		writeAuthError(w, http.StatusServiceUnavailable, "temporarily_unavailable", "couldn't check your sign-in; try again in a moment", "")
		return
	}
	writeUnauthorized(w, msg)
}

func writeUnauthorized(w http.ResponseWriter, msg string) {
	writeAuthError(w, http.StatusUnauthorized, "invalid_token", msg, "")
}

// writeMissingScope: RFC 6750 §3.1, authenticated, but the token can't do this.
func writeMissingScope(w http.ResponseWriter, token, need string) {
	w.Header().Set("WWW-Authenticate", `Bearer error="insufficient_scope", scope="`+need+`"`)
	writeAuthError(w, http.StatusForbidden, "insufficient_scope", token+" needs the "+need+" scope", need)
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
	writeJSON(w, status, body)
}

func writeJSON(w http.ResponseWriter, status int, body map[string]string) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(body)
}

// Subject returns the user the request is for, or "": the token's `sub`, or the
// on_behalf_of of a service token.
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

// Admin reports whether the request is an admin's own: not a service's, and not
// someone impersonating one. Personal API tokens carry no roles.
func Admin(ctx context.Context) bool {
	tok := Token(ctx)
	if tok == nil || Actor(tok) != "" || tok.Subject() != Subject(ctx) {
		return false
	}
	roles, _ := tok.PrivateClaims()["roles"].([]any)
	return slices.Contains(roles, any("admin"))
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
