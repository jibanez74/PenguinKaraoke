package main

import (
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"testing/fstest"

	"github.com/jibanez74/PenguinKaraoke/internal/auth"
	"github.com/jibanez74/PenguinKaraoke/internal/judge"
	"github.com/jibanez74/PenguinKaraoke/internal/openaitest"
	"github.com/jibanez74/PenguinKaraoke/internal/testutil"
)

// site is a small built front end.
var site = fstest.MapFS{
	"index.html":           {Data: []byte(`<link rel="canonical" href="__CANONICAL__"><meta property="og:image" content="__ORIGIN__/og-image.png">`)},
	"og-image.png":         {Data: []byte("png")},
	"sw.js":                {Data: []byte("self")},
	"manifest.webmanifest": {Data: []byte("{}")},
	"assets/app-123.js":    {Data: []byte("js")},
	".keep":                {Data: nil},
}

// app runs the whole server, as main wires it, against a fake OpenAI API.
func app(t *testing.T) (*httptest.Server, *openaitest.Fake, *server) {
	t.Helper()
	fake, cfg := openaitest.Start(t)
	s := &server{judge: cfg, tts: judge.SpeakConfig{Config: cfg, Voice: "marin"}, store: testutil.Store(t)}
	identify := func(r *http.Request) (auth.User, bool) { return auth.FromRequest(r, auth.Config{}) }
	srv := httptest.NewServer(s.handler(s.newHub(), identify, site))
	t.Cleanup(srv.Close)
	return srv, fake, s
}

func do(t *testing.T, req *http.Request) (*http.Response, string) {
	t.Helper()
	res, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = res.Body.Close() }()
	body, _ := io.ReadAll(res.Body)
	return res, strings.TrimSpace(string(body))
}

func post(t *testing.T, url, contentType string, body io.Reader) (*http.Response, string) {
	t.Helper()
	req, _ := http.NewRequest(http.MethodPost, url, body)
	req.Header.Set("Content-Type", contentType)
	return do(t, req)
}

func get(t *testing.T, h http.Handler, path string) *httptest.ResponseRecorder {
	t.Helper()
	w := httptest.NewRecorder()
	h.ServeHTTP(w, httptest.NewRequest(http.MethodGet, path, nil))
	return w
}

func TestNewServerSettings(t *testing.T) {
	t.Setenv("OPENAI_API_KEY", "sk-test")
	t.Setenv("JUDGE_MODEL", "")
	t.Setenv("TTS", "off")
	t.Setenv("TTS_MODEL", "")
	t.Setenv("TTS_VOICE", "")
	s := newServer()
	if s.judge.APIKey != "sk-test" || s.judge.Model != "gpt-6.3-astra" || s.judge.Effort != "low" {
		t.Errorf("judge = %+v", s.judge)
	}
	if s.tts.APIKey != "" || s.tts.Voice != "marin" || s.tts.Model != "gpt-realtime-2.1-mini" {
		t.Errorf("TTS=off should leave the voice without a key: %+v", s.tts)
	}
}
