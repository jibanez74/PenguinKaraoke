package main

import (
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
		r := httptest.NewRequest("GET", "/", nil)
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
	h := spa(dir)
	for _, path := range []string{"/", "/index.html", "/some/route"} {
		r := httptest.NewRequest("GET", path, nil)
		r.Host = "singword.tail1234.ts.net"
		r.Header.Set("X-Forwarded-Proto", "https")
		w := httptest.NewRecorder()
		h.ServeHTTP(w, r)
		body := w.Body.String()
		if w.Code != http.StatusOK || strings.Contains(body, "__ORIGIN__") || !strings.Contains(body, `href="https://singword.tail1234.ts.net/"`) {
			t.Errorf("%s: code %d body %q", path, w.Code, body)
		}
	}
	w := httptest.NewRecorder()
	h.ServeHTTP(w, httptest.NewRequest("GET", "/og-image.png", nil))
	if w.Body.String() != "png" {
		t.Errorf("static file not served: %q", w.Body.String())
	}
}

func TestRobotsAndSitemap(t *testing.T) {
	r := httptest.NewRequest("GET", "/robots.txt", nil)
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
		r := httptest.NewRequest("GET", path, nil)
		r.Header.Set("Accept-Encoding", "gzip, br")
		w := httptest.NewRecorder()
		h.ServeHTTP(w, r)
		if got := w.Header().Get("Content-Encoding"); got != want {
			t.Errorf("%s: Content-Encoding %q, want %q", path, got, want)
		}
	}
}
