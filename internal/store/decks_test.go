package store

import (
	"bytes"
	"path/filepath"
	"strings"
	"testing"

	"github.com/jibanez74/PenguinKaraoke/web"
)

func TestExportMatchesDecksJSON(t *testing.T) {
	path := filepath.Join(t.TempDir(), "karaoke.db")
	open(t, path, string(web.DecksJSON))
	got, err := ExportWords(path)
	if err != nil {
		t.Fatal(err)
	}
	if !bytes.Equal(bytes.TrimSpace(got), bytes.TrimSpace(web.DecksJSON)) {
		t.Error("exporting an untouched database must give decks.json back unchanged")
	}
	if _, err := ExportWords(filepath.Join(t.TempDir(), "none.db")); err == nil {
		t.Error("exporting a missing database must fail, not write an empty word list")
	}
}

func TestNotIn(t *testing.T) {
	got, err := NotIn([]byte(`{"en": {"1": ["sun", "Love"], "3": ["ox"]}, "es": {"1": ["sun"]}}`), []byte(`{"en": {"2": ["love", "sun"]}}`))
	if err != nil || strings.Join(got, ", ") != "ox (en), sun (es)" {
		t.Errorf("%q, %v", got, err)
	}
}
