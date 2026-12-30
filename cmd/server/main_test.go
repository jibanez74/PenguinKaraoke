package main

import (
	"bufio"
	"compress/gzip"
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"io"
	"io/fs"
	"net"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"testing"
	"testing/fstest"
	"time"

	"github.com/jibanez74/PenguinKaraoke/internal/auth"
	"github.com/jibanez74/PenguinKaraoke/internal/judge"
	"github.com/jibanez74/PenguinKaraoke/internal/openaitest"
	"github.com/jibanez74/PenguinKaraoke/internal/store"
	"github.com/jibanez74/PenguinKaraoke/internal/testutil"
	"github.com/jibanez74/PenguinKaraoke/web"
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
	s := &server{judge: cfg, tts: judge.SpeakConfig{Config: cfg, Voice: "coral"}, store: testutil.Store(t)}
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

func TestSignInAndSecurityHeaders(t *testing.T) {
	srv, _, _ := app(t)
	req, _ := http.NewRequest(http.MethodGet, srv.URL+"/api/me", nil)
	res, body := do(t, req)
	if body != "null" {
		t.Errorf("signed out: %s", body)
	}
	for _, h := range []string{"X-Content-Type-Options", "Referrer-Policy", "Permissions-Policy", "X-Frame-Options"} {
		if res.Header.Get(h) == "" {
			t.Errorf("missing %s", h)
		}
	}
	// httptest listens on loopback, which is where Tailscale Serve connects from.
	req.Header.Set("Tailscale-User-Login", "jose@example.com")
	req.Header.Set("Tailscale-User-Name", "José")
	if _, body = do(t, req); !strings.Contains(body, `"login":"jose@example.com"`) || !strings.Contains(body, "José") {
		t.Errorf("signed in: %s", body)
	}
}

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

func TestJudgeEndpoint(t *testing.T) {
	srv, fake, _ := app(t)
	judgeWith := func(audio []byte, fields map[string]string) (int, string) {
		body, ct := testutil.Upload(t, audio, fields)
		res, out := post(t, srv.URL+"/api/judge", ct, body)
		return res.StatusCode, out
	}

	code, body := judgeWith([]byte("la la"), map[string]string{"word": " corazón ", "points": "3", "singer": "José", "wordLang": "es", "judgeLang": "es"})
	if code != 200 || !strings.Contains(body, `"pass":true`) {
		t.Fatalf("judge: %d %s", code, body)
	}
	prompt := fake.Requests()[0].Body["input"].([]any)[0].(map[string]any)["content"].([]any)[1].(map[string]any)["text"].(string)
	if !strings.Contains(prompt, `"corazón"`) || !strings.Contains(prompt, "worth 3 point") {
		t.Errorf("prompt = %s", prompt)
	}

	for name, fields := range map[string]map[string]string{
		"no word":       {},
		"word too long": {"word": strings.Repeat("a", maxWordRunes+1)},
	} {
		if code, body := judgeWith([]byte("la la"), fields); code != 400 {
			t.Errorf("%s: %d %s", name, code, body)
		}
	}
	if code, _ := judgeWith(nil, map[string]string{"word": "sol"}); code != 400 {
		t.Errorf("no audio: %d", code)
	}
	fake.Fail(http.StatusInternalServerError, "upstream down")
	if code, body := judgeWith([]byte("la la"), map[string]string{"word": "sol"}); code != 502 || !strings.Contains(body, "upstream down") {
		t.Errorf("upstream failure: %d %s", code, body)
	}
}

func TestRateEndpoint(t *testing.T) {
	srv, fake, _ := app(t)
	words := []string{" love ", "love", "", strings.Repeat("x", maxWordRunes+1), "mofongo"}
	b, _ := json.Marshal(map[string]any{"words": words})
	res, body := post(t, srv.URL+"/api/rate", "application/json", strings.NewReader(string(b)))
	if res.StatusCode != http.StatusOK || body != `{"ratings":[{"word":"love","points":1},{"word":"mofongo","points":2}]}` {
		t.Errorf("rate: %d %s", res.StatusCode, body)
	}
	if res, body := post(t, srv.URL+"/api/rate", "application/json", strings.NewReader(`{"words":[]}`)); body != `{"ratings":[]}` {
		t.Errorf("no words: %d %s", res.StatusCode, body)
	}
	fake.Fail(http.StatusTooManyRequests, "slow down")
	if res, _ := post(t, srv.URL+"/api/rate", "application/json", strings.NewReader(`{"words":["sol"]}`)); res.StatusCode != http.StatusBadGateway {
		t.Errorf("upstream failure: %d", res.StatusCode)
	}
}

func TestSpeakEndpointAndJudgeAdapter(t *testing.T) {
	srv, _, s := app(t)
	res, body := post(t, srv.URL+"/api/speak", "application/json", strings.NewReader(`{"text":"¡Punto para José!"}`))
	if res.StatusCode != http.StatusOK || res.Header.Get("Content-Type") != "audio/mpeg" || !strings.HasPrefix(body, "ID3") {
		t.Errorf("speak: %d %q %q", res.StatusCode, res.Header.Get("Content-Type"), body)
	}
	if res, _ := post(t, srv.URL+"/api/speak", "application/json", strings.NewReader(`{"text":"  "}`)); res.StatusCode != http.StatusBadGateway {
		t.Errorf("nothing to say: %d", res.StatusCode)
	}

	// The rooms reach the same judge and voice through the adapter.
	a := judgeAdapter{s}
	if !a.Available() {
		t.Error("adapter: judge unavailable")
	}
	if v, err := a.Judge(t.Context(), judge.Request{Audio: []byte("x"), MIME: "audio/webm", Word: "sol"}); err != nil || !v.Pass {
		t.Errorf("adapter judge: %+v %v", v, err)
	}
	if mp3, err := a.Speak(t.Context(), "Hola"); err != nil || !strings.HasPrefix(string(mp3), "ID3") {
		t.Errorf("adapter speak: %q %v", mp3, err)
	}
}

func TestNewServerSettings(t *testing.T) {
	t.Setenv("OPENAI_API_KEY", "sk-test")
	t.Setenv("JUDGE_MODEL", "")
	t.Setenv("TTS", "off")
	s := newServer()
	if s.judge.APIKey != "sk-test" || s.judge.Model != "gpt-6.3-astra" || s.judge.Effort != "low" {
		t.Errorf("judge = %+v", s.judge)
	}
	if s.tts.APIKey != "" || s.tts.Voice != "coral" {
		t.Errorf("TTS=off should leave the voice without a key: %+v", s.tts)
	}
}

func TestOrigin(t *testing.T) {
	for _, c := range []struct{ host, proto, fwdHost, want string }{
		{"localhost:8080", "", "", "http://localhost:8080"},
		{"127.0.0.1:8080", "https", "singword.tail1234.ts.net", "https://singword.tail1234.ts.net"},
		{"[::1]:8080", "", "", "http://[::1]:8080"},
		{"evil.com\"><script>", "", "", "http://localhost"},
		{"ok.example", "javascript", "", "http://ok.example"},
	} {
		r := httptest.NewRequest(http.MethodGet, "/", nil)
		r.Host = c.host
		if c.proto != "" {
			r.Header.Set("X-Forwarded-Proto", c.proto)
		}
		if c.fwdHost != "" {
			r.Header.Set("X-Forwarded-Host", c.fwdHost)
		}
		if got := origin(r); got != c.want {
			t.Errorf("origin(host=%q proto=%q fwd=%q) = %q, want %q", c.host, c.proto, c.fwdHost, got, c.want)
		}
	}
}

func TestSPA(t *testing.T) {
	h := spa(site)
	for path, want := range map[string]struct {
		code      int
		canonical string
	}{"/": {200, "/"}, "/index.html": {200, "/"}, "/local/": {200, "/local"}, "/room/abc234": {200, "/room/abc234"}, "/rooms": {200, "/rooms"}, "/about/": {200, "/about"}, "/leaderboard": {200, "/leaderboard"}, "/some/route": {404, "/some/route"}, "/room/x": {404, "/room/x"}} {
		r := httptest.NewRequest(http.MethodGet, path, nil)
		r.Host = "singword.tail1234.ts.net"
		r.Header.Set("X-Forwarded-Proto", "https")
		w := httptest.NewRecorder()
		h.ServeHTTP(w, r)
		const site = "https://singword.tail1234.ts.net"
		if body := w.Body.String(); w.Code != want.code || strings.Contains(body, "__") ||
			!strings.Contains(body, `href="`+site+want.canonical+`"`) || !strings.Contains(body, site+"/og-image.png") {
			t.Errorf("%s: code %d (want %d) body %q", path, w.Code, want.code, body)
		}
	}
	if w := get(t, h, "/og-image.png"); w.Body.String() != "png" {
		t.Errorf("static file: %q", w.Body.String())
	}
	if w := get(t, h, "/sw.js"); w.Body.String() != "self" || w.Header().Get("Cache-Control") != "no-cache" || !strings.Contains(w.Header().Get("Content-Type"), "javascript") {
		t.Errorf("sw.js: %q %v", w.Body.String(), w.Header())
	}
	if w := get(t, h, "/manifest.webmanifest"); w.Header().Get("Content-Type") != "application/manifest+json" || w.Header().Get("Cache-Control") != "no-cache" {
		t.Errorf("manifest: %v", w.Header())
	}
	if w := get(t, h, "/assets/app-123.js"); !strings.Contains(w.Header().Get("Cache-Control"), "immutable") {
		t.Errorf("asset: %v", w.Header())
	}
	if w := get(t, h, "/assets/gone-456.js"); w.Code != http.StatusNotFound {
		t.Errorf("missing asset: %d", w.Code)
	}
	if w := get(t, h, "/api/nope"); w.Code != http.StatusNotFound || w.Header().Get("Content-Type") != "application/json" {
		t.Errorf("unknown API: %d %q", w.Code, w.Header().Get("Content-Type"))
	}
	if w := get(t, h, "/.keep"); w.Code == http.StatusOK && w.Body.Len() == 0 {
		t.Error("/.keep was served as a file")
	}
	if w := get(t, spa(fstest.MapFS{}), "/"); w.Code != http.StatusServiceUnavailable || !strings.Contains(w.Body.String(), "isn&#39;t built yet") {
		t.Errorf("no build: %d %q", w.Code, w.Body.String())
	}
}

func TestFrontEndSource(t *testing.T) {
	t.Setenv("STATIC_DIR", "")
	if _, err := fs.Stat(frontEnd(), ".keep"); err != nil {
		t.Errorf("embedded front end: %v", err)
	}
	if web.Dist() == nil {
		t.Error("no embedded front end")
	}
	dir := t.TempDir()
	if err := os.WriteFile(filepath.Join(dir, "index.html"), []byte("from disk"), 0o644); err != nil {
		t.Fatal(err)
	}
	t.Setenv("STATIC_DIR", dir)
	if w := get(t, spa(frontEnd()), "/"); w.Body.String() != "from disk" {
		t.Errorf("STATIC_DIR: %q", w.Body.String())
	}
}

func TestRobotsAndSitemap(t *testing.T) {
	r := httptest.NewRequest(http.MethodGet, "/robots.txt", nil)
	r.Host = "game.local:8080"
	w := httptest.NewRecorder()
	robots(w, r)
	if !strings.Contains(w.Body.String(), "Sitemap: http://game.local:8080/sitemap.xml") {
		t.Errorf("robots.txt = %q", w.Body.String())
	}
	w = httptest.NewRecorder()
	sitemap(w, r)
	if body := w.Body.String(); !strings.Contains(body, "<loc>http://game.local:8080/</loc>") || !strings.Contains(body, "<loc>http://game.local:8080/about</loc>") {
		t.Errorf("sitemap = %q", w.Body.String())
	}
}

func TestCompress(t *testing.T) {
	text := strings.Repeat("hello ", 200)
	h := compress(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/img":
			w.Header().Set("Content-Type", "image/png")
		case "/events":
			w.Header().Set("Content-Type", "text/event-stream")
		default:
			w.Header().Set("Content-Type", "text/html; charset=utf-8")
		}
		_, _ = w.Write([]byte(text))
		w.(http.Flusher).Flush()
	}))
	for path, want := range map[string]string{"/": "gzip", "/img": "", "/events": ""} {
		r := httptest.NewRequest(http.MethodGet, path, nil)
		r.Header.Set("Accept-Encoding", "gzip, br")
		w := httptest.NewRecorder()
		h.ServeHTTP(w, r)
		if got := w.Header().Get("Content-Encoding"); got != want {
			t.Errorf("%s: Content-Encoding %q, want %q", path, got, want)
		}
		body := w.Body.String()
		if want == "gzip" {
			zr, err := gzip.NewReader(w.Body)
			if err != nil {
				t.Fatal(err)
			}
			b, _ := io.ReadAll(zr)
			body = string(b)
		}
		if body != text {
			t.Errorf("%s: body changed (%d bytes)", path, len(body))
		}
	}
}

