// Package auth identifies players by their Tailscale identity.
//
// `tailscale serve` proxies requests from tailnet users to this server and adds
// Tailscale-User-Login / -Name / -Profile-Pic headers, removing any copies the
// visitor sent. Those headers are only trustworthy on requests that came through
// Serve, which connects from the same machine, so they are honoured only on
// loopback connections. Anyone reaching the server directly over the network
// gets no identity, whatever headers they send.
package auth

import (
	"mime"
	"net"
	"net/http"
	"net/url"
	"strings"
	"unicode/utf8"
)

// User is a signed-in player.
type User struct {
	Login   string `json:"login"`
	Name    string `json:"name"`
	Picture string `json:"picture,omitempty"`
}

// Config controls where identities may come from.
type Config struct {
	// DevUser, when set, is the identity used for requests without Tailscale
	// headers (local development). "login" or "login|Display Name".
	DevUser string
	// AllowDevHeader lets an X-Dev-User header ("login|Name") pick the identity,
	// so tests and developers can act as several players. Never enable in production.
	AllowDevHeader bool
}

var decoder = new(mime.WordDecoder)

// latin1 reads bytes that aren't valid UTF-8 as ISO-8859-1, the historical
// charset of HTTP headers, so "Jos\xe9" becomes "José".
func latin1(s string) string {
	if utf8.ValidString(s) {
		return s
	}
	r := make([]rune, len(s))
	for i := 0; i < len(s); i++ {
		r[i] = rune(s[i])
	}
	return string(r)
}

func clean(s string, max int) string {
	s = latin1(s)
	if d, err := decoder.DecodeHeader(s); err == nil {
		s = d // Tailscale encodes non-ASCII names (RFC 2047)
	}
	s = strings.TrimSpace(strings.Map(func(r rune) rune {
		if r < 32 || r == 127 {
			return -1
		}
		return r
	}, s))
	if utf8.RuneCountInString(s) > max {
		s = string([]rune(s)[:max])
	}
	return s
}

func isLoopback(remoteAddr string) bool {
	host, _, err := net.SplitHostPort(remoteAddr)
	if err != nil {
		host = remoteAddr
	}
	ip := net.ParseIP(host)
	return ip != nil && ip.IsLoopback()
}

func fromPair(s string) (User, bool) {
	login, name, _ := strings.Cut(s, "|")
	login = clean(login, 120)
	if login == "" {
		return User{}, false
	}
	name = clean(name, 60)
	if name == "" {
		name, _, _ = strings.Cut(login, "@")
	}
	return User{Login: login, Name: name}, true
}

// FromRequest returns the visitor's identity, if there is a trustworthy one.
func FromRequest(r *http.Request, cfg Config) (User, bool) {
	if cfg.AllowDevHeader {
		if u, ok := fromPair(r.Header.Get("X-Dev-User")); ok {
			return u, true
		}
	}
	if isLoopback(r.RemoteAddr) {
		if login := clean(r.Header.Get("Tailscale-User-Login"), 120); login != "" {
			u := User{Login: login, Name: clean(r.Header.Get("Tailscale-User-Name"), 60)}
			if u.Name == "" {
				u.Name, _, _ = strings.Cut(login, "@")
			}
			if pic := strings.TrimSpace(r.Header.Get("Tailscale-User-Profile-Pic")); pic != "" {
				if p, err := url.Parse(pic); err == nil && p.Scheme == "https" && p.Host != "" {
					u.Picture = p.String()
				}
			}
			return u, true
		}
	}
	if cfg.DevUser != "" {
		return fromPair(cfg.DevUser)
	}
	return User{}, false
}
