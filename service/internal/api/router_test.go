package api

import (
	"context"
	"crypto/rand"
	"crypto/rsa"
	"net/http"
	"net/http/httptest"
	"regexp"
	"strings"
	"testing"
	"time"

	"github.com/521studios/monster-lab/internal/auth"
	"github.com/521studios/monster-lab/internal/replay"
	"github.com/521studios/monster-lab/internal/store"
	"github.com/aws/aws-sdk-go-v2/service/dynamodb/types"
	"github.com/go-chi/chi/v5"
	"github.com/lestrrat-go/jwx/v2/jwa"
	"github.com/lestrrat-go/jwx/v2/jwk"
	"github.com/lestrrat-go/jwx/v2/jwt"
)

func testRouter(t *testing.T) *chi.Mux {
	t.Helper()
	v, err := auth.NewVerifier(context.Background(), auth.Config{Issuer: "https://issuer.test", JWKSURL: "http://127.0.0.1:1/jwks"})
	if err != nil {
		t.Fatal(err)
	}
	return NewRouter(v, store.New(nil, ""), nil)
}

func TestPublicAndPrivateRoutes(t *testing.T) {
	for path, want := range map[string]int{
		"/api/ml/healthz":         http.StatusOK,
		"/api/ml/openapi.yaml":    http.StatusOK,
		"/api/ml/me":              http.StatusUnauthorized,
		"/api/ml/creatures":       http.StatusUnauthorized,
		"/api/ml/search":          http.StatusUnauthorized,
		"/api/ml/reports":         http.StatusUnauthorized,
		"/api/ml/creatures/x/ref": http.StatusUnauthorized,

		"/api/ml/creatures/x/shared":                  http.StatusUnauthorized,
		"/api/ml/creatures/x/ref?on_behalf_of=ann":    http.StatusUnauthorized,
		"/api/ml/search?scope=mine":                   http.StatusUnauthorized,
		"/api/ml/search?scope=community&limit=101":    http.StatusBadRequest, // got in without a token
		"/api/ml/search?scope=community&on_behalf_of": http.StatusUnauthorized,
	} {
		rec := httptest.NewRecorder()
		testRouter(t).ServeHTTP(rec, httptest.NewRequest(http.MethodGet, path, nil))
		if rec.Code != want {
			t.Errorf("GET %s = %d, want %d", path, rec.Code, want)
		}
	}
}

// A deployed service must not start accepting any app's sign-in tokens.
func TestVerifierNeedsAudienceUnlessLocal(t *testing.T) {
	t.Setenv("OIDC_ISSUER", "http://127.0.0.1:1")
	t.Setenv("OIDC_AUDIENCE", "")
	for env, ok := range map[string]bool{"": false, "staging": false, "production": false, "local": true} {
		t.Setenv("ENV", env)
		if _, err := Verifier(context.Background()); (err == nil) != ok {
			t.Errorf("ENV=%q: err = %v, want ok = %v", env, err, ok)
		}
	}
}

// signIn points Verifier at a sign-in service of the test's own. It returns what makes ann's tokens: for an audience, with the
// apps and features she can use.
func signIn(t *testing.T) func(aud string, apps ...string) string {
	t.Helper()
	secret, err := rsa.GenerateKey(rand.Reader, 2048)
	if err != nil {
		t.Fatal(err)
	}
	key, _ := jwk.FromRaw(secret)
	_ = key.Set(jwk.KeyIDKey, "k")
	_ = key.Set(jwk.AlgorithmKey, jwa.RS256)
	public, _ := key.PublicKey()
	keys := jwk.NewSet()
	_ = keys.AddKey(public)
	var issuer *httptest.Server
	issuer = httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/keys" {
			writeJSON(w, http.StatusOK, keys)
			return
		}
		writeJSON(w, http.StatusOK, map[string]string{"issuer": issuer.URL, "jwks_uri": issuer.URL + "/keys"})
	}))
	t.Cleanup(issuer.Close)
	t.Setenv("ENV", "staging")
	t.Setenv("OIDC_ISSUER", issuer.URL)
	t.Setenv("OIDC_AUDIENCE", "lab-web")
	return func(aud string, apps ...string) string {
		tok, err := jwt.NewBuilder().Issuer(issuer.URL).Subject("ann").Audience([]string{aud}).Claim("scope", "ml:read").Claim("apps", apps).Expiration(time.Now().Add(5 * time.Minute)).Build()
		if err != nil {
			t.Fatal(err)
		}
		b, err := jwt.Sign(tok, jwt.WithKey(jwa.RS256, key))
		if err != nil {
			t.Fatal(err)
		}
		return string(b)
	}
}