func TestDotEnvValues(t *testing.T) {
	for in, want := range map[string]string{
		"sk-abc":                             "sk-abc",
		" low          # low keeps it quick": "low",
		"127.0.0.1:8080\t# loopback":         "127.0.0.1:8080",
		`"a # b"   # note`:                   "a # b",
		`'quoted'`:                           "quoted",
		"pass#word":                          "pass#word",
		"":                                   "",
		`you@example.com|Your Name    # who`: "you@example.com|Your Name",
	} {
		if got := dotEnvValue(in); got != want {
			t.Errorf("dotEnvValue(%q) = %q, want %q", in, got, want)
		}
	}

	// Uncommenting any line of the example file must give a clean value.
	example, err := os.ReadFile("../../.env.example")
	if err != nil {
		t.Fatal(err)
	}
	src := strings.Split(string(example), "\n")
	lines := make([]string, 0, len(src))
	for _, l := range src {
		if strings.HasPrefix(l, "# ") && strings.Contains(l, "=") && !strings.Contains(l, "cp .env") {
			l = strings.TrimPrefix(l, "# ")
		}
		lines = append(lines, l)
	}
	path := filepath.Join(t.TempDir(), ".env")
	if err := os.WriteFile(path, []byte(strings.Join(lines, "\n")), 0o644); err != nil {
		t.Fatal(err)
	}
	for _, k := range []string{"JUDGE_EFFORT", "ADDR", "TTS", "DEV_USER"} {
		t.Setenv(k, "") // restored after the test
		_ = os.Unsetenv(k)
	}
	loadDotEnv(path)
	for k, want := range map[string]string{"JUDGE_EFFORT": "low", "ADDR": "127.0.0.1:8080", "TTS": "on", "DEV_USER": "you@example.com|Your Name"} {
		if got := os.Getenv(k); got != want {
			t.Errorf("%s = %q from .env.example, want %q", k, got, want)
		}
	}
	t.Setenv("ADDR", "kept")
	loadDotEnv(path)
	if os.Getenv("ADDR") != "kept" {
		t.Error(".env overrode a real environment variable")
	}
}

