// Command local serves the shared router over plain HTTP on localhost:8094, with
// sign-in checked against a local auth-service (its `go run ./cmd/local`) unless
// OIDC_ISSUER says otherwise.
package main

import (
	"context"
	"log"
	"net/http"
	"os"
	"time"

	"github.com/521studios/monster-lab/internal/api"
)

func main() {
	for k, def := range map[string]string{"ENV": "local", "OIDC_ISSUER": "http://localhost:8091"} {
		if os.Getenv(k) == "" {
			_ = os.Setenv(k, def)
		}
	}
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()
	v, err := api.Verifier(ctx)
	if err != nil {
		log.Fatalf("startup: %v", err)
	}
	log.Print("monster-lab listening on http://localhost:8094")
	log.Fatal(http.ListenAndServe("localhost:8094", api.NewRouter(v)))
}
