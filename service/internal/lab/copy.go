package lab

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"regexp"
	"slices"
	"strings"
	"time"
	"unicode/utf8"
)

// Credit is a copyright line for whoever made what a creature was copied from (521-architect monster-lab.md §5.2).
type Credit struct {
	Title  string `json:"title"`
	Author string `json:"author"`
	Year   int    `json:"year"`
}

const (
	MaxCredits = 10   // that a creature can keep; its owner's own line goes on top
	firstYear  = 2026 // nothing was shared before it
	maxCopied  = 5000 // more than a request has room for
)

var hashed = regexp.MustCompile(`^[0-9a-f]{32}$`)

// Copy is what someone else needs to make their own copy of a shared creature. With Refused, it's only why they can't.
type Copy struct {
	Refused string   `json:"refused,omitempty"`
	Base    *Base    `json:"base"`
	Steps   []Step   `json:"steps"`
	Credits []Credit `json:"credits"`
	Copied  []string `json:"copied"`
}

// mark tells a copied step from one that was changed since: it's of its kind and params, in any order of keys.
func (s Step) mark() string {
	var params any
	_ = json.Unmarshal(s.Params, &params) // checked on the way in
	b, _ := json.Marshal([]any{s.Kind, params})
	sum := sha256.Sum256(b)
	return hex.EncodeToString(sum[:16])
}

// Lines are the credits that go with c wherever it goes: those it came with, then its owner's own while it's shared.
func (c *Creature) Lines() []Credit {
	if c.Share == nil || !c.Share.On || !c.Original() {
		return c.Credits
	}
	own := Credit{c.Name, c.Share.Author, c.Updated.Year()}
	if slices.Contains(c.Credits, own) {
		return c.Credits
	}
	return append(slices.Clone(c.Credits), own)
}

// Copy is c for someone else to start from, with the steps that were applied. It's for a listed creature whose
// replay is done.
func (c *Creature) Copy() Copy {
	out := Copy{Base: c.Base, Steps: []Step{}, Credits: c.Lines(), Copied: []string{}}
	if len(out.Credits) > MaxCredits {
		return Copy{Refused: "it already credits as many people as a creature can"}
	}
	members := map[string]int{}
	for i, s := range c.Steps {
		if i < len(c.Finished.Results) && c.Finished.Results[i].Status == Applied {
			s.On = true
			out.Steps = append(out.Steps, s)
			members[s.Group]++
			if m := s.mark(); !slices.Contains(out.Copied, m) {
				out.Copied = append(out.Copied, m)
			}
		}
	}
	for i, s := range out.Steps {
		if members[s.Group] == 1 {
			out.Steps[i].Group = ""
		}
	}
	return out
}

// CopiedFrom keeps what a copy came with, with most credits or fewer. It's what the client says: anyone could as well type the creature in.
func (c *Creature) CopiedFrom(credits []Credit, copied []string, most int) error {
	if len(credits) > most {
		return invalid("credits can be at most %d", most)
	}
	for i, l := range credits {
		title, author := strings.TrimSpace(l.Title), strings.TrimSpace(l.Author)
		switch {
		case title != l.Title || !shortText(title):
			return invalid("a credit's title must be 1 to %d characters", maxText)
		case author != l.Author || author == "" || utf8.RuneCountInString(author) > maxAuthor:
			return invalid("a credit's author must be 1 to %d characters", maxAuthor)
		case email.MatchString(author):
			return invalid("a credit's author is shown to everyone, so it can't be an email address")
		case l.Year < firstYear || l.Year > time.Now().UTC().Year():
			return invalid("a credit's year must be from %d to this one", firstYear)
		case slices.Contains(credits[:i], l):
			return invalid("two credits are the same")
		}
	}
	if len(copied) > maxCopied || slices.ContainsFunc(copied, func(m string) bool { return !hashed.MatchString(m) }) {
		return invalid("copied must be the list that came with the creature")
	}
	c.Credits, c.Copied = credits, copied
	return nil
}