func TestPaidCallsAreLimitedPerPlayer(t *testing.T) {
	for _, c := range []struct {
		path       string
		burst      int
		retryAfter string
		body       func() (io.Reader, string)
	}{
		{"/api/judge", 6, "10", func() (io.Reader, string) {
			return testutil.Upload(t, []byte("la la"), map[string]string{"word": "love"})
		}},
		{"/api/rate", 5, "20", func() (io.Reader, string) { return strings.NewReader(`{"words":["love"]}`), "application/json" }},
		{"/api/speak", 12, "5", func() (io.Reader, string) { return strings.NewReader(`{"text":"Point!"}`), "application/json" }},
	} {
		t.Run(c.path, func(t *testing.T) {
			srv, fake, _ := app(t)
			call := func(login string) (*http.Response, string) {
				body, contentType := c.body()
				req, _ := http.NewRequest(http.MethodPost, srv.URL+c.path, body)
				req.Header.Set("Content-Type", contentType)
				if login != "" {
					req.Header.Set("Tailscale-User-Login", login)
					req.Header.Set("Tailscale-User-Name", login)
				}
				return do(t, req)
			}
			for _, who := range []string{"jose@example.com", ""} {
				for i := range c.burst {
					if res, body := call(who); res.StatusCode != http.StatusOK {
						t.Fatalf("%q call %d: %d %s", who, i+1, res.StatusCode, body)
					}
				}
				res, body := call(who)
				if res.StatusCode != http.StatusTooManyRequests || res.Header.Get("Retry-After") != c.retryAfter || !strings.Contains(body, "try again in "+c.retryAfter+" seconds") {
					t.Errorf("%q call %d: %d Retry-After=%q %s", who, c.burst+1, res.StatusCode, res.Header.Get("Retry-After"), body)
				}
			}
			if res, body := call("raissa@example.com"); res.StatusCode != http.StatusOK {
				t.Errorf("another player was limited too: %d %s", res.StatusCode, body)
			}
			if n, want := len(fake.Requests()), 2*c.burst+1; n != want {
				t.Errorf("OpenAI got %d calls, want %d: refused calls must not reach it", n, want)
			}
		})
	}
}