// Another app's sign-in gets into the routes that let it show creatures, and no
// others: the rest would let it change or delete them.
func TestOtherAppsReachOnlySharedRoutes(t *testing.T) {
	token := signIn(t)
	open := map[string]bool{"GET /api/ml/healthz": true, "GET /api/ml/openapi.yaml": true, "POST /api/ml/replay": true}
	shared := map[string]bool{"GET /api/ml/search": true, "GET /api/ml/creatures/{id}/ref": true}
	admins := map[string]bool{"GET /api/ml/reports": true, "PUT /api/ml/creatures/{id}/hidden": true, "DELETE /api/ml/creatures/{id}/reports/{report}": true}
	for readers, let := range map[string]bool{"eb-web, rules-web": true, "": false, " , ": false} {
		t.Setenv("OIDC_READ_AUDIENCES", readers)
		v, err := Verifier(context.Background())
		if err != nil {
			t.Fatal(err)
		}
		db := &fakeDynamo{rows: map[string]map[string]types.AttributeValue{}}
		router := NewRouter(v, store.New(db, "lab"), replay.New(replay.NewRules("http://127.0.0.1:0")))
		seen := 0
		_ = chi.Walk(router, func(method, route string, _ http.Handler, _ ...func(http.Handler) http.Handler) error {
			op := method + " " + route
			if open[op] {
				return nil
			}
			for aud, in := range map[string]bool{"lab-web": true, "eb-web": let && shared[op], "rules-web": let && shared[op], "evil-web": false} {
				req := httptest.NewRequest(method, strings.NewReplacer("{id}", "x", "{step}", "y").Replace(route), strings.NewReader("{}"))
				req.Header.Set("X-Access-Token", token(aud, map[bool][]string{true: {"monster-lab", "monster-lab/scratch"}}[aud == "lab-web"]...))
				rec := httptest.NewRecorder()
				router.ServeHTTP(rec, req)
				if got := rec.Code != http.StatusUnauthorized; got != in {
					t.Errorf("readers %q: %s with a token for %s = %d", readers, op, aud, rec.Code)
				}
				if aud == "lab-web" && (rec.Code == http.StatusForbidden) != admins[op] {
					t.Errorf("%s for someone who isn't an admin = %d", op, rec.Code)
				}
			}
			req := httptest.NewRequest(method, strings.NewReplacer("{id}", "x", "{step}", "y").Replace(route), strings.NewReader("{}"))
			req.Header.Set("X-Access-Token", token("lab-web", "encounter-builder"))
			rec := httptest.NewRecorder()
			router.ServeHTTP(rec, req)
			if rec.Code != http.StatusForbidden || !strings.Contains(rec.Body.String(), `"not_open"`) {
				t.Errorf("%s for someone who can't use the Lab = %d %s", op, rec.Code, rec.Body)
			}
			for aud, in := range map[string]bool{"monster-lab-staging-svc": shared[op], "monster-lab-production-svc": false} {
				req := httptest.NewRequest(method, strings.NewReplacer("{id}", "x", "{step}", "y").Replace(route)+"?on_behalf_of=ann", strings.NewReader("{}"))
				req.Header.Set("X-Service-Token", token(aud))
				rec := httptest.NewRecorder()
				router.ServeHTTP(rec, req)
				if got := rec.Code != http.StatusUnauthorized && rec.Code != http.StatusForbidden; got != in {
					t.Errorf("%s with a service token for %s = %d", op, aud, rec.Code)
				}
			}
			if shared[op] || admins[op] {
				seen++
			}
			return nil
		})
		if seen != len(shared)+len(admins) {
			t.Errorf("only %d of the shared and admin routes are served", seen)
		}
	}
}

// Every served route is in openapi.yaml, and the reverse. A line scan, not a
// YAML parser: paths sit at two spaces, methods at four.
func TestOpenAPICoversEveryRoute(t *testing.T) {
	pathRe := regexp.MustCompile(`^  (/\S+):\s*$`)
	opRe := regexp.MustCompile(`^    (get|put|post|delete|patch|head|options):`)
	spec, path := map[string]bool{}, ""
	for _, line := range strings.Split(string(openAPISpec), "\n") {
		if m := pathRe.FindStringSubmatch(line); m != nil {
			path = m[1]
		} else if m := opRe.FindStringSubmatch(line); m != nil && path != "" {
			spec[strings.ToUpper(m[1])+" "+path] = true
		}
	}
	served := map[string]bool{}
	_ = chi.Walk(testRouter(t), func(method, route string, _ http.Handler, _ ...func(http.Handler) http.Handler) error {
		op := method + " " + strings.TrimSuffix(route, "/")
		served[op] = true
		if !spec[op] {
			t.Errorf("%s is served but not in openapi.yaml", op)
		}
		return nil
	})
	for op := range spec {
		if !served[op] {
			t.Errorf("openapi.yaml documents %s, which isn't served", op)
		}
	}
}
