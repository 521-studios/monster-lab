package replay

import (
	"bytes"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/521studios/monster-lab/internal/lab"
)

func TestVersionFallbackIsLogged(t *testing.T) {
	old := slog.Default()
	t.Cleanup(func() { slog.SetDefault(old) })
	for _, served := range []string{"", "version=1.5"} {
		var log bytes.Buffer
		slog.SetDefault(slog.New(slog.NewTextHandler(&log, nil)))
		api := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
			if served != "" {
				w.Header().Set("X-Version-Fallback", served)
			}
			_, _ = w.Write([]byte(`{"stat_block":{}}`))
		}))
		doc, err := NewRules(api.URL).Creature(t.Context(), lab.Base{GameID: "guard", Version: "1.0"})
		api.Close()
		if err != nil || len(doc) == 0 {
			t.Fatalf("%s, %v", doc, err)
		}
		if got := log.String(); strings.Contains(got, "another version") != (served != "") || !strings.Contains(got, served) {
			t.Errorf("served %q, logged %q", served, got)
		}
	}
}