// started runs serve on a free loopback port and returns its address, a way to stop it, and its result.
func started(t *testing.T, h http.Handler, closeStreams func(), drain time.Duration) (string, context.CancelFunc, <-chan error) {
	t.Helper()
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	ctx, stop := context.WithCancel(context.Background())
	t.Cleanup(stop)
	done := make(chan error, 1)
	go func() { done <- serve(ctx, &http.Server{Handler: h}, ln, closeStreams, drain) }()
	return "http://" + ln.Addr().String(), stop, done
}

func TestServeFinishesRequestsAndClosesStreamsWhenStopped(t *testing.T) {
	s := &server{}
	hub := s.newHub()
	slowStarted := make(chan struct{})
	mux := http.NewServeMux()
	mux.Handle("/", s.handler(hub, func(r *http.Request) (auth.User, bool) { return auth.FromRequest(r, auth.Config{}) }, site))
	mux.HandleFunc("/slow", func(w http.ResponseWriter, _ *http.Request) {
		close(slowStarted)
		time.Sleep(300 * time.Millisecond)
		_, _ = io.WriteString(w, "done")
	})
	base, stop, done := started(t, mux, hub.Close, 5*time.Second)

	req, _ := http.NewRequest(http.MethodGet, base+"/api/rooms/events", nil)
	req.Header.Set("Tailscale-User-Login", "jose@example.com")
	stream, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = stream.Body.Close() }()
	if line, _ := bufio.NewReader(stream.Body).ReadString('\n'); !strings.HasPrefix(line, "data: ") {
		t.Fatalf("stream didn't start: %q", line)
	}
	slow := make(chan string, 1)
	go func() {
		res, err := http.Get(base + "/slow")
		if err != nil {
			slow <- err.Error()
			return
		}
		defer func() { _ = res.Body.Close() }()
		b, _ := io.ReadAll(res.Body)
		slow <- string(b)
	}()
	<-slowStarted

	streamEnded := make(chan error, 1)
	go func() {
		_, err := io.Copy(io.Discard, stream.Body)
		streamEnded <- err
	}()
	stop()
	within := func(what string, ch <-chan error) {
		t.Helper()
		select {
		case err := <-ch:
			if err != nil {
				t.Errorf("%s: %v", what, err)
			}
		case <-time.After(2 * time.Second):
			t.Fatalf("%s: still waiting after 2s", what)
		}
	}
	within("the live stream ending", streamEnded)
	within("serve stopping cleanly", done)
	if got := <-slow; got != "done" {
		t.Errorf("request in progress got %q, want it to finish", got)
	}
	if _, err := http.Get(base + "/api/health"); err == nil {
		t.Error("still taking requests after stopping")
	}
}

