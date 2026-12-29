package replay

import (
	_ "embed"
	"encoding/json"
	"fmt"
	"slices"
	"strings"
)

// The licence a creature built from scratch carries: its edition's, crediting the book
// whose creature-building rules it starts from. Copied from pfsrd2-data.
var (
	//go:embed licences/remastered.json
	orc json.RawMessage // GM Core
	//go:embed licences/legacy.json
	ogl json.RawMessage // Gamemastery Guide
)

// licence is a licence or a part of one. A book's credit is a part named after it.
type licence struct {
	Name     string    `json:"name"`
	License  string    `json:"license,omitempty"`
	Type     string    `json:"type"`
	Subtype  string    `json:"subtype,omitempty"`
	Text     string    `json:"text"`
	Sections []licence `json:"sections,omitempty"`
}

// credit adds the credits in from to doc's licence. One of the other kind goes in whole.
func credit(doc, from json.RawMessage) (json.RawMessage, error) {
	var add *licence
	if err := json.Unmarshal(from, &add); err != nil {
		return nil, err
	}
	if add == nil {
		return doc, nil
	}
	var fields map[string]json.RawMessage
	if err := json.Unmarshal(doc, &fields); err != nil {
		return nil, err
	}
	var has *licence
	if raw := fields["license"]; raw != nil {
		if err := json.Unmarshal(raw, &has); err != nil {
			return nil, err
		}
	}
	switch {
	case has == nil:
		has = add
	case has.Name == add.Name:
		has.merge(add.Sections)
	default:
		has.merge([]licence{*add})
	}
	var err error
	if fields["license"], err = json.Marshal(has); err != nil {
		return nil, err
	}
	return json.Marshal(fields)
}

// CanCredit reports whether what a step brings can be credited in doc's licence.
func CanCredit(doc json.RawMessage) bool {
	_, err := credit(doc, orc)
	return err == nil
}

func (l *licence) merge(parts []licence) {
	for _, p := range parts {
		if i := slices.IndexFunc(l.Sections, func(s licence) bool { return s.Name == p.Name }); i >= 0 {
			l.Sections[i].merge(p.Sections)
		} else {
			l.Sections = append(l.Sections, p)
		}
	}
}

// CreditOwner adds the copyright line that both licences ask of whoever shares doc, for
// what they made: OGL 1.0a section 6, and ORC section III(b)(ii). A doc with no licence
// is left alone.
func CreditOwner(doc json.RawMessage, title, author string, year int) (json.RawMessage, error) {
	var fields map[string]json.RawMessage
	if err := json.Unmarshal(doc, &fields); err != nil {
		return nil, err
	}
	var l *licence
	if raw := fields["license"]; raw != nil {
		if err := json.Unmarshal(raw, &l); err != nil {
			return nil, err
		}
	}
	if l == nil {
		return doc, nil
	}
	l.creditOwner(licence{Name: title, Type: "section", Text: fmt.Sprintf("***%s*** © %d, %s", plain(title), year, plain(author))})
	var err error
	if fields["license"], err = json.Marshal(l); err != nil {
		return nil, err
	}
	return json.Marshal(fields)
}

// creditOwner puts line where l keeps credits for others to repeat, and does the same in
// any other whole licence inside l.
func (l *licence) creditOwner(line licence) {
	for i := range l.Sections {
		if l.Sections[i].License != "" {
			l.Sections[i].creditOwner(line)
		}
	}
	if l.Name == "ORC Notice" {
		if i := slices.IndexFunc(l.Sections, func(s licence) bool { return s.Name == "Attributing us" }); i >= 0 {
			l.Sections[i].Sections = append(l.Sections[i].Sections, line)
			return
		}
	}
	l.Sections = append(l.Sections, line)
}

// plain is what someone typed, on one line and safe inside a licence's Markdown.
func plain(s string) string {
	return markdown.Replace(strings.Join(strings.Fields(s), " "))
}

var markdown = strings.NewReplacer(`\`, `\\`, "`", "\\`", "*", `\*`, "_", `\_`, "[", `\[`, "]", `\]`, "<", `\<`, ">", `\>`, "&", `\&`, "~", `\~`)
