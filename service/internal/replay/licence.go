package replay

import (
	"bytes"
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
	var err error
	if fields["license"], err = json.Marshal(has.with(add)); err != nil {
		return nil, err
	}
	return json.Marshal(fields)
}

// with is l with the credits in add. One of the other kind goes in whole, and so does each that add has whole inside it:
// beside the others, never inside one of them.
func (l *licence) with(add *licence) *licence {
	if l == nil {
		return add
	}
	own, whole := *add, []licence(nil)
	own.Sections = nil
	for _, s := range add.Sections {
		if s.whole() {
			whole = append(whole, s)
		} else {
			own.Sections = append(own.Sections, s)
		}
	}
	if l.Name == own.Name {
		l.merge(own.Sections)
	} else {
		l.merge([]licence{own})
	}
	for i := range whole {
		l.with(&whole[i])
	}
	return l
}

// whole reports whether l is a licence, not a part of one.
func (l *licence) whole() bool {
	return l.License != "" || slices.ContainsFunc(licenceNames, func(n licenceName) bool { return n.notice == l.Name })
}

// fold moves the licences in doc's other_licenses into its license, which is the one shape the Lab has for two: the
// second whole inside the first. A book that's credited in both is credited once. (521-architect content-ref.md)
func fold(doc json.RawMessage) (json.RawMessage, error) {
	if !bytes.Contains(doc, []byte(`"other_licenses"`)) {
		return doc, nil
	}
	var fields map[string]json.RawMessage
	if err := json.Unmarshal(doc, &fields); err != nil {
		return nil, err
	}
	raw, there := fields["other_licenses"]
	if !there { // it's in some text
		return doc, nil
	}
	var has *licence
	if l := fields["license"]; l != nil {
		if err := json.Unmarshal(l, &has); err != nil {
			return nil, err
		}
	}
	var others []*licence
	if err := json.Unmarshal(raw, &others); err != nil {
		return nil, err
	}
	for _, o := range others {
		if o != nil {
			has = has.with(o)
		}
	}
	delete(fields, "other_licenses")
	if has != nil {
		var err error
		if fields["license"], err = json.Marshal(has); err != nil {
			return nil, err
		}
	}
	return json.Marshal(fields)
}

// Creditable is doc with its licences as the Lab keeps them, and whether what a step brings can be credited there.
func Creditable(doc json.RawMessage) (json.RawMessage, bool) {
	doc, err := fold(doc)
	if err == nil {
		_, err = credit(doc, orc)
	}
	return doc, err == nil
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
