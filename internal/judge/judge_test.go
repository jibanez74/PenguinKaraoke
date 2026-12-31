package judge_test

import (
	"bytes"
	"context"
	"io"
	"log"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"testing"

	"github.com/jibanez74/PenguinKaraoke/internal/judge"
	"github.com/jibanez74/PenguinKaraoke/internal/openaitest"
)

var ctx = context.Background()

func TestNormalizeMIME(t *testing.T) {
	for in, want := range map[string]string{
		"audio/webm;codecs=opus": "audio/webm",
		"audio/mp4":              "audio/mp4",
		"audio/ogg; codecs=opus": "audio/ogg",
		"video/webm":             "audio/webm",
		"audio/x-wav":            "audio/wav",
	} {
		if got, err := judge.NormalizeMIME(in); err != nil || got != want {
			t.Errorf("NormalizeMIME(%q) = %q, %v; want %q", in, got, err, want)
		}
	}
	if _, err := judge.NormalizeMIME("image/png"); err == nil {
		t.Error("expected an error for image/png")
	}
}

func TestJudgeSendsAudioAndParsesVerdict(t *testing.T) {
	fake, cfg := openaitest.Start(t)
	cfg.Effort = "low"
	want := openaitest.Pass
	want.Heard, want.Say = "I just called", "Point for José!"
	fake.SetVerdict(want)

	v, err := judge.Judge(ctx, cfg, judge.Request{Audio: []byte("fake-opus"), MIME: "audio/webm;codecs=opus", Word: "love", WordLang: "en", JudgeLang: "es", Singer: "José", Points: 3})
	if err != nil {
		t.Fatal(err)
	}
	if *v != want {
		t.Fatalf("verdict = %+v", v)
	}

	req := fake.Requests()[0]
	if req.Path != "/responses" || req.Auth != "Bearer test-key" || req.Body["model"] != "test-model" {
		t.Errorf("request = %s %q model %v", req.Path, req.Auth, req.Body["model"])
	}
	if req.Body["reasoning"].(map[string]any)["effort"] != "low" {
		t.Errorf("reasoning = %v", req.Body["reasoning"])
	}
	content := req.Body["input"].([]any)[0].(map[string]any)["content"].([]any)
	audio := content[0].(map[string]any)
	if audio["type"] != "input_audio" || !strings.HasPrefix(audio["audio_url"].(string), "data:audio/webm;base64,") {
		t.Errorf("audio item = %v", audio)
	}
	prompt := content[1].(map[string]any)["text"].(string)
	for _, want := range []string{`"love"`, "Spanish", "worth 3 point", "José"} {
		if !strings.Contains(prompt, want) {
			t.Errorf("prompt lacks %q: %s", want, prompt)
		}
	}
	if format := req.Body["text"].(map[string]any)["format"].(map[string]any); format["type"] != "json_schema" || format["strict"] != true {
		t.Errorf("format = %v", format)
	}
}

func TestAPassThatBreaksARuleIsNoRuling(t *testing.T) {
	fake, cfg := openaitest.Start(t)
	for name, tc := range map[string]struct {
		change func(*judge.Verdict)
		ok     bool
	}{
		"every rule met":         {func(*judge.Verdict) {}, true},
		"spoken":                 {func(v *judge.Verdict) { v.Sang = false }, false},
		"half a line":            {func(v *judge.Verdict) { v.FullLine = false }, false},
		"without the word":       {func(v *judge.Verdict) { v.WordFound = false }, false},
		"invented":               {func(v *judge.Verdict) { v.RealSong = false }, false},
		"a song it doesn't name": {func(v *judge.Verdict) { v.Song = "" }, false},
		"wrong lyrics":           {func(v *judge.Verdict) { v.LyricsMatch = false }, false},
	} {
		verdict := openaitest.Pass
		tc.change(&verdict)
		fake.SetVerdict(verdict)
		v, err := judge.Judge(ctx, cfg, judge.Request{Audio: []byte("x"), MIME: "audio/webm", Word: "sol"})
		if (err == nil) != tc.ok || (tc.ok && !v.Pass) {
			t.Errorf("%s: %+v, %v", name, v, err)
		}
	}
}

