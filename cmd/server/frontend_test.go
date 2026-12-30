package main

import (
	"io/fs"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"testing/fstest"

	"github.com/jibanez74/PenguinKaraoke/web"
)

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
