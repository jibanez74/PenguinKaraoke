package judge

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestNormalizeMIME(t *testing.T) {
	cases := map[string]string{
		"audio/webm;codecs=opus": "audio/webm",
		"audio/mp4":              "audio/mp4",
		"audio/ogg; codecs=opus": "audio/ogg",
		"video/webm":             "audio/webm",
		"audio/x-wav":            "audio/wav",
	}
	for in, want := range cases {
		got, err := NormalizeMIME(in)
		if err != nil || got != want {
			t.Errorf("NormalizeMIME(%q) = %q, %v; want %q", in, got, err, want)
		}
	}
	if _, err := NormalizeMIME("image/png"); err == nil {
		t.Error("expected an error for image/png")
	}
}

func TestJudgeSendsAudioAndParsesVerdict(t *testing.T) {
	var got map[string]any
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/responses" || r.Header.Get("Authorization") != "Bearer test-key" {
			http.Error(w, "bad request", http.StatusBadRequest)
			return
		}
		_ = json.NewDecoder(r.Body).Decode(&got)
		verdict := `{"heard":"I just called to say I love you","sang":true,"word_found":true,"real_song":true,"song":"I Just Called to Say I Love You","artist":"Stevie Wonder","pass":true,"say":"Point for José!"}`
		_ = json.NewEncoder(w).Encode(map[string]any{
			"status": "completed",
			"output": []any{
				map[string]any{"type": "reasoning"},
				map[string]any{"type": "message", "content": []any{map[string]any{"type": "output_text", "text": verdict}}},
			},
		})
	}))
	defer srv.Close()

	v, err := Judge(context.Background(), Config{APIKey: "test-key", BaseURL: srv.URL, Model: "gpt-6.3-astra", Effort: "low"},
		Request{Audio: []byte("fake-opus"), MIME: "audio/webm;codecs=opus", Word: "love", WordLang: "en", JudgeLang: "es", Singer: "José", Points: 3})
	if err != nil {
		t.Fatal(err)
	}
	if !v.Pass || v.Artist != "Stevie Wonder" {
		t.Fatalf("unexpected verdict: %+v", v)
	}

	if got["model"] != "gpt-6.3-astra" {
		t.Errorf("model = %v", got["model"])
	}
	content := got["input"].([]any)[0].(map[string]any)["content"].([]any)
	audio := content[0].(map[string]any)
	if audio["type"] != "input_audio" || !strings.HasPrefix(audio["audio_url"].(string), "data:audio/webm;base64,") {
		t.Errorf("audio item = %v", audio)
	}
	text := content[1].(map[string]any)["text"].(string)
	if !strings.Contains(text, `"love"`) || !strings.Contains(text, "Spanish") || !strings.Contains(text, "worth 3 point") {
		t.Errorf("prompt missing word, judge language or points: %s", text)
	}
	format := got["text"].(map[string]any)["format"].(map[string]any)
	if format["type"] != "json_schema" || format["strict"] != true {
		t.Errorf("format = %v", format)
	}
}

func TestRateKeepsOnlyAskedWordsWithValidPoints(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var body map[string]any
		_ = json.NewDecoder(r.Body).Decode(&body)
		if !strings.Contains(body["input"].(string), "parachute") {
			http.Error(w, "missing words", http.StatusBadRequest)
			return
		}
		ratings := `{"ratings":[{"word":"love","points":1},{"word":"parachute","points":3},{"word":"extra","points":2},{"word":"mofongo","points":7}]}`
		_ = json.NewEncoder(w).Encode(map[string]any{
			"output": []any{map[string]any{"type": "message", "content": []any{map[string]any{"type": "output_text", "text": ratings}}}},
		})
	}))
	defer srv.Close()
	got, err := Rate(context.Background(), Config{APIKey: "k", BaseURL: srv.URL, Model: "m"}, []string{"love", "parachute", "mofongo"})
	if err != nil {
		t.Fatal(err)
	}
	if len(got) != 2 || got[0] != (Rating{"love", 1}) || got[1] != (Rating{"parachute", 3}) {
		t.Fatalf("ratings = %+v", got)
	}
}

func TestJudgeReportsAPIError(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.WriteHeader(http.StatusTooManyRequests)
		_, _ = io.WriteString(w, `{"error":{"message":"Rate limit reached"}}`)
	}))
	defer srv.Close()
	_, err := Judge(context.Background(), Config{APIKey: "k", BaseURL: srv.URL, Model: "m"},
		Request{Audio: []byte("x"), MIME: "audio/webm", Word: "sol"})
	if err == nil || !strings.Contains(err.Error(), "Rate limit") {
		t.Fatalf("err = %v", err)
	}
}
