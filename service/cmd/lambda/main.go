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
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()
	v, err := api.Verifier(ctx)
	if err != nil {
		log.Fatalf("startup: %v", err)
	}
	lambda.Start(chiproxy.NewV2(api.NewRouter(v)).ProxyWithContextV2)
}
