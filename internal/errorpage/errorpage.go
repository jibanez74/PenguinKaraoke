// Package errorpage draws the server's own error pages, in the game's design,
// for when the React app can't load: a crash on the server, or a front end
// that hasn't been built. API requests get the same errors as JSON instead.
package errorpage

import (
	"bytes"
	"embed"
	"errors"
	"github.com/jibanez74/PenguinKaraoke/internal/httpx"
	"html/template"
	"io/fs"
	"log"
	"net/http"
	"strings"
)

//go:embed static
var files embed.FS

// Prefix is where the pages' stylesheet, fonts and logo are served.
const Prefix = "/_error/"

var page = template.Must(template.ParseFS(files, "static/page.html"))

type action struct {
	Label string
	Href  string
	Icon  template.HTML
}

type content struct {
	Status  int
	Word    string // on the card, like the words in the deck
	Title   string
	Message string
	Actions []action
}

const (
	iconRestart template.HTML = `<path d="M4.5 12a7.5 7.5 0 1 0 2.2-5.3L4.5 9M4.5 4v5h5" />`
	iconPlayers template.HTML = `<circle cx="9" cy="7.5" r="3.5" fill="currentColor" stroke="none" /><path d="M2.8 20c.5-3.6 2.9-5.8 6.2-5.8s5.7 2.2 6.2 5.8" /><circle cx="17" cy="8.5" r="2.6" /><path d="M17.5 13.6c2.2.3 3.5 2 3.8 4.6" />`
)

func pageFor(status int, r *http.Request) content {
	reload := action{"Reload", r.URL.RequestURI(), iconRestart}
	rooms := action{"Go to the rooms", "/", iconPlayers}
	switch status {
	case http.StatusNotFound:
		return content{status, "Lost", "We couldn't find that page", "The address may be mistyped, or the link is old.", []action{rooms}}
	case http.StatusServiceUnavailable:
		return content{status, "Soundcheck", "The game isn't built yet", "The server is running, but the app hasn't been built. Run make build, then reload.", []action{reload}}
	default:
		return content{status, "Off-key", "Something went wrong", "The game server hit an error. Try again in a moment, and if it keeps happening, restart the server.", []action{reload, rooms}}
	}
}

// Write answers with an error page, or with JSON {"error": "..."} for the API.
func Write(w http.ResponseWriter, r *http.Request, status int) {
	h := w.Header()
	h.Del("Content-Length")
	h.Del("Content-Encoding")
	h.Set("Cache-Control", "no-store")
	if strings.HasPrefix(r.URL.Path, "/api/") {
		httpx.Error(w, status, pageFor(status, r).Title)
		return
	}
	var buf bytes.Buffer
	if err := page.Execute(&buf, pageFor(status, r)); err != nil {
		http.Error(w, http.StatusText(status), status)
		return
	}
	h.Set("Content-Type", "text/html; charset=utf-8")
	w.WriteHeader(status)
	_, _ = w.Write(buf.Bytes())
}

// Assets serves the pages' stylesheet, fonts and logo under Prefix.
func Assets() http.Handler {
	sub, _ := fs.Sub(files, "static")
	server := http.StripPrefix(Prefix, http.FileServerFS(sub))
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if strings.HasSuffix(r.URL.Path, ".html") {
			http.NotFound(w, r) // the template itself isn't a page
			return
		}
		w.Header().Set("Cache-Control", "public, max-age=86400")
		server.ServeHTTP(w, r)
	})
}

// Recover turns a panic in a handler into the 500 page instead of a dropped
// connection. If the handler had already started its answer, it ends there.
func Recover(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		tw := &tracker{ResponseWriter: w}
		defer func() {
			v := recover()
			if v == nil {
				return
			}
			if err, ok := v.(error); ok && errors.Is(err, http.ErrAbortHandler) {
				panic(v) // net/http's own way to abort a response: let it through
			}
			log.Printf("panic serving %s %s: %v", r.Method, r.URL.Path, v)
			if !tw.started {
				Write(w, r, http.StatusInternalServerError)
			}
		}()
		next.ServeHTTP(tw, r)
	})
}

// tracker notes whether the answer has started. It keeps Flush working
// for the live (Server-Sent Events) streams.
type tracker struct {
	http.ResponseWriter
	started bool
}

func (t *tracker) WriteHeader(code int) {
	t.started = true
	t.ResponseWriter.WriteHeader(code)
}

func (t *tracker) Write(b []byte) (int, error) {
	t.started = true
	return t.ResponseWriter.Write(b)
}

func (t *tracker) Flush() {
	t.started = true
	if f, ok := t.ResponseWriter.(http.Flusher); ok {
		f.Flush()
	}
}

func (t *tracker) Unwrap() http.ResponseWriter { return t.ResponseWriter }
