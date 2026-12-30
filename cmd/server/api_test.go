package main

import (
	"encoding/json"
	"io"
	"net/http"
	"reflect"
	"strings"
	"testing"

	"github.com/jibanez74/PenguinKaraoke/internal/judge"
	"github.com/jibanez74/PenguinKaraoke/internal/testutil"
	"github.com/jibanez74/PenguinKaraoke/web"
)

func TestJudgeEndpoint(t *testing.T) {
	srv, fake, _ := app(t)
	judgeWith := func(audio []byte, fields map[string]string) (int, string) {
		body, ct := testutil.Upload(t, audio, fields)
		res, out := post(t, srv.URL+"/api/judge", ct, body)
		return res.StatusCode, out
	}

	code, body := judgeWith([]byte("la la"), map[string]string{"word": " corazón ", "points": "3", "singer": "José", "wordLang": "es", "judgeLang": "es"})
	if code != 200 || !strings.Contains(body, `"pass":true`) {
		t.Fatalf("judge: %d %s", code, body)
	}
	prompt := fake.Requests()[0].Body["input"].([]any)[0].(map[string]any)["content"].([]any)[1].(map[string]any)["text"].(string)
	if !strings.Contains(prompt, `"corazón"`) || !strings.Contains(prompt, "worth 3 point") {
		t.Errorf("prompt = %s", prompt)
	}

	for name, fields := range map[string]map[string]string{
		"no word":       {},
		"word too long": {"word": strings.Repeat("a", maxWordRunes+1)},
	} {
		if code, body := judgeWith([]byte("la la"), fields); code != 400 {
			t.Errorf("%s: %d %s", name, code, body)
		}
	}
	if code, _ := judgeWith(nil, map[string]string{"word": "sol"}); code != 400 {
		t.Errorf("no audio: %d", code)
	}
}

func TestUpstreamErrorsStayInTheLog(t *testing.T) {
	srv, fake, _ := app(t)
	fake.Fail(http.StatusTooManyRequests, "quota of org-123 exceeded")
	upload, multipart := testutil.Upload(t, []byte("la la"), map[string]string{"word": "sol"})
	for path, req := range map[string]struct {
		contentType string
		body        io.Reader
	}{
		"/api/judge": {multipart, upload},
		"/api/rate":  {"application/json", strings.NewReader(`{"words":["sol"]}`)},
		"/api/speak": {"application/json", strings.NewReader(`{"text":"Point!"}`)},
	} {
		res, body := post(t, srv.URL+path, req.contentType, req.body)
		if res.StatusCode != http.StatusBadGateway || !strings.Contains(body, `"error":"`) || strings.Contains(body, "org-123") {
			t.Errorf("%s: %d %s", path, res.StatusCode, body)
		}
	}
}

func TestRateEndpoint(t *testing.T) {
	srv, _, _ := app(t)
	words := []string{" love ", "love", "", strings.Repeat("x", maxWordRunes+1), "mofongo"}
	b, _ := json.Marshal(map[string]any{"words": words})
	res, body := post(t, srv.URL+"/api/rate", "application/json", strings.NewReader(string(b)))
	if res.StatusCode != http.StatusOK || body != `{"ratings":[{"word":"love","points":1},{"word":"mofongo","points":2}]}` {
		t.Errorf("rate: %d %s", res.StatusCode, body)
	}
	if res, body := post(t, srv.URL+"/api/rate", "application/json", strings.NewReader(`{"words":[]}`)); body != `{"ratings":[]}` {
		t.Errorf("no words: %d %s", res.StatusCode, body)
	}
}

