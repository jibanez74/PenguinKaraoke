package main

import (
	"github.com/jibanez74/PenguinKaraoke/web"
	"io/fs"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestOrigin(t *testing.T) {
	cases := []struct {
		host, proto, fwdHost, want string
	}{
		{"localhost:8080", "", "", "http://localhost:8080"},
		{"127.0.0.1:8080", "https", "singword.tail1234.ts.net", "https://singword.tail1234.ts.net"},
		{"[::1]:8080", "", "", "http://[::1]:8080"},
		{"evil.com\"><script>", "", "", "http://localhost"},
		{"ok.example", "javascript", "", "http://ok.example"},
	}
	for _, c := range cases {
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

func TestSPAFillsInOrigin(t *testing.T) {
	dir := t.TempDir()
	page := `<link rel="canonical" href="__ORIGIN__/"><meta property="og:image" content="__ORIGIN__/og-image.png">`
	if err := os.WriteFile(filepath.Join(dir, "index.html"), []byte(page), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dir, "og-image.png"), []byte("png"), 0o644); err != nil {
		t.Fatal(err)
	}
	h := spa(os.DirFS(dir))
	// The app's own pages are 200; any other address gets the app (which shows
	// its "not found" page) with a 404.
	for path, code := range map[string]int{"/": 200, "/index.html": 200, "/local": 200, "/room/abc234": 200, "/some/route": 404, "/room/x": 404, "/rooms": 404} {
		r := httptest.NewRequest(http.MethodGet, path, nil)
		r.Host = "singword.tail1234.ts.net"
		r.Header.Set("X-Forwarded-Proto", "https")
		w := httptest.NewRecorder()
		h.ServeHTTP(w, r)
		body := w.Body.String()
		if w.Code != code || strings.Contains(body, "__ORIGIN__") || !strings.Contains(body, `href="https://singword.tail1234.ts.net/"`) {
			t.Errorf("%s: code %d (want %d) body %q", path, w.Code, code, body)
		}
	}
	w := httptest.NewRecorder()
	h.ServeHTTP(w, httptest.NewRequest(http.MethodGet, "/og-image.png", nil))
	if w.Body.String() != "png" {
		t.Errorf("static file not served: %q", w.Body.String())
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
	if !strings.Contains(w.Body.String(), "<loc>http://game.local:8080/</loc>") {
		t.Errorf("sitemap = %q", w.Body.String())
	}
}

func TestCompressTextOnly(t *testing.T) {
	h := compress(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/img" {
			w.Header().Set("Content-Type", "image/png")
		} else {
			w.Header().Set("Content-Type", "text/html; charset=utf-8")
		}
		_, _ = w.Write([]byte(strings.Repeat("hello ", 200)))
	}))
	for path, want := range map[string]string{"/": "gzip", "/img": ""} {
		r := httptest.NewRequest(http.MethodGet, path, nil)
		r.Header.Set("Accept-Encoding", "gzip, br")
		w := httptest.NewRecorder()
		h.ServeHTTP(w, r)
		if got := w.Header().Get("Content-Encoding"); got != want {
			t.Errorf("%s: Content-Encoding %q, want %q", path, got, want)
		}
	}
}

