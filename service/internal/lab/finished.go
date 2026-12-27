package lab

import "encoding/json"

// Finished is the result of replaying a creature's steps: a cache, kept beside
// the creature. It is current while Key matches the creature's base and steps
// (replay.Key).
type Finished struct {
	Key     string          `json:"key"`
	Data    string          `json:"data,omitempty"` // the build of the rules data it was made from, if known
	JSON    json.RawMessage `json:"json"`           // the finished block, or null
	Level   *int            `json:"level"`          // the block's level
	Results []Result        `json:"results"`
	Brought []string        `json:"brought,omitempty"` // the published content in JSON, by Step.brings
	Retry   bool            `json:"retry,omitempty"`   // something was refused that might not be next time
	Error   string          `json:"error,omitempty"`   // why there is no block, or why it's behind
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
