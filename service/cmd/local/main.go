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
	for k, def := range map[string]string{
		"ENV":                       "local",
		"OIDC_ISSUER":               "http://localhost:8091",
		"LAB_TABLE":                 "monster-lab-local",
		"AWS_ENDPOINT_URL_DYNAMODB": "http://localhost:8000", // DynamoDB Local; see the README
		"AWS_REGION":                "us-east-2",
		"PFSRD2_API_URL":            "https://monsterlab.staging.521studios.com/api/pfsrd2",
		"AWS_ACCESS_KEY_ID":         "local",
		"AWS_SECRET_ACCESS_KEY":     "local",
	} {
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
	st, err := api.Store(ctx)
	if err != nil {
		log.Fatalf("startup: %v", err)
	}
	rp, err := api.Replayer(ctx)
	if err != nil {
		log.Fatalf("startup: %v", err)
	}
	log.Print("monster-lab listening on http://localhost:8094")
	log.Fatal(http.ListenAndServe("localhost:8094", api.NewRouter(v, st, rp)))
}