func TestServiceWorkerFiles(t *testing.T) {
	dir := t.TempDir()
	for name, body := range map[string]string{"index.html": "page", "sw.js": "self", "manifest.webmanifest": "{}", "assets/app-123.js": "js"} {
		p := filepath.Join(dir, name)
		if err := os.MkdirAll(filepath.Dir(p), 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(p, []byte(body), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	h := spa(os.DirFS(dir))
	get := func(path string) *httptest.ResponseRecorder {
		w := httptest.NewRecorder()
		h.ServeHTTP(w, httptest.NewRequest(http.MethodGet, path, nil))
		return w
	}
	if w := get("/sw.js"); w.Body.String() != "self" || w.Header().Get("Cache-Control") != "no-cache" || !strings.Contains(w.Header().Get("Content-Type"), "javascript") {
		t.Errorf("sw.js: %q %v", w.Body.String(), w.Header())
	}
	if w := get("/manifest.webmanifest"); w.Header().Get("Content-Type") != "application/manifest+json" || w.Header().Get("Cache-Control") != "no-cache" {
		t.Errorf("manifest: %v", w.Header())
	}
	if w := get("/assets/app-123.js"); !strings.Contains(w.Header().Get("Cache-Control"), "immutable") {
		t.Errorf("asset: %v", w.Header())
	}
	if w := get("/assets/gone-456.js"); w.Code != http.StatusNotFound {
		t.Errorf("missing asset: %d %q", w.Code, w.Body.String())
	}
	if w := get("/local"); w.Body.String() != "page" {
		t.Errorf("app page: %q", w.Body.String())
	}
}

func TestErrorPages(t *testing.T) {
	// No build yet: the server's own page says so.
	w := httptest.NewRecorder()
	spa(os.DirFS(t.TempDir())).ServeHTTP(w, httptest.NewRequest(http.MethodGet, "/", nil))
	if w.Code != http.StatusServiceUnavailable || !strings.Contains(w.Body.String(), "isn&#39;t built yet") {
		t.Errorf("no build: %d %q", w.Code, w.Body.String())
	}
	// An API address that doesn't exist answers in JSON.
	dir := t.TempDir()
	if err := os.WriteFile(filepath.Join(dir, "index.html"), []byte("page"), 0o644); err != nil {
		t.Fatal(err)
	}
	w = httptest.NewRecorder()
	spa(os.DirFS(dir)).ServeHTTP(w, httptest.NewRequest(http.MethodGet, "/api/nope", nil))
	if w.Code != http.StatusNotFound || w.Header().Get("Content-Type") != "application/json" {
		t.Errorf("unknown API: %d %q %q", w.Code, w.Header().Get("Content-Type"), w.Body.String())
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

	// The example file, with every line uncommented, loads clean values.
	dir := t.TempDir()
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
	path := filepath.Join(dir, ".env")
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
}

func TestFrontEndSource(t *testing.T) {
	// The compiled-in copy is used unless STATIC_DIR points at a folder.
	t.Setenv("STATIC_DIR", "")
	if _, err := fs.Stat(frontEnd(), ".keep"); err != nil {
		t.Errorf("embedded front end: %v", err)
	}
	dir := t.TempDir()
	if err := os.WriteFile(filepath.Join(dir, "index.html"), []byte("from disk"), 0o644); err != nil {
		t.Fatal(err)
	}
	t.Setenv("STATIC_DIR", dir)
	w := httptest.NewRecorder()
	spa(frontEnd()).ServeHTTP(w, httptest.NewRequest(http.MethodGet, "/", nil))
	if w.Body.String() != "from disk" {
		t.Errorf("STATIC_DIR: %q", w.Body.String())
	}
	// The placeholder is never served as a file.
	w = httptest.NewRecorder()
	spa(web.Dist()).ServeHTTP(w, httptest.NewRequest(http.MethodGet, "/.keep", nil))
	if w.Body.Len() == 0 && w.Code == http.StatusOK {
		t.Errorf("/.keep was served as an empty file")
	}
}

func TestHealthcheck(t *testing.T) {
	ok := true
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/api/health" || !ok {
			w.WriteHeader(http.StatusServiceUnavailable)
		}
	}))
	defer srv.Close()
	t.Setenv("ADDR", strings.TrimPrefix(srv.URL, "http://"))
	if got := healthcheck(); got != 0 {
		t.Errorf("healthy server: exit %d", got)
	}
	ok = false
	if got := healthcheck(); got != 1 {
		t.Errorf("unhealthy server: exit %d", got)
	}
	srv.Close()
	if got := healthcheck(); got != 1 {
		t.Errorf("no server: exit %d", got)
	}
	// ":port" listens everywhere; the check calls it over loopback.
	t.Setenv("ADDR", ":9")
	if localURL() != "http://127.0.0.1:9" {
		t.Errorf("localURL for :9 = %s", localURL())
	}
}
