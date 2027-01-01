package lab

import (
	"encoding/json"
	"errors"
	"regexp"
	"slices"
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
	email      = regexp.MustCompile(`\S@\S+\.\S`)
)

// Listed reports whether anyone may find and read the creature: its owner shares it and no moderator has hidden it.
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
	case c.Finished.Level == nil, c.Base == nil && !c.licensed(): // stored before it had a licence, and not caught up
		return ErrNoBlock
	}
	for _, s := range c.Steps { // steps from before validate refused these
		if s.changesCredits() {
			return invalid("a step changes the edition, license or sources, so this can't be shared: delete it first")
		}
	}
	c.Share = &Share{On: true, Author: author}
	return nil
}

func (c *Creature) licensed() bool {
	var doc struct {
		License json.RawMessage `json:"license"`
	}
	return json.Unmarshal(c.Finished.JSON, &doc) == nil && doc.License != nil
}

func (c *Creature) StopSharing() {
	if c.Share != nil {
		share := *c.Share
		share.On = false
		c.Share = &share
	}
}

// Original reports whether its owner made any of it: it's built from scratch, or has a
// change that isn't a published template, an option its entry prints, or as someone else made it. A pending change counts: the block shown
// meanwhile is an older one that may have it.
func (c *Creature) Original() bool {
	return c.Base == nil && len(c.Copied) == 0 || slices.ContainsFunc(c.Finished.Results, func(r Result) bool {
		i := c.Find(r.Step)
		return (r.Status == Applied || r.Status == Pending) && i >= 0 && c.Steps[i].Kind != "template" && c.Steps[i].Kind != "option" && !slices.Contains(c.Copied, c.Steps[i].mark())
	})
}

// Listing is the creature's row in the community's list. It never names the owner.
func (c *Creature) Listing() Summary {
	s := c.Summary()
	s.Share, s.Author = nil, c.Share.Author
	return s
}

// changesCredits reports whether s would change the edition, licence and credits that
// a creature carries wherever it goes, or what the book says a part of it is under.
func (s Step) changesCredits() bool {
	var p params
	if json.Unmarshal(s.Params, &p) != nil {
		return false
	}
	for _, key := range []string{"target", "section"} {
		var at string
		_ = json.Unmarshal(p[key], &at)
		keys := strings.Split(strings.TrimPrefix(at, "/"), "/")
		if slices.Contains([]string{"license", "other_licenses", "sources", "edition"}, keys[0]) || slices.Contains(keys, "licensed_under") {
			return true
		}
	}
	return false
}

// ReportReason checks why a creature is being reported.
func ReportReason(reason string) (string, error) {
	reason = strings.TrimSpace(reason)
	if reason == "" || utf8.RuneCountInString(reason) > maxReason {
		return "", invalid("reason must be 1 to %d characters", maxReason)
	}
	return reason, nil
}
