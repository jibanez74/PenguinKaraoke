package main

import (
	"database/sql"
	"net/http"
	"path/filepath"
	"strings"
	"testing"

	"github.com/jibanez74/PenguinKaraoke/internal/store"
	"github.com/jibanez74/PenguinKaraoke/web"
)

func TestHealthAndHealthcheck(t *testing.T) {
	srv, _, s := app(t)
	req, _ := http.NewRequest(http.MethodGet, srv.URL+"/api/health", nil)
	if _, body := do(t, req); body != `{"judge":true,"model":"test-model","tts":true}` {
		t.Errorf("health = %s", body)
	}
	s.judge.APIKey, s.tts.APIKey = "", ""
	if _, body := do(t, req); !strings.Contains(body, `"judge":false`) || !strings.Contains(body, `"tts":false`) {
		t.Errorf("health without a key = %s", body)
	}

	t.Setenv("ADDR", strings.TrimPrefix(srv.URL, "http://"))
	if got := healthcheck(); got != 0 {
		t.Errorf("healthy server: exit %d", got)
	}
	srv.Close()
	if got := healthcheck(); got != 1 {
		t.Errorf("no server: exit %d", got)
	}
	t.Setenv("ADDR", ":9")
	if localURL() != "http://127.0.0.1:9" {
		t.Errorf("localURL for :9 = %s", localURL())
	}
}

func TestCommands(t *testing.T) {
	path := filepath.Join(t.TempDir(), "karaoke.db")
	t.Setenv("DB_PATH", path)
	var out strings.Builder
	if code := command("export-words", &out); code != 1 || out.Len() != 0 {
		t.Errorf("no database: exit %d, wrote %q", code, out.String())
	}
	st, err := store.Open(path, web.DecksJSON)
	if err != nil {
		t.Fatal(err)
	}
	if code := command("reset-db", &out); code != 1 {
		t.Error("retired a database in use")
	}
	_ = st.Close()
	if code := command("export-words", &out); code != 0 || !strings.Contains(out.String(), "saudade") {
		t.Errorf("export: exit %d, %.80q", code, out.String())
	}
	db, err := sql.Open("sqlite", path)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := db.Exec("DELETE FROM words WHERE word = 'saudade'"); err != nil {
		t.Fatal(err)
	}
	_ = db.Close()
	out.Reset()
	if code := command("reset-db", &out); code != 0 || !strings.Contains(out.String(), "add any you want: saudade (pt).") {
		t.Errorf("reset: exit %d, %s", code, out.String())
	}
	if code := command("sing", &out); code != 1 {
		t.Error("unknown commands must fail, not start a second server")
	}
}
