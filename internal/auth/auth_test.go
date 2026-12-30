package auth

import (
	"net/http"
	"net/http/httptest"
	"testing"
)

func TestTailscaleHeadersOnlyTrustedFromLoopback(t *testing.T) {
	r := httptest.NewRequest(http.MethodGet, "/", nil)
	r.Header.Set("Tailscale-User-Login", "jose@example.com")
	r.Header.Set("Tailscale-User-Name", "=?utf-8?q?Jos=C3=A9_Ib=C3=A1=C3=B1ez?=")
	r.Header.Set("Tailscale-User-Profile-Pic", "https://example.com/me.jpg")

	r.RemoteAddr = "127.0.0.1:51234"
	u, ok := FromRequest(r, Config{})
	if !ok || u.Login != "jose@example.com" || u.Name != "José Ibáñez" || u.Picture != "https://example.com/me.jpg" {
		t.Fatalf("loopback: got %+v %v", u, ok)
	}

	r.RemoteAddr = "100.101.102.103:51234" // straight from the network: headers could be forged
	if u, ok := FromRequest(r, Config{}); ok {
		t.Fatalf("remote request must not be trusted, got %+v", u)
	}
}

func TestNameFallbackAndPictureFilter(t *testing.T) {
	r := httptest.NewRequest(http.MethodGet, "/", nil)
	r.RemoteAddr = "[::1]:4000"
	r.Header.Set("Tailscale-User-Login", "raissa@example.com")
	r.Header.Set("Tailscale-User-Profile-Pic", "javascript:alert(1)")
	for _, name := range []string{"", "raissa@example.com"} {
		r.Header.Set("Tailscale-User-Name", name)
		u, ok := FromRequest(r, Config{})
		if !ok || u.Name != "raissa" || u.Picture != "" {
			t.Fatalf("named %q: got %+v %v", name, u, ok)
		}
	}
}

func TestDevIdentity(t *testing.T) {
	r := httptest.NewRequest(http.MethodGet, "/", nil)
	r.RemoteAddr = "192.168.1.5:1234"
	if _, ok := FromRequest(r, Config{}); ok {
		t.Fatal("no identity expected")
	}
	u, ok := FromRequest(r, Config{DevUser: "dev@local|Dev"})
	if !ok || u.Login != "dev@local" || u.Name != "Dev" {
		t.Fatalf("dev user: %+v", u)
	}
	r.Header.Set("X-Dev-User", "ana@local|Ana")
	if u, _ := FromRequest(r, Config{DevUser: "dev@local"}); u.Login != "dev@local" {
		t.Fatalf("X-Dev-User must be ignored unless allowed, got %+v", u)
	}
	if u, _ := FromRequest(r, Config{AllowDevHeader: true}); u.Login != "ana@local" || u.Name != "Ana" {
		t.Fatalf("X-Dev-User allowed: %+v", u)
	}
}

func TestLatin1NamesFromProxies(t *testing.T) {
	r := httptest.NewRequest(http.MethodGet, "/", nil)
	r.RemoteAddr = "127.0.0.1:1"
	r.Header.Set("Tailscale-User-Login", "jose@example.com")
	r.Header.Set("Tailscale-User-Name", "Jos\xe9")
	if u, _ := FromRequest(r, Config{}); u.Name != "José" {
		t.Fatalf("got %q", u.Name)
	}
}