func TestServeGivesUpAfterTheDrainTime(t *testing.T) {
	stuck := make(chan struct{})
	t.Cleanup(func() { close(stuck) })
	entered := make(chan struct{})
	base, stop, done := started(t, http.HandlerFunc(func(http.ResponseWriter, *http.Request) {
		close(entered)
		<-stuck
	}), func() {}, 100*time.Millisecond)
	go func() { _, _ = http.Get(base) }()
	<-entered
	stop()
	select {
	case err := <-done:
		if !errors.Is(err, context.DeadlineExceeded) {
			t.Errorf("serve = %v, want it to give up", err)
		}
	case <-time.After(2 * time.Second):
		t.Fatal("serve waited past the drain time")
	}
}

func TestServeReportsAListenerThatFails(t *testing.T) {
	ln, _ := net.Listen("tcp", "127.0.0.1:0")
	_ = ln.Close()
	if err := serve(context.Background(), &http.Server{}, ln, func() {}, time.Second); err == nil {
		t.Error("serve on a closed listener returned no error")
	}
}

func TestWordsEndpoint(t *testing.T) {
	srv, _, s := app(t)
	req, _ := http.NewRequest(http.MethodGet, srv.URL+"/api/words", nil)
	res, body := do(t, req)
	var got, want any
	_ = json.Unmarshal([]byte(body), &got)
	_ = json.Unmarshal(web.DecksJSON, &want)
	if res.StatusCode != http.StatusOK || !reflect.DeepEqual(got, want) {
		t.Errorf("a new database serves the built-in words: %d %.200s", res.StatusCode, body)
	}
	_ = s.store.Close()
	if res, body = do(t, req); res.StatusCode != http.StatusInternalServerError || strings.Contains(body, "sql") {
		t.Errorf("broken database: %d %s", res.StatusCode, body)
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