// The model fills the fields in the order they're sent, so the ruling has to come after the checks.
func TestTheRulingIsAskedForAfterEveryCheck(t *testing.T) {
	var sent []byte
	srv := httptest.NewServer(http.HandlerFunc(func(_ http.ResponseWriter, r *http.Request) { sent, _ = io.ReadAll(r.Body) }))
	defer srv.Close()
	_, _ = judge.Judge(ctx, judge.Config{APIKey: "k", BaseURL: srv.URL}, judge.Request{Audio: []byte("x"), MIME: "audio/webm", Word: "sol"})

	last := -1
	for _, field := range []string{"heard", "song", "artist", "sang", "full_line", "word_found", "real_song", "lyrics_match", "pass", "say"} {
		at := bytes.Index(sent, []byte(`"`+field+`":{`))
		if at <= last {
			t.Errorf("%q is missing or out of order in %s", field, sent)
		}
		last = at
	}
}

func TestJudgeRejectsBadInput(t *testing.T) {
	_, cfg := openaitest.Start(t)
	for name, tc := range map[string]struct {
		cfg judge.Config
		req judge.Request
	}{
		"no key":    {judge.Config{BaseURL: cfg.BaseURL}, judge.Request{Audio: []byte("x"), MIME: "audio/webm", Word: "sol"}},
		"no audio":  {cfg, judge.Request{MIME: "audio/webm", Word: "sol"}},
		"not audio": {cfg, judge.Request{Audio: []byte("x"), MIME: "image/png", Word: "sol"}},
		"too big":   {cfg, judge.Request{Audio: make([]byte, judge.MaxAudioBytes+1), MIME: "audio/webm", Word: "sol"}},
		"no word":   {cfg, judge.Request{Audio: []byte("x"), MIME: "audio/webm"}},
	} {
		if _, err := judge.Judge(ctx, tc.cfg, tc.req); err == nil {
			t.Errorf("%s: no error", name)
		}
	}
}

func TestAPIErrorsAreReported(t *testing.T) {
	fake, cfg := openaitest.Start(t)
	fake.Fail(http.StatusTooManyRequests, "Rate limit reached")
	if _, err := judge.Judge(ctx, cfg, judge.Request{Audio: []byte("x"), MIME: "audio/webm", Word: "sol"}); err == nil || !strings.Contains(err.Error(), "Rate limit") {
		t.Errorf("Judge: %v", err)
	}
	if _, err := judge.Rate(ctx, cfg, []string{"sol"}); err == nil || !strings.Contains(err.Error(), "Rate limit") {
		t.Errorf("Rate: %v", err)
	}
	if _, err := judge.Speak(ctx, judge.SpeakConfig{Config: cfg}, "Hola"); err == nil || !strings.Contains(err.Error(), "Rate limit") {
		t.Errorf("Speak: %v", err)
	}
}

func TestRateKeepsOnlyAskedWordsWithValidPoints(t *testing.T) {
	fake, cfg := openaitest.Start(t)
	fake.SetRatings([]judge.Rating{{Word: "love", Points: 1}, {Word: "parachute", Points: 3}, {Word: "extra", Points: 2}, {Word: "mofongo", Points: 7}})
	got, err := judge.Rate(ctx, cfg, []string{"love", "parachute", "mofongo"})
	if err != nil {
		t.Fatal(err)
	}
	if len(got) != 2 || got[0] != (judge.Rating{Word: "love", Points: 1}) || got[1] != (judge.Rating{Word: "parachute", Points: 3}) {
		t.Fatalf("ratings = %+v", got)
	}
	if input := fake.Requests()[0].Body["input"].(string); !strings.Contains(input, `"parachute"`) {
		t.Errorf("input = %q", input)
	}

	if got, err := judge.Rate(ctx, cfg, nil); got != nil || err != nil || len(fake.Requests()) != 1 {
		t.Errorf("no words should make no call: %v %v", got, err)
	}
}

