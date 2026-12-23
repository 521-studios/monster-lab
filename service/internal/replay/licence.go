package replay

import (
	_ "embed"
	"encoding/json"
	"slices"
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

func (l *licence) merge(parts []licence) {
	for _, p := range parts {
		if i := slices.IndexFunc(l.Sections, func(s licence) bool { return s.Name == p.Name }); i >= 0 {
			l.Sections[i].merge(p.Sections)
		} else {
			l.Sections = append(l.Sections, p)
		}
	}
}
