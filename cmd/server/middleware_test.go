package main

import (
	"compress/gzip"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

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