func TestSpeakEndpointAndJudgeAdapter(t *testing.T) {
	srv, _, s := app(t)
	res, body := post(t, srv.URL+"/api/speak", "application/json", strings.NewReader(`{"text":"¡Punto para José!"}`))
	if res.StatusCode != http.StatusOK || res.Header.Get("Content-Type") != "audio/wav" || !strings.HasPrefix(body, "RIFF") {
		t.Errorf("speak: %d %q %q", res.StatusCode, res.Header.Get("Content-Type"), body)
	}
	if res, _ := post(t, srv.URL+"/api/speak", "application/json", strings.NewReader(`{"text":"  "}`)); res.StatusCode != http.StatusBadGateway {
		t.Errorf("nothing to say: %d", res.StatusCode)
	}

	// The rooms reach the same judge and voice through the adapter.
	a := judgeAdapter{s}
	if !a.Available() {
		t.Error("adapter: judge unavailable")
	}
	if v, err := a.Judge(t.Context(), judge.Request{Audio: []byte("x"), MIME: "audio/webm", Word: "sol"}); err != nil || !v.Pass {
		t.Errorf("adapter judge: %+v %v", v, err)
	}
	if audio, err := a.Speak(t.Context(), "Hola"); err != nil || !strings.HasPrefix(string(audio), "RIFF") {
		t.Errorf("adapter speak: %q %v", audio, err)
	}
}

func TestPaidCallsAreLimitedPerPlayer(t *testing.T) {
	for _, c := range []struct {
		path       string
		burst      int
		retryAfter string
		body       func() (io.Reader, string)
	}{
		{"/api/judge", 6, "10", func() (io.Reader, string) {
			return testutil.Upload(t, []byte("la la"), map[string]string{"word": "love"})
		}},
		{"/api/rate", 5, "20", func() (io.Reader, string) { return strings.NewReader(`{"words":["love"]}`), "application/json" }},
		{"/api/speak", 12, "5", func() (io.Reader, string) { return strings.NewReader(`{"text":"Point!"}`), "application/json" }},
	} {
		t.Run(c.path, func(t *testing.T) {
			srv, fake, _ := app(t)
			call := func(login string) (*http.Response, string) {
				body, contentType := c.body()
				req, _ := http.NewRequest(http.MethodPost, srv.URL+c.path, body)
				req.Header.Set("Content-Type", contentType)
				if login != "" {
					req.Header.Set("Tailscale-User-Login", login)
					req.Header.Set("Tailscale-User-Name", login)
				}
				return do(t, req)
			}
			for _, who := range []string{"jose@example.com", ""} {
				for i := range c.burst {
					if res, body := call(who); res.StatusCode != http.StatusOK {
						t.Fatalf("%q call %d: %d %s", who, i+1, res.StatusCode, body)
					}
				}
				res, body := call(who)
				if res.StatusCode != http.StatusTooManyRequests || res.Header.Get("Retry-After") != c.retryAfter || !strings.Contains(body, "try again in "+c.retryAfter+" seconds") {
					t.Errorf("%q call %d: %d Retry-After=%q %s", who, c.burst+1, res.StatusCode, res.Header.Get("Retry-After"), body)
				}
			}
			if res, body := call("raissa@example.com"); res.StatusCode != http.StatusOK {
				t.Errorf("another player was limited too: %d %s", res.StatusCode, body)
			}
			if n, want := len(fake.Requests()), 2*c.burst+1; n != want {
				t.Errorf("OpenAI got %d calls, want %d: refused calls must not reach it", n, want)
			}
		})
	}
}

func TestWordsEndpoint(t *testing.T) {
	srv, _, s := app(t)
	req, _ := http.NewRequest(http.MethodGet, srv.URL+"/api/words", nil)
	res, body := do(t, req)
	var got, want any
	_ = json.Unmarshal([]byte(body), &got)
	_ = json.Unmarshal(web.DecksJSON, &want)
	if res.StatusCode != http.StatusOK || !reflect.DeepEqual(got, want) {
		t.Errorf("a new database serves the built-in words: %d %.200s", res.StatusCode, body)
	}
	_ = s.store.Close()
	if res, body = do(t, req); res.StatusCode != http.StatusInternalServerError || strings.Contains(body, "sql") {
		t.Errorf("broken database: %d %s", res.StatusCode, body)
	}
}
