package store

import (
	"context"
	"errors"
	"fmt"
	"net/netip"
	"strconv"
	"time"

	"github.com/aws/aws-sdk-go-v2/aws"
	"github.com/aws/aws-sdk-go-v2/service/dynamodb"
	"github.com/aws/aws-sdk-go-v2/service/dynamodb/types"
)

const (
	maxReplays   = 300
	ReplayWindow = 5 * time.Minute
)

// AllowReplay counts a replay asked for from ip, which needs no sign-in, and reports
// whether it's within maxReplays per ReplayWindow. As dice-service's throttle does it.
// ponytail: fixed windows allow up to twice that across a boundary; fine for a flood guard.
func (s *Store) AllowReplay(ctx context.Context, ip string) (bool, error) {
	secs := int64(ReplayWindow / time.Second)
	w := now().Unix() / secs
	_, err := s.db.UpdateItem(ctx, &dynamodb.UpdateItemInput{
		TableName:                aws.String(s.table),
		Key:                      row{"pk": str("THROTTLE#ip#" + ipKey(ip)), "sk": str("W#" + strconv.FormatInt(w, 10))},
		UpdateExpression:         aws.String("ADD n :one SET #ttl = :ttl"),
		ConditionExpression:      aws.String("attribute_not_exists(n) OR n < :max"),
		ExpressionAttributeNames: map[string]string{"#ttl": "ttl"},
		ExpressionAttributeValues: row{
			":one": num(1),
			":max": num(maxReplays),
			":ttl": num(int((w + 2) * secs)),
		},
	})
	var full *types.ConditionalCheckFailedException
	if errors.As(err, &full) {
		return false, nil
	}
	if err != nil {
		return false, fmt.Errorf("store: throttle: %w", err)
	}
	return true, nil
}

// ipKey is what an address counts against. IPv6 goes by its /64, as one holder can use every
// address in it. A missing or odd one is "unknown", which everyone without one shares.
func ipKey(ip string) string {
	a, err := netip.ParseAddr(ip)
	if err != nil {
		return "unknown"
	}
	if a = a.Unmap(); a.Is6() {
		return netip.PrefixFrom(a, 64).Masked().String()
	}
	return a.String()
}
