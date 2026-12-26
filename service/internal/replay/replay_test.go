package replay

import (
	"context"
	"errors"
	"strings"
	"testing"
	"time"

	"github.com/521studios/monster-lab/internal/engine"
	"github.com/521studios/monster-lab/internal/lab"
)

const doc = `{"stat_block":{"defense":{"ac":{"value":16}}}}`

// Running out of time in the engine leaves the step to be tried again, and isn't
// blamed on the rules service. Any other engine error refuses that step.
func TestEngineErrors(t *testing.T) {
	over, cancel := context.WithDeadline(context.Background(), time.Now())
	defer cancel()
	step := lab.Step{ID: "01S", Kind: "bonus", On: true, V: 1, Params: []byte(`{"target":"/stat_block/defense/ac/value","amount":1,"on":"value"}`)}
	_, err := apply(over, []byte(doc), step)
	if errors.As(err, new(Refused)) || err == nil || why(err) != broke {
		t.Errorf("out of time: %v", err)
	}
	var no Refused
	if _, err = apply(context.Background(), []byte("{"), step); !errors.As(err, &no) || no.Reason != broke {
		t.Errorf("engine error: %v", err)
	}
	if why(errors.New("502")) != down {
		t.Error("a rules service error isn't called one")
	}
}

func TestKeyFollowsTheEngine(t *testing.T) {
	c := &lab.Creature{}
	was, sum := Key(c), engine.Sum
	defer func() { engine.Sum = sum }()
	engine.Sum = "another engine"
	if Key(c) == was {
		t.Error("a result from another engine.js would still count as current")
	}
}

// The engine tags all that a step brings in, so only what the rules API returns is tagged here.
// An equip's new items get their ids from nothing but the end of the engine's apply.
func TestTheEngineTagsWhatItAdds(t *testing.T) {
	sword := `{"name":"Longsword","game-obj":"Weapons","aonid":386,"license":{"name":"ORC Notice","sections":[{"name":"Attribution","sections":[{"name":"Player Core"}]}]},
		"stat_block":{"offense":{"weapon_modes":[{"subtype":"melee","damage":[{"formula":"1d8","die_size":8,"damage_type":"slashing"}]}]}}}`
	guard := `{"stat_block":{"offense":{"offensive_actions":[{"lab_id":"base.fist.0","offensive_action_type":"attack","attack":{"attack_type":"melee","weapon":"fist","bonus":{"bonuses":[10,5,0]},"damage":[{"lab_id":"base.bludgeoning.0","formula":"1d4+4","damage_type":"bludgeoning"}]}}]}}}`
	st, err := apply(context.Background(), []byte(guard), lab.Step{ID: "01S", Kind: "equip", On: true, V: 1, Params: []byte(`{"item":` + sword + `}`)})
	if err != nil {
		t.Fatal(err)
	}
	again, err := engine.TagItems(context.Background(), st.creature, "again")
	if err != nil || !strings.Contains(string(st.creature), `"lab_id":"01S.`) || strings.Contains(string(again), `"again.`) {
		t.Errorf("%v: %s", err, again)
	}
}
