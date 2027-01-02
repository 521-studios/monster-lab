// Command lambda is the AWS Lambda entrypoint: the shared router behind the
// API-Gateway-v2 proxy adapter (the Function URL payload format).
package main

import (
	"context"
	"log"
	"time"

	"github.com/521studios/monster-lab/internal/api"
	"github.com/aws/aws-lambda-go/lambda"
	chiproxy "github.com/awslabs/aws-lambda-go-api-proxy/chi"
)

func main() {
	// Lambda allows 10s for init. If auth-service hangs, start anyway: the first
	// signed-in request looks its keys up again.
	ctx, cancel := context.WithTimeout(context.Background(), 4*time.Second)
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
	lambda.Start(chiproxy.NewV2(api.NewRouter(v, st, rp)).ProxyWithContextV2)
}
