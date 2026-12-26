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
func TestTheEngineTagsWhatItAdds(t *testing.T) {
	step := lab.Step{ID: "01S", Kind: "add", On: true, V: 1, Params: []byte(`{"section":"/stat_block/gear","text":"x","item":{"name":"rope","links":[{"name":"rope"}]}}`)}
	st, err := apply(context.Background(), []byte(doc), step)
	if err != nil {
		t.Fatal(err)
	}
	again, err := engine.TagItems(context.Background(), st.creature, "again")
	if err != nil || strings.Count(string(st.creature), `"lab_id":"01S.`) != 2 || strings.Contains(string(again), `"again.`) {
		t.Errorf("%v: %s", err, again)
	}
}
