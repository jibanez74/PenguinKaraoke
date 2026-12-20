package errorpage

import (
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"strconv"
	"strings"
	"testing"
)

func TestPagesAndJSON(t *testing.T) {
	for _, tc := range []struct {
		status int
		word   string
		title  string
	}{
		{404, "Lost", "We couldn&#39;t find that page"},
		{500, "Off-key", "Something went wrong"},
		{503, "Soundcheck", "The game isn&#39;t built yet"},
	} {
		w := httptest.NewRecorder()
		Write(w, httptest.NewRequest(http.MethodGet, "/some/page?x=1", nil), tc.status)
		body := w.Body.String()
		if w.Code != tc.status || !strings.HasPrefix(w.Header().Get("Content-Type"), "text/html") {
			t.Errorf("%d: code %d, type %q", tc.status, w.Code, w.Header().Get("Content-Type"))
		}
		for _, want := range []string{tc.word, "<h1 id=\"title\">" + tc.title, "Error " + strconv.Itoa(tc.status), `lang="en"`, `name="robots" content="noindex"`, `/_error/page.css`} {
			if !strings.Contains(body, want) {
				t.Errorf("%d: page lacks %q", tc.status, want)
			}
		}
		if tc.status != 404 && !strings.Contains(body, `href="/some/page?x=1"`) {
			t.Errorf("%d: Reload should reopen the same address", tc.status)
		}
	}

	w := httptest.NewRecorder()
	Write(w, httptest.NewRequest(http.MethodGet, "/api/nope", nil), 404)
	var j map[string]string
	if w.Code != 404 || json.Unmarshal(w.Body.Bytes(), &j) != nil || j["error"] == "" {
		t.Errorf("API error: %d %q", w.Code, w.Body.String())
	}
}

func TestRecover(t *testing.T) {
	boom := Recover(http.HandlerFunc(func(http.ResponseWriter, *http.Request) { panic("boom") }))
	w := httptest.NewRecorder()
	boom.ServeHTTP(w, httptest.NewRequest(http.MethodGet, "/local", nil))
	if w.Code != 500 || !strings.Contains(w.Body.String(), "Off-key") {
		t.Errorf("panic: %d %q", w.Code, w.Body.String())
	}

	// Already answering (a live stream, say): the answer just ends, nothing is appended.
	late := Recover(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.(http.Flusher).Flush()
		_, _ = w.Write([]byte("data: 1\n\n"))
		panic("late")
	}))
	w = httptest.NewRecorder()
	late.ServeHTTP(w, httptest.NewRequest(http.MethodGet, "/api/rooms/events", nil))
	if w.Body.String() != "data: 1\n\n" || !w.Flushed {
		t.Errorf("late panic: %q flushed=%v", w.Body.String(), w.Flushed)
	}

	defer func() {
		if err, _ := recover().(error); !errors.Is(err, http.ErrAbortHandler) {
			t.Error("ErrAbortHandler must pass through")
		}
	}()
	Recover(http.HandlerFunc(func(http.ResponseWriter, *http.Request) { panic(http.ErrAbortHandler) })).
		ServeHTTP(httptest.NewRecorder(), httptest.NewRequest(http.MethodGet, "/", nil))
}

func TestAssets(t *testing.T) {
	h := Assets()
	for path, want := range map[string]int{"/_error/page.css": 200, "/_error/shrikhand.woff2": 200, "/_error/logo.svg": 200, "/_error/page.html": 404} {
		w := httptest.NewRecorder()
		h.ServeHTTP(w, httptest.NewRequest(http.MethodGet, path, nil))
		if w.Code != want {
			t.Errorf("%s: %d, want %d", path, w.Code, want)
		}
	}
}
