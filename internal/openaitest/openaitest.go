// Package openaitest is a stand-in for the OpenAI API, shared by the Go tests
// and the browser tests (which run it with ./internal/openaitest/fakeopenai).
package openaitest

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"sync"
	"testing"

	"github.com/coder/websocket"
	"github.com/coder/websocket/wsjson"

	"github.com/jibanez74/PenguinKaraoke/internal/judge"
)

// Pass is the verdict the fake gives unless told otherwise.
var Pass = judge.Verdict{Heard: "la la la", Song: "A Song", Artist: "Someone", Sang: true, FullLine: true, WordFound: true, RealSong: true, LyricsMatch: true, Pass: true, Say: "Points for you!"}

// Request is one call the fake received.
type Request struct {
	Path  string
	Query url.Values
	Auth  string
	Body  map[string]any
}

// Speech is the sound the fake makes: two 16-bit samples.
var Speech = []byte{1, 0, 2, 0}

// Fake answers the Responses API (judging and rating), and speaks over the Realtime API.
type Fake struct {
	mu       sync.Mutex
	verdict  judge.Verdict
	ratings  []judge.Rating
	status   int
	message  string
	speech   []any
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

// Speak makes later speech requests get exactly these events, after which the connection closes.
func (f *Fake) Speak(events ...any) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.speech = events
}

// Requests returns the calls received so far.
func (f *Fake) Requests() []Request {
	f.mu.Lock()
	defer f.mu.Unlock()
	return append([]Request(nil), f.requests...)
}

func (f *Fake) record(r *http.Request, body map[string]any) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.requests = append(f.requests, Request{Path: r.URL.Path, Query: r.URL.Query(), Auth: r.Header.Get("Authorization"), Body: body})
}

func (f *Fake) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	f.mu.Lock()
	status, message, verdict, ratings, speech := f.status, f.message, f.verdict, f.ratings, f.speech
	f.mu.Unlock()
	if status == 0 && strings.HasSuffix(r.URL.Path, "/realtime") {
		f.speak(w, r, speech)
		return
	}
	var body map[string]any
	_ = json.NewDecoder(r.Body).Decode(&body)
	f.record(r, body)

	switch {
	case status != 0:
		w.WriteHeader(status)
		_ = json.NewEncoder(w).Encode(map[string]any{"error": map[string]string{"message": message}})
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

// speak answers one response.create, by saying its text unless told what to send.
func (f *Fake) speak(w http.ResponseWriter, r *http.Request, events []any) {
	conn, err := websocket.Accept(w, r, nil)
	if err != nil {
		return
	}
	defer func() { _ = conn.Close(websocket.StatusNormalClosure, "") }()
	var body map[string]any
	if wsjson.Read(r.Context(), conn, &body) != nil {
		return
	}
	f.record(r, body)
	if events == nil {
		events = []any{SpeechDelta(Speech[:2]), SpeechDelta(Speech[2:]), SpeechTranscript(SpeechText(body)), SpeechDone("completed")}
	}
	for _, ev := range events {
		if wsjson.Write(r.Context(), conn, ev) != nil {
			return
		}
	}
}

// SpeechDelta is the event that carries a piece of sound.
func SpeechDelta(pcm []byte) any {
	return map[string]any{"type": "response.output_audio.delta", "delta": pcm} // []byte becomes base64
}

// SpeechTranscript is the event that tells what was said.
func SpeechTranscript(said string) any {
	return map[string]any{"type": "response.output_audio_transcript.done", "transcript": said}
}

// SpeechText is the line a response.create asks for.
func SpeechText(body map[string]any) string {
	var req struct {
		Response struct {
			Input []struct {
				Content []struct{ Text string }
			}
		}
	}
	raw, _ := json.Marshal(body)
	if json.Unmarshal(raw, &req) != nil || len(req.Response.Input) != 1 || len(req.Response.Input[0].Content) != 1 {
		return ""
	}
	return req.Response.Input[0].Content[0].Text
}

// SpeechDone is the event that ends an answer.
func SpeechDone(status string) any {
	return map[string]any{"type": "response.done", "response": map[string]any{"status": status, "status_details": map[string]any{"reason": "max_output_tokens"}}}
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
