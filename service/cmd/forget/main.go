// Command forget lists everything Monster Lab holds of one person, and deletes it only when
// told to (oh8o9.3.7; 521-architect docs/architecture/delete-my-data.md): their creatures,
// shared and hidden ones too, and the reports about those.
//
//	AWS_PROFILE=521-Staging-Admin go run ./cmd/forget -table monster-lab-staging -sub 42 > ~/42.json
//	AWS_PROFILE=521-Staging-Admin go run ./cmd/forget -table monster-lab-staging -sub 42 -delete
//
// The first prints it all as JSON, with counts on stderr. The second prints counts only. It
// can be run again after a failure; once it has finished, a run finds nothing.
//
// Before -delete: the person's account in auth-service is gone, 15 minutes have passed (their
// last token has expired), and, in production, Devon has said yes. A creature that someone
// added to another app was copied there, with its credit, and stays there.
package main

import (
	"context"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"io"
	"log"
	"os"

	"github.com/521studios/monster-lab/internal/store"
	awsconfig "github.com/aws/aws-sdk-go-v2/config"
	"github.com/aws/aws-sdk-go-v2/service/dynamodb"
)

func main() {
	table, sub, del, err := parseArgs(os.Args[1:])
	if err != nil {
		log.Fatal(err)
	}
	ctx := context.Background()
	cfg, err := awsconfig.LoadDefaultConfig(ctx, awsconfig.WithRegion("us-east-2"))
	if err != nil {
		log.Fatalf("aws config: %v", err)
	}
	if err := run(ctx, os.Stdout, os.Stderr, store.New(dynamodb.NewFromConfig(cfg), table), sub, del); err != nil {
		log.Fatal(err)
	}
}

func parseArgs(args []string) (table, sub string, del bool, err error) {
	fs := flag.NewFlagSet("forget", flag.ContinueOnError)
	fs.StringVar(&table, "table", "", "monster-lab-staging or monster-lab-production")
	fs.StringVar(&sub, "sub", "", "the person's auth-service id")
	fs.BoolVar(&del, "delete", false, "delete it (default only lists)")
	if err := fs.Parse(args); err != nil {
		return "", "", false, err
	}
	if table != "monster-lab-staging" && table != "monster-lab-production" || sub == "" || fs.NArg() > 0 {
		return "", "", false, errors.New("-table must be one of ours, -sub is required, and nothing may follow the flags")
	}
	return table, sub, del, nil
}

type creatures interface {
	Person(ctx context.Context, sub string) ([]store.PersonCreature, error)
	Delete(ctx context.Context, owner, id string) error
}

func run(ctx context.Context, out, errOut io.Writer, st creatures, sub string, del bool) error {
	all, err := st.Person(ctx, sub)
	if err != nil {
		return err
	}
	shared, hidden, reports := 0, 0, 0
	for _, c := range all {
		reports += len(c.Reports)
		if c.Listed() {
			shared++
		}
		if c.Share != nil && c.Share.Hidden {
			hidden++
		}
	}
	verb := "found"
	if del {
		for i, c := range all { // each goes in one transaction, with its rows and reports
			if err := st.Delete(ctx, sub, c.ID); err != nil {
				return fmt.Errorf("deleted %d of %d creatures, then %s failed; run it again: %w", i, len(all), c.ID, err)
			}
		}
		verb = "deleted"
	} else {
		enc := json.NewEncoder(out)
		enc.SetIndent("", " ")
		if err := enc.Encode(map[string]any{"sub": sub, "creatures": all}); err != nil {
			return err
		}
	}
	_, err = fmt.Fprintf(errOut, "%s for sub %s: %d creatures (%d shared, %d hidden), %d reports about them\n", verb, sub, len(all), shared, hidden, reports)
	return err
}
