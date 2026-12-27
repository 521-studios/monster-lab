package lab

import (
	"encoding/json"
	"time"
)

// Finished is the result of replaying a creature's steps: a cache, kept beside
// the creature. It is current while Key matches the creature's base and steps
// (replay.Key).
type Finished struct {
	Key     string          `json:"key"`
	Data    string          `json:"data,omitempty"`     // the build of the rules data it was made from, if known
	Held    time.Time       `json:"held,omitzero"`      // since when a replay has come out with less than this
	HeldFor string          `json:"held_for,omitempty"` // the build it did so from
	JSON    json.RawMessage `json:"json"`               // the finished block, or null
	Level   *int            `json:"level"`              // the block's level
	Results []Result        `json:"results"`
	Brought []string        `json:"brought,omitempty"` // the published content in JSON, by Step.brings
	Retry   bool            `json:"retry,omitempty"`   // something was refused that might not be next time
	Error   string          `json:"error,omitempty"`   // why there is no block, or why it's behind
}

// Lost reports whether next lacks the block, or a step, that f has.
func (f Finished) Lost(next Finished) bool {
	if f.Level != nil && next.Level == nil {
		return true
	}
	for i, r := range f.Results {
		if r.Status == Applied && (i >= len(next.Results) || next.Results[i].Status != Applied) {
			return true
		}
	}
	return false
}

// Result is what became of one step.
type Result struct {
	Step   string `json:"step"`
	Status string `json:"status"`
	Reason string `json:"reason,omitempty"`
}

const (
	Applied = "applied"
	Off     = "off"
	Waiting = "waiting" // its target isn't on the creature
	Failed  = "failed"  // refused; the rest are applied without it
	Pending = "pending" // not tried yet: the rules service is down
)
