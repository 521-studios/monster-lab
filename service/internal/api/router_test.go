package api

import (
	"context"
	"net/http"
	"net/http/httptest"
	"regexp"
	"strings"
	"testing"

	"github.com/521studios/monster-lab/internal/auth"
	"github.com/521studios/monster-lab/internal/store"
	"github.com/go-chi/chi/v5"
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
		"/api/ml/creatures/x/ref": http.StatusUnauthorized,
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
