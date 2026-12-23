package lab

import (
	"encoding/json"
	"errors"
	"regexp"
	"strings"
	"unicode/utf8"
)

// Share is how a creature stands with the community (521-architect
// lab-creatures-elsewhere.md §5). It stays when sharing stops, to keep the name for
// next time, and so that sharing again doesn't undo a moderator's Hidden.
type Share struct {
	On     bool   `json:"on"`
	Author string `json:"author_name"` // "Credit as", typed by the owner
	Hidden bool   `json:"hidden"`      // by a moderator
}

const (
	maxAuthor = 100
	maxReason = 500
)

var (
	ErrHidden  = errors.New("a moderator has hidden this creature from the community")
	ErrNoBlock = errors.New("there is no finished stat block to share")
	ErrNoBase  = errors.New("a creature built from scratch can't be shared yet")
	email      = regexp.MustCompile(`\S@\S+\.\S`)
)

// Listed reports whether anyone may find and read the creature.
func (c *Creature) Listed() bool { return c.Share != nil && c.Share.On && !c.Share.Hidden }

// ShareAs shares the creature, credited to author, or changes the credit.
func (c *Creature) ShareAs(author string) error {
	author = strings.TrimSpace(author)
	switch {
	case author == "" || utf8.RuneCountInString(author) > maxAuthor:
		return invalid("author_name must be 1 to %d characters", maxAuthor)
	case email.MatchString(author):
		return invalid("author_name is shown to everyone, so it can't be an email address")
	case c.Share != nil && c.Share.Hidden:
		return ErrHidden
	case c.Finished.Level == nil:
		return ErrNoBlock
	case c.Base == nil: // it has no licence to show
		return ErrNoBase
	}
	for _, s := range c.Steps { // steps from before validate refused these
		if s.changesCredits() {
			return invalid("a step changes the licence or sources, so this can't be shared: delete it first")
		}
	}
	c.Share = &Share{On: true, Author: author}
	return nil
}

func (c *Creature) StopSharing() {
	if c.Share != nil {
		share := *c.Share
		share.On = false
		c.Share = &share
	}
}

// Listing is the creature's row in the community's list. It never names the owner.
func (c *Creature) Listing() Summary {
	s := c.Summary()
	s.Share, s.Author = nil, c.Share.Author
	return s
}

// changesCredits reports whether s would change the licence and credits that a
// creature carries from its base wherever it goes.
func (s Step) changesCredits() bool {
	var target string
	var p params
	if json.Unmarshal(s.Params, &p) != nil || json.Unmarshal(p["target"], &target) != nil {
		return false
	}
	first, _, _ := strings.Cut(strings.TrimPrefix(target, "/"), "/")
	return first == "license" || first == "sources"
}

// ReportReason checks why a creature is being reported.
func ReportReason(reason string) (string, error) {
	reason = strings.TrimSpace(reason)
	if reason == "" || utf8.RuneCountInString(reason) > maxReason {
		return "", invalid("reason must be 1 to %d characters", maxReason)
	}
	return reason, nil
}
