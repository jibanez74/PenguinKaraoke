// Package auth identifies players from Tailscale Serve's identity headers.
// They're trusted only on loopback connections, which is where Serve connects
// from: anyone reaching the server over the network gets no identity, whatever they send.
package auth

import (
	"github.com/jibanez74/PenguinKaraoke/internal/strutil"
	"mime"
	"net"
	"net/http"
	"net/url"
	"strings"
	"unicode/utf8"
)

// User is a signed-in player.
type User struct {
	// Login is usually an email address, so it's never sent to anyone. Rooms tell players apart by number.
	Login   string `json:"-"`
	Name    string `json:"name"`
	Picture string `json:"picture,omitempty"`
}

// Config controls where identities may come from.
type Config struct {
	// DevUser ("login" or "login|Name") signs in requests without Tailscale headers. Development only.
	DevUser string
	// AllowDevHeader trusts an X-Dev-User header ("login|Name"). Tests only: anyone could send it.
	AllowDevHeader bool
}

var decoder = new(mime.WordDecoder)

// latin1 reads invalid UTF-8 as ISO-8859-1, HTTP headers' old charset, so "Jos\xe9" becomes "José".
func latin1(s string) string {
	if utf8.ValidString(s) {
		return s
	}
	r := make([]rune, len(s))
	for i := range len(s) {
		r[i] = rune(s[i])
	}
	return string(r)
}

func clean(s string, n int) string {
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
	return strutil.Truncate(s, n)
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
	return User{Login: login, Name: nameFor(login, name)}, true
}

// nameFor is what others see. Without a name of their own, it's the login without the address part.
func nameFor(login, name string) string {
	if name = clean(name, 60); name != "" && name != login {
		return name
	}
	name, _, _ = strings.Cut(login, "@")
	return name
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
			u := User{Login: login, Name: nameFor(login, r.Header.Get("Tailscale-User-Name"))}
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
