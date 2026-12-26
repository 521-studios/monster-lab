package main

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"strings"

	"github.com/521studios/monster-lab/internal/lab"
	"github.com/aws/aws-sdk-go-v2/aws"
	"github.com/aws/aws-sdk-go-v2/service/dynamodb"
	"github.com/aws/aws-sdk-go-v2/service/dynamodb/types"
)

// row is one creature as it was scanned.
type row struct {
	id       string
	creature lab.Creature
	err      error
}

// scan reads every creature, whoever's it is and shared or not. The list rows hold a copy of
// the base, and the store writes them again with the creature.
func scan(ctx context.Context, db dynamodb.ScanAPIClient, table string) ([]row, error) {
	pages := dynamodb.NewScanPaginator(db, &dynamodb.ScanInput{
		TableName:                 aws.String(table),
		ConsistentRead:            aws.Bool(true),
		FilterExpression:          aws.String("sk = :sk"),
		ProjectionExpression:      aws.String("pk, payload"),
		ExpressionAttributeValues: map[string]types.AttributeValue{":sk": &types.AttributeValueMemberS{Value: "CREATURE"}},
	})
	var rows []row
	for pages.HasMorePages() {
		page, err := pages.NextPage(ctx)
		if err != nil {
			return nil, err
		}
		for _, it := range page.Items {
			r := row{id: strings.TrimPrefix(str(it["pk"]), "LABCREATURE#")}
			if err := json.Unmarshal([]byte(str(it["payload"])), &r.creature); err != nil {
				r.err = fmt.Errorf("unreadable payload: %w", err)
			}
			rows = append(rows, r)
		}
	}
	return rows, nil
}

func str(av types.AttributeValue) string {
	if s, ok := av.(*types.AttributeValueMemberS); ok {
		return s.Value
	}
	return ""
}

type candidate struct {
	EntryID string `json:"entry_id"`
	Type    string `json:"type"`
	Name    string `json:"name"`
}

// answer is what /resolve says about one game_id. With no entry id, no candidates
// and not gone, nothing matched.
type answer struct {
	GameID     string      `json:"game_id"`
	EntryID    string      `json:"entry_id"`
	Candidates []candidate `json:"candidates"`
	Gone       bool        `json:"gone"`
}

const maxResolveRefs = 500 // the endpoint's limit per call

// resolver asks pfsrd2-data-api's POST /resolve which entry each game_id names.
type resolver struct {
	url  string
	http *http.Client
}

func (r *resolver) resolve(ctx context.Context, gameIDs []string) (map[string]answer, error) {
	out := make(map[string]answer, len(gameIDs))
	for len(gameIDs) > 0 {
		n := min(len(gameIDs), maxResolveRefs)
		answers, err := r.call(ctx, gameIDs[:n])
		if err != nil {
			return nil, err
		}
		if len(answers) != n {
			return nil, fmt.Errorf("%d answers for %d refs", len(answers), n)
		}
		for i, a := range answers {
			if a.GameID != gameIDs[i] {
				return nil, fmt.Errorf("answer %d is for %q, not %q", i, a.GameID, gameIDs[i])
			}
			out[a.GameID] = a
		}
		gameIDs = gameIDs[n:]
	}
	return out, nil
}

func (r *resolver) call(ctx context.Context, gameIDs []string) ([]answer, error) {
	type ref struct {
		GameID string `json:"game_id"`
	}
	refs := make([]ref, len(gameIDs))
	for i, id := range gameIDs {
		refs[i].GameID = id
	}
	body, err := json.Marshal(map[string]any{"refs": refs})
	if err != nil {
		return nil, err
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, r.url, bytes.NewReader(body))
	if err != nil {
		return nil, err
	}
	sum := sha256.Sum256(body)
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("x-amz-content-sha256", hex.EncodeToString(sum[:])) // CloudFront answers 403 without it
	resp, err := r.http.Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		msg, _ := io.ReadAll(io.LimitReader(resp.Body, 300))
		return nil, fmt.Errorf("%s: %s", resp.Status, msg)
	}
	var answers []answer
	if err := json.NewDecoder(resp.Body).Decode(&answers); err != nil {
		return nil, fmt.Errorf("decode answers: %w", err)
	}
	return answers, nil
}
