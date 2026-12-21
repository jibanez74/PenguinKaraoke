// Package openaitest is a stand-in for the OpenAI API, shared by the Go tests
// and the browser tests (which run it with ./internal/openaitest/fakeopenai).
package openaitest

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"

	"github.com/jibanez74/PenguinKaraoke/internal/judge"
)

// Pass is the verdict the fake gives unless told otherwise.
var Pass = judge.Verdict{Heard: "la la la", Sang: true, WordFound: true, RealSong: true, Song: "A Song", Artist: "Someone", Pass: true, Say: "Points for you!"}

// Request is one call the fake received.
type Request struct {
	Path string
	Auth string
	Body map[string]any
}

// Fake answers the Responses API (judging and rating) and text-to-speech.
type Fake struct {
	mu       sync.Mutex
	verdict  judge.Verdict
	ratings  []judge.Rating
	status   int
	message  string
	requests []Request
}

// New returns a fake that passes every singer and rates words 1, 2, 3, 1, ...
func New() *Fake { return &Fake{verdict: Pass} }

// Start runs a fake for one test and returns it with a judge config pointing at it.
func Start(t testing.TB) (*Fake, judge.Config) {
	t.Helper()
	f := New()
	srv := httptest.NewServer(f)
	t.Cleanup(srv.Close)
	return f, judge.Config{APIKey: "test-key", BaseURL: srv.URL, Model: "test-model"}
}

// SetVerdict changes the verdict for later judge calls.
func (f *Fake) SetVerdict(v judge.Verdict) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.verdict = v
}

// SetRatings makes rating calls return exactly r, whatever was asked.
func (f *Fake) SetRatings(r []judge.Rating) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.ratings = r
}

// Fail makes every later call answer status with an API error message.
func (f *Fake) Fail(status int, message string) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.status, f.message = status, message
}

// Requests returns the calls received so far.
func (f *Fake) Requests() []Request {
	f.mu.Lock()
	defer f.mu.Unlock()
	return append([]Request(nil), f.requests...)
}

func (f *Fake) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	var body map[string]any
	_ = json.NewDecoder(r.Body).Decode(&body)
	f.mu.Lock()
	f.requests = append(f.requests, Request{Path: r.URL.Path, Auth: r.Header.Get("Authorization"), Body: body})
	status, message, verdict, ratings := f.status, f.message, f.verdict, f.ratings
	f.mu.Unlock()

	switch {
	case status != 0:
		w.WriteHeader(status)
		_ = json.NewEncoder(w).Encode(map[string]any{"error": map[string]string{"message": message}})
	case strings.HasSuffix(r.URL.Path, "/audio/speech"):
		w.Header().Set("Content-Type", "audio/mpeg")
		_, _ = w.Write([]byte("ID3 fake mp3"))
	case strings.HasSuffix(r.URL.Path, "/responses"):
		if input, ok := body["input"].(string); ok {
			if ratings == nil {
				ratings = rateAll(input)
			}
			reply(w, map[string]any{"ratings": ratings})
			return
		}
		reply(w, verdict)
	default:
		http.NotFound(w, r)
	}
}

// rateAll rates every word in a "Words: [...]" rating request.
func rateAll(input string) []judge.Rating {
	var words []string
	_ = json.Unmarshal([]byte(strings.TrimPrefix(input, "Words: ")), &words)
	out := make([]judge.Rating, len(words))
	for i, w := range words {
		out[i] = judge.Rating{Word: w, Points: i%3 + 1}
	}
	return out
}

func reply(w http.ResponseWriter, v any) {
	text, _ := json.Marshal(v)
	w.Header().Set("Content-Type", "application/json")
	_ = json.NewEncoder(w).Encode(map[string]any{
		"status": "completed",
		"output": []any{
			map[string]any{"type": "reasoning"},
			map[string]any{"type": "message", "content": []any{map[string]any{"type": "output_text", "text": string(text)}}},
		},
	})
}
