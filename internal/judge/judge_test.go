package judge_test

import (
	"context"
	"io"
	"net/http"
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
	want := judge.Verdict{Heard: "I just called", Sang: true, WordFound: true, RealSong: true, Song: "I Just Called to Say I Love You", Artist: "Stevie Wonder", Pass: true, Say: "Point for José!"}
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

func TestPassNeedsSingingAndTheWord(t *testing.T) {
	fake, cfg := openaitest.Start(t)
	for name, tc := range map[string]struct {
		sang, wordFound, realSong, want bool
	}{
		"all three":              {true, true, true, true},
		"spoken":                 {false, true, true, false},
		"without the word":       {true, false, true, false},
		"a song it doesn't know": {true, true, false, true}, // the judge gives those the benefit of the doubt
	} {
		fake.SetVerdict(judge.Verdict{Sang: tc.sang, WordFound: tc.wordFound, RealSong: tc.realSong, Pass: true})
		v, err := judge.Judge(ctx, cfg, judge.Request{Audio: []byte("x"), MIME: "audio/webm", Word: "sol"})
		if err != nil {
			t.Fatal(err)
		}
		if v.Pass != tc.want {
			t.Errorf("%s: pass = %v, want %v", name, v.Pass, tc.want)
		}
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
	if _, err := judge.Speak(ctx, judge.SpeakConfig{Config: cfg}, "Hola"); err == nil {
		t.Error("Speak: no error")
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
	audio, err := judge.Speak(ctx, judge.SpeakConfig{Config: cfg, Voice: "coral"}, "  "+strings.Repeat("ñ", 500)+"  ")
	if err != nil {
		t.Fatal(err)
	}
	b, _ := io.ReadAll(audio)
	_ = audio.Close()
	if !strings.HasPrefix(string(b), "ID3") {
		t.Errorf("audio = %q", b)
	}
	req := fake.Requests()[0]
	if req.Path != "/audio/speech" || req.Body["voice"] != "coral" || req.Body["response_format"] != "mp3" {
		t.Errorf("request = %s %v", req.Path, req.Body)
	}
	if n := len([]rune(req.Body["input"].(string))); n != 400 {
		t.Errorf("text should be trimmed and cut to 400 characters, got %d", n)
	}

	if _, err := judge.Speak(ctx, judge.SpeakConfig{Config: cfg}, "   "); err == nil {
		t.Error("empty text: no error")
	}
}
