package api

import (
	"log/slog"
	"net/http"
	"net/netip"
	"time"
)

// Copied from pfsrd2-data-api's visitors.go, which counts the rules API's calls the same way.

const (
	replayWeight = 3      // working a creature out costs far more than reading one
	maxVisitors  = 10_000 // new ones past this aren't counted until the next minute
)

// visitorCounter returns a function that counts a request and gives its visitor's
// weighted total for the current minute, in this running copy. 0 is not counted, as when
// there's no viewerIPHeader.
func visitorCounter() func(*http.Request) int {
	visits := make(chan visit)
	go tallyVisits(visits)
	return func(r *http.Request) int {
		key := visitorKey(r.Header.Get(viewerIPHeader))
		if key == "" {
			return 0
		}
		v := visit{key: key, weight: 1, total: make(chan int)}
		if r.URL.Path == "/api/ml/replay" {
			v.weight = replayWeight
		}
		visits <- v
		return <-v.total
	}
}

// visitorKey is what an address is counted under: all of an IPv4 address, and the
// first 64 bits of an IPv6 one, as its holder can change the rest. "" if it isn't one.
func visitorKey(ip string) string {
	a, err := netip.ParseAddr(ip)
	if err != nil {
		return ""
	}
	a = a.Unmap()
	if a.Is4() {
		return a.String()
	}
	return netip.PrefixFrom(a, 64).Masked().String()
}

type visit struct {
	key    string
	weight int
	total  chan int // gets the visitor's total for the minute
}

// tallyVisits is the only goroutine that touches the tally. It reads the clock itself,
// so a call that waited can't bring back the minute before.
func tallyVisits(visits <-chan visit) {
	var t tally
	for v := range visits {
		v.total <- t.add(v.key, v.weight, time.Now())
	}
}

// tally holds one minute's totals.
type tally struct {
	minute time.Time
	totals map[string]int
}

func (t *tally) add(key string, weight int, at time.Time) int {
	if m := at.Truncate(time.Minute); t.totals == nil || !m.Equal(t.minute) {
		t.minute, t.totals = m, map[string]int{}
	}
	if _, seen := t.totals[key]; !seen {
		if len(t.totals) == maxVisitors {
			return 0
		}
		if len(t.totals) == maxVisitors-1 {
			slog.Warn("visitor count is full", "visitors", maxVisitors)
		}
	}
	t.totals[key] += weight
	return t.totals[key]
}
