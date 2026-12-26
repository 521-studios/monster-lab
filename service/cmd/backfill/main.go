// Command backfill puts the entry_id beside every pfsrd2 game_id in the saved creatures
// (quck.6.4): the base, and each step's own refs. It is a dry run, which only reads,
// unless -write is given.
//
//	AWS_PROFILE=521-Staging-Admin AWS_REGION=us-east-2 go run ./cmd/backfill -env staging          # dry run
//	AWS_PROFILE=521-Staging-Admin AWS_REGION=us-east-2 go run ./cmd/backfill -env staging -write
//
// An id that doesn't come to exactly one entry is listed and left alone, never guessed. A
// creature's updated time and sharing stay as they are, and it is replayed when next opened.
// It is safe to run again: ids that already have an entry id are skipped. Before each -write
// in an environment: the service there keeps entry_id (0160277), Devon has approved the run,
// and the table has an on-demand backup.
package main

import (
	"context"
	"errors"
	"flag"
	"fmt"
	"io"
	"log"
	"net/http"
	"os"
	"time"

	"github.com/521studios/monster-lab/internal/lab"
	"github.com/521studios/monster-lab/internal/store"
	awsconfig "github.com/aws/aws-sdk-go-v2/config"
	"github.com/aws/aws-sdk-go-v2/service/dynamodb"
)

// resolveURLs pairs each environment's table with its own index, so a run can't mix them.
var resolveURLs = map[string]string{
	"staging":    "https://monsterlab.staging.521studios.com/api/pfsrd2/resolve",
	"production": "https://monsterlab.521studios.com/api/pfsrd2/resolve",
}

func main() {
	env, write, err := parseArgs(os.Args[1:])
	if err != nil {
		log.Fatal(err)
	}
	ctx := context.Background()
	cfg, err := awsconfig.LoadDefaultConfig(ctx)
	if err != nil {
		log.Fatalf("aws config: %v", err)
	}
	table, db := "monster-lab-"+env, dynamodb.NewFromConfig(cfg)
	mode := "DRY RUN"
	if write {
		mode = "WRITE"
	}
	fmt.Printf("%s on %s\n", mode, table)
	rows, err := scan(ctx, db, table)
	if err != nil {
		log.Fatalf("scan: %v", err)
	}
	res := &resolver{url: resolveURLs[env], http: &http.Client{Timeout: 30 * time.Second}}
	if err := run(ctx, os.Stdout, rows, res.resolve, store.New(db, table), write); err != nil {
		log.Fatal(err)
	}
}

func parseArgs(args []string) (env string, write bool, err error) {
	fs := flag.NewFlagSet("backfill", flag.ContinueOnError)
	fs.StringVar(&env, "env", "", "staging or production")
	fs.BoolVar(&write, "write", false, "write (default is a dry run)")
	if err := fs.Parse(args); err != nil {
		return "", false, err
	}
	if resolveURLs[env] == "" || fs.NArg() > 0 {
		return "", false, errors.New("-env must be staging or production, and nothing may follow the flags")
	}
	return env, write, nil
}

// saver is the one write made here. Refresh runs change on the creature as it is now, and
// again if another write lands in between, so no one's edit is overwritten.
type saver interface {
	Refresh(ctx context.Context, owner, id string, change func(*lab.Creature) error) (lab.Creature, error)
}

// errNothing: someone's save, or another run, has filled the creature since the scan.
var errNothing = errors.New("nothing left to fill")

// run reports on every creature and, with write, fills the ids that come to one entry.
func run(ctx context.Context, out io.Writer, rows []row, resolve func(context.Context, []string) (map[string]answer, error), st saver, write bool) error {
	var ids []string
	seen := map[string]bool{}
	for _, r := range rows {
		c := r.creature
		res, _ := fill(&c, nil) // with no answers every id is left; an error is reported below
		for _, l := range res.left {
			if !seen[l.gameID] {
				seen[l.gameID] = true
				ids = append(ids, l.gameID)
			}
		}
	}
	answers, err := resolve(ctx, ids)
	if err != nil {
		return fmt.Errorf("resolve: %w", err)
	}

	had, fillable, written, deleted, failed := 0, 0, 0, 0, 0
	left := map[string]int{}
	for _, r := range rows {
		c, err := r.creature, r.err
		var res result
		if err == nil {
			res, err = fill(&c, answers)
		}
		if err == nil {
			had += res.had
			fillable += res.filled
			for _, l := range res.left {
				left[l.reason]++
				fmt.Fprintf(out, "LEFT %s %q %s %q %s: %s", r.id, r.creature.Name, l.path, l.name, l.gameID, l.reason)
				for _, o := range l.candidates {
					fmt.Fprintf(out, "; %s %q %s", o.Type, o.Name, o.EntryID)
				}
				fmt.Fprintln(out)
			}
		}
		if err == nil && write && res.filled > 0 {
			n := 0
			_, err = st.Refresh(ctx, r.creature.Owner, r.id, func(c *lab.Creature) error {
				now, err := fill(c, answers)
				if n = now.filled; err == nil && n == 0 {
					return errNothing
				}
				return err
			})
			if err == nil {
				written += n
			}
		}
		switch {
		case err == nil, errors.Is(err, errNothing):
		case errors.Is(err, store.ErrNotFound):
			deleted++
		default:
			failed++
			fmt.Fprintf(out, "FAILED %s: %v\n", r.id, err)
		}
	}
	fmt.Fprintf(out, "%d creatures, %d distinct game_ids to resolve\n", len(rows), len(ids))
	fmt.Fprintf(out, "ids: %d already done, %d come to one entry, %d written\n", had, fillable, written)
	fmt.Fprintf(out, "left alone: %d ambiguous, %d gone, %d no match\n", left[ambiguous], left[entryGone], left[noMatch])
	fmt.Fprintf(out, "creatures: %d deleted since the scan, %d failed\n", deleted, failed)
	if failed > 0 {
		return fmt.Errorf("%d creatures failed; run again", failed)
	}
	return nil
}