func TestSpeak(t *testing.T) {
	fake, cfg := openaitest.Start(t)
	audio, err := judge.Speak(ctx, judge.SpeakConfig{Config: cfg, Voice: "marin"}, "  "+strings.Repeat("ñ", 500)+"  ")
	if err != nil {
		t.Fatal(err)
	}
	wantHeader := "RIFF\x28\x00\x00\x00WAVEfmt \x10\x00\x00\x00\x01\x00\x01\x00\xc0\x5d\x00\x00\x80\xbb\x00\x00\x02\x00\x10\x00data\x04\x00\x00\x00"
	if want := wantHeader + string(openaitest.Speech); string(audio) != want {
		t.Errorf("audio = %q, want %q", audio, want)
	}

	req := fake.Requests()[0]
	if req.Path != "/realtime" || req.Query.Get("model") != "test-model" || req.Auth != "Bearer test-key" {
		t.Errorf("connection = %s %v %q", req.Path, req.Query, req.Auth)
	}
	if text := openaitest.SpeechText(req.Body); text != strings.Repeat("ñ", 400) {
		t.Errorf("text should be trimmed and cut to 400 characters, got %q", text)
	}
	response := req.Body["response"].(map[string]any)
	output := response["audio"].(map[string]any)["output"].(map[string]any)
	if req.Body["type"] != "response.create" || output["voice"] != "marin" || response["conversation"] != "none" {
		t.Errorf("request = %v", req.Body)
	}

	if _, err := judge.Speak(ctx, judge.SpeakConfig{Config: cfg}, "   "); err == nil {
		t.Error("empty text: no error")
	}
	if n := len(fake.Requests()); n != 1 {
		t.Errorf("empty text should make no call, got %d calls", n)
	}
}

func TestSpeakNeverReturnsHalfALine(t *testing.T) {
	sound := openaitest.SpeechDelta(openaitest.Speech)
	for name, tc := range map[string]struct {
		events []any
		want   string
	}{
		"an error":      {[]any{sound, map[string]any{"type": "error", "error": map[string]any{"message": "no such voice"}}}, "no such voice"},
		"cut off":       {[]any{sound, openaitest.SpeechDone("incomplete")}, "incomplete: max_output_tokens"},
		"hung up":       {[]any{sound}, "reading speech"},
		"silence":       {[]any{openaitest.SpeechDone("completed")}, "broken"},
		"half a sample": {[]any{openaitest.SpeechDelta([]byte{1}), openaitest.SpeechDone("completed")}, "broken"},
		"not base64":    {[]any{map[string]any{"type": "response.output_audio.delta", "delta": "?"}}, "base64"},
	} {
		t.Run(name, func(t *testing.T) {
			fake, cfg := openaitest.Start(t)
			fake.Speak(tc.events...)
			audio, err := judge.Speak(ctx, judge.SpeakConfig{Config: cfg}, "Hola")
			if audio != nil || err == nil || !strings.Contains(err.Error(), tc.want) {
				t.Errorf("got %q, %v; want an error with %q", audio, err, tc.want)
			}
		})
	}
}

func TestSpeakLogsChangedWords(t *testing.T) {
	for said, logged := range map[string]bool{
		"¡dos puntos para josé":        false,
		"¡Claro! Dos puntos para José": true,
	} {
		fake, cfg := openaitest.Start(t)
		fake.Speak(openaitest.SpeechDelta(openaitest.Speech), openaitest.SpeechTranscript(said), openaitest.SpeechDone("completed"))
		var out bytes.Buffer
		log.SetOutput(&out)
		_, err := judge.Speak(ctx, judge.SpeakConfig{Config: cfg}, "¡Dos puntos, para José!")
		log.SetOutput(os.Stderr)
		if err != nil {
			t.Fatal(err)
		}
		if got := strings.Contains(out.String(), "instead of"); got != logged {
			t.Errorf("%q: logged = %v, want %v (%s)", said, got, logged, out.String())
		}
	}
}
