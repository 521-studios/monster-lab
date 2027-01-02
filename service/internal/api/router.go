// Package api builds the HTTP surface shared by the Lambda and local
// entrypoints. Routes live under /api/ml/* (the path CloudFront sends to this
// service). Health, the contract and /replay are public; everything else needs a
// verified bearer token.
package api

import (
	"context"
	_ "embed"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"os"
	"strings"
	"time"

	"github.com/521studios/monster-lab/internal/auth"
	"github.com/521studios/monster-lab/internal/replay"
	"github.com/521studios/monster-lab/internal/store"
	awsconfig "github.com/aws/aws-sdk-go-v2/config"
	"github.com/aws/aws-sdk-go-v2/service/dynamodb"
	"github.com/go-chi/chi/v5"
	"github.com/go-chi/chi/v5/middleware"
)

// Verifier reads the sign-in settings from the environment. OIDC_AUDIENCE may
// be empty (accept any app's sign-in) only when ENV is "local".
func Verifier(ctx context.Context) (*auth.Verifier, error) {
	env, aud := os.Getenv("ENV"), os.Getenv("OIDC_AUDIENCE")
	if env == "" {
		return nil, errors.New("ENV is required")
	}
	if aud == "" && env != "local" {
		return nil, errors.New("OIDC_AUDIENCE is required")
	}
	v, err := auth.NewVerifier(ctx, auth.Config{
		Issuer:        os.Getenv("OIDC_ISSUER"),
		Audience:      aud,
		ReadAudiences: strings.FieldsFunc(os.Getenv("OIDC_READ_AUDIENCES"), func(r rune) bool { return r == ',' || r == ' ' }),
		APIAudience:   "monster-lab-" + env + "-api",
		APIScope:      "ml",
		App:           "monster-lab",
		// Let's Roll's server: its browser holds no token (lab-creatures-elsewhere.md §3).
		ServiceAudience: "monster-lab-" + env + "-svc",
		ServiceScope:    "ml:read",
	})
	if err != nil {
		return nil, fmt.Errorf("auth init: %w", err)
	}
	return v, nil
}

// Store opens the creature table named by LAB_TABLE.
func Store(ctx context.Context) (*store.Store, error) {
	table := os.Getenv("LAB_TABLE")
	if table == "" {
		return nil, errors.New("LAB_TABLE is required")
	}
	cfg, err := awsconfig.LoadDefaultConfig(ctx)
	if err != nil {
		return nil, fmt.Errorf("aws config: %w", err)
	}
	return store.New(dynamodb.NewFromConfig(cfg), table), nil
}

// Replayer applies steps with the rules API at PFSRD2_API_URL: its function URL, signed for, or a site that has it.
func Replayer(ctx context.Context) (*replay.Replayer, error) {
	u := os.Getenv("PFSRD2_API_URL")
	if u == "" {
		return nil, errors.New("PFSRD2_API_URL is required")
	}
	rules := replay.NewRules(u)
	if strings.Contains(u, ".lambda-url.") {
		cfg, err := awsconfig.LoadDefaultConfig(ctx)
		if err != nil {
			return nil, fmt.Errorf("aws config: %w", err)
		}
		rules.Creds = cfg.Credentials
	}
	return replay.New(rules), nil
}

// NewRouter wires the routes, served by both cmd/lambda and cmd/local.
func NewRouter(v *auth.Verifier, st *store.Store, rp *replay.Replayer) *chi.Mux {
	r := chi.NewRouter()
	r.Use(requestLogger(visitorCounter()))

	r.Get("/api/ml/healthz", func(w http.ResponseWriter, _ *http.Request) {
		writeJSON(w, http.StatusOK, map[string]string{"status": "ok"})
	})
	r.Get("/api/ml/openapi.yaml", serveOpenAPI)
	r.Post("/api/ml/replay", creatures{st, rp}.replayRecord) // no one's data, so tokens aren't looked at

	r.Group(func(r chi.Router) {
		r.Use(v.Middleware)
		creatures{st, rp}.routes(r)
		r.With(adminOnly).Group(creatures{st, rp}.adminRoutes)
	})
	r.With(auth.AllowAnonymous(v.Middleware)).Group(creatures{st, rp}.publicRoutes)
	r.With(auth.AllowAnonymous(v.ReadMiddleware)).Group(creatures{st, rp}.sharedRoutes)
	return r
}

func requestLogger(countVisitor func(*http.Request) int) func(http.Handler) http.Handler {
	return func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			start := time.Now()
			total := countVisitor(r)
			sw := middleware.NewWrapResponseWriter(w, r.ProtoMajor)
			next.ServeHTTP(sw, r)
			attrs := []any{"method", r.Method, "path", r.URL.Path, "status", sw.Status(),
				"bytes", sw.BytesWritten(), "dur_ms", time.Since(start).Milliseconds()}
			if total > 0 {
				attrs = append(attrs, "visitor_total", total)
			}
			slog.Info("request", attrs...)
		})
	}
}

func writeJSON(w http.ResponseWriter, status int, body any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(body)
}

// openAPISpec is the API contract, also at the repo root as a symlink.
//
//go:embed openapi.yaml
var openAPISpec []byte

func serveOpenAPI(w http.ResponseWriter, _ *http.Request) {
	w.Header().Set("Content-Type", "application/yaml")
	w.Header().Set("Cache-Control", "public, max-age=300")
	_, _ = w.Write(openAPISpec)
}
