package rooms

import (
	"bufio"
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/jibanez74/PenguinKaraoke/internal/auth"
	"github.com/jibanez74/PenguinKaraoke/internal/testutil"
)

// api serves the hub's routes, signing requests in by an X-Test-User login.
func api(t *testing.T, h *Hub) *httptest.Server {
	t.Helper()
	users := map[string]auth.User{jose.Login: jose, raissa.Login: raissa, ana.Login: ana}
	mux := http.NewServeMux()
	h.Routes(mux, func(r *http.Request) (auth.User, bool) {
		u, ok := users[r.Header.Get("X-Test-User")]
		return u, ok
	})
	srv := httptest.NewServer(mux)
	t.Cleanup(srv.Close)
	return srv
}

// call makes one request as u (zero User: signed out) and returns the status and body.
func call(t *testing.T, srv *httptest.Server, u auth.User, method, path string, body any) (int, string) {
	t.Helper()
	var rd io.Reader
	ct := "application/json"
	switch b := body.(type) {
	case nil:
	case string:
		rd = strings.NewReader(b)
	case []byte:
		rd, ct = testutil.Upload(t, b, nil)
	default:
		j, _ := json.Marshal(b)
		rd = bytes.NewReader(j)
	}
	req, _ := http.NewRequest(method, srv.URL+path, rd)
	req.Header.Set("Content-Type", ct)
	req.Header.Set("X-Test-User", u.Login)
	res, err := srv.Client().Do(req)
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = res.Body.Close() }()
	out, _ := io.ReadAll(res.Body)
	return res.StatusCode, strings.TrimSpace(string(out))
}

func expect(t *testing.T, what string, got, want int, body string) {
	t.Helper()
	if got != want {
		t.Errorf("%s: status %d, want %d (%s)", what, got, want, body)
	}
}

func TestLoginsStayOnTheServer(t *testing.T) {
	h, id := lobby(t, &fakeJudge{available: true, pass: true}, DefaultSettings())
	srv := api(t, h)
	sub, stop, _ := h.Watch(id, raissa)
	defer stop()
	check := func(when string) {
		t.Helper()
		_, me := call(t, srv, jose, "GET", "/api/me", nil)
		list, _ := json.Marshal(h.summaries())
		for what, sent := range map[string]string{"who's signed in": me, "the room": string(<-sub.C), "the room list": string(list)} {
			if strings.Contains(sent, "@") {
				t.Errorf("%s, %s has a login: %s", when, what, sent)
			}
		}
	}
	check("in the lobby")
	_ = h.Start(id, jose)
	waitFor(t, h, id, "singing", stage(StageSinging))
	_ = h.Submit(id, jose, 1, []byte("x"), "audio/webm")
	waitFor(t, h, id, "a finished round", func(v RoomView) bool { return len(v.Rounds) > 0 })
	check("during a game")
	_ = h.End(id, jose)
	check("after it")
}

func TestSpeechErrorsStayInTheLog(t *testing.T) {
	h, id := lobby(t, &fakeJudge{available: true, pass: true, speakErr: errors.New("quota of org-123 exceeded")}, DefaultSettings())
	_ = h.Start(id, jose)
	waitFor(t, h, id, "singing", stage(StageSinging))
	_ = h.Submit(id, jose, 1, []byte("x"), "audio/webm")
	waitFor(t, h, id, "verdict", stage(StageVerdict))
	code, body := call(t, api(t, h), jose, "GET", "/api/rooms/"+id+"/turns/1/speech", nil)
	expect(t, "speech", code, 502, body)
	if strings.Contains(body, "org-123") {
		t.Errorf("players see OpenAI's details: %s", body)
	}
}

func TestHTTPRoomLifecycle(t *testing.T) {
	h := newTestHub(t, &fakeJudge{available: true, pass: true})
	srv := api(t, h)
	nobody := auth.User{}

	code, body := call(t, srv, nobody, "GET", "/api/me", nil)
	expect(t, "me, signed out", code, 200, body)
	if body != "null" {
		t.Errorf("me, signed out = %s", body)
	}
	if _, body = call(t, srv, jose, "GET", "/api/me", nil); !strings.Contains(body, jose.Name) {
		t.Errorf("me = %s", body)
	}
	code, body = call(t, srv, nobody, "POST", "/api/rooms", map[string]string{"name": "x"})
	expect(t, "create, signed out", code, 401, body)
	code, body = call(t, srv, jose, "POST", "/api/rooms", "{not json")
	expect(t, "create, bad JSON", code, 400, body)

	code, body = call(t, srv, jose, "POST", "/api/rooms", map[string]string{"name": "Friday karaoke"})
	expect(t, "create", code, 201, body)
	var created struct{ ID string }
	_ = json.Unmarshal([]byte(body), &created)
	room := "/api/rooms/" + created.ID

	for _, step := range []struct {
		what   string
		user   auth.User
		method string
		path   string
		body   any
		want   int
	}{
		{"join", raissa, "POST", room + "/join", nil, 204},
		{"join, then leave", ana, "POST", room + "/join", nil, 204},
		{"leave", ana, "POST", room + "/leave", nil, 204},
		{"read", ana, "GET", room, nil, 204},
		{"read, signed out", nobody, "GET", room, nil, 401},
		{"read, unknown room", raissa, "GET", "/api/rooms/nope", nil, 404},
		{"unknown room", raissa, "POST", "/api/rooms/nope/join", nil, 404},
		{"settings, guest", raissa, "PUT", room + "/settings", DefaultSettings(), 403},
		{"settings, invalid", jose, "PUT", room + "/settings", Settings{Langs: []string{"en"}, Secs: 7}, 400},
		{"settings", jose, "PUT", room + "/settings", Settings{Langs: []string{"es"}, Secs: 30, Target: 10, JudgeLang: "es"}, 204},
		{"own decks", raissa, "PUT", room + "/my-decks", map[string][]string{"langs": {"pt"}}, 204},
		{"own decks, not a player", ana, "PUT", room + "/my-decks", map[string][]string{"langs": {"pt"}}, 403},
		{"remove, guest", raissa, "POST", room + "/remove", map[string]int{"player": anaID}, 403},
		{"remove", jose, "POST", room + "/remove", map[string]int{"player": anaID}, 204},
		{"start, guest", raissa, "POST", room + "/start", nil, 403},
		{"start", jose, "POST", room + "/start", nil, 204},
		{"join mid-game", ana, "POST", room + "/join", nil, 409},
		{"leave mid-game", raissa, "POST", room + "/leave", nil, 409},
		{"end, not a player", ana, "POST", room + "/end", nil, 403},
		{"stale turn", jose, "POST", room + "/turns/99/new-word", nil, 409},
	} {
		code, body := call(t, srv, step.user, step.method, step.path, step.body)
		expect(t, step.what, code, step.want, body)
	}

	v := waitFor(t, h, created.ID, "singing", stage(StageSinging))
	singer, other := singerOf(v), jose
	if singer == jose {
		other = raissa
	}
	turn := fmt.Sprintf("%s/turns/%d", room, v.Turn.N)
	if code, body := call(t, srv, other, "POST", turn+"/recording", []byte("la la")); code < 400 {
		t.Errorf("recording from the wrong player: status %d %s", code, body)
	}
	code, body = call(t, srv, singer, "POST", turn+"/recording", "not a form")
	expect(t, "recording, not a form", code, 400, body)
	code, body = call(t, srv, singer, "POST", turn+"/recording", []byte("la la"))
	expect(t, "recording", code, 202, body)

	waitFor(t, h, created.ID, "verdict", stage(StageVerdict))
	code, body = call(t, srv, other, "GET", turn+"/speech", nil)
	expect(t, "speech", code, 200, body)
	if body != "sound" {
		t.Errorf("speech = %q", body)
	}

	code, body = call(t, srv, jose, "POST", room+"/end", nil)
	expect(t, "end", code, 204, body)
	code, body = call(t, srv, jose, "POST", room+"/end", nil)
	expect(t, "end again", code, 409, body)
	code, body = call(t, srv, raissa, "POST", room+"/leave", nil)
	expect(t, "leave once it's over", code, 204, body)
}

func TestHTTPHostDecidesWithoutJudge(t *testing.T) {
	h, id := lobby(t, &fakeJudge{}, DefaultSettings())
	srv := api(t, h)
	_ = h.Start(id, jose)
	v := waitFor(t, h, id, "singing", stage(StageSinging))
	singer := singerOf(v)
	turn := fmt.Sprintf("/api/rooms/%s/turns/%d", id, v.Turn.N)
	code, body := call(t, srv, singer, "POST", turn+"/done", nil)
	expect(t, "done", code, 204, body)
	waitFor(t, h, id, "deciding", stage(StageDeciding))
	code, body = call(t, srv, jose, "POST", turn+"/decide", map[string]bool{"pass": true})
	expect(t, "decide", code, 204, body)
	if v := waitFor(t, h, id, "verdict", stage(StageVerdict)); !v.Turn.Pass {
		t.Error("the host's pass didn't count")
	}
}

func TestHTTPEventStreams(t *testing.T) {
	h := newTestHub(t, &fakeJudge{})
	srv := api(t, h)
	id, _ := h.Create(jose, "Streamed", DefaultSettings())

	first := func(path string) string {
		t.Helper()
		ctx, cancel := context.WithCancel(context.Background())
		defer cancel()
		req, _ := http.NewRequestWithContext(ctx, http.MethodGet, srv.URL+path, nil)
		req.Header.Set("X-Test-User", jose.Login)
		res, err := srv.Client().Do(req)
		if err != nil {
			t.Fatal(err)
		}
		defer func() { _ = res.Body.Close() }()
		if ct := res.Header.Get("Content-Type"); ct != "text/event-stream" {
			t.Errorf("%s: content type %q", path, ct)
		}
		lines := bufio.NewScanner(res.Body)
		for lines.Scan() {
			if data, ok := strings.CutPrefix(lines.Text(), "data: "); ok {
				return data
			}
		}
		t.Fatalf("%s: no event", path)
		return ""
	}
	if data := first("/api/rooms/events"); !strings.Contains(data, "Streamed") {
		t.Errorf("room list = %s", data)
	}
	if data := first("/api/rooms/" + id + "/events"); !strings.Contains(data, `"id":"`+id+`"`) {
		t.Errorf("room = %s", data)
	}
	code, body := call(t, srv, jose, "GET", "/api/rooms/nope/events", nil)
	expect(t, "unknown room's stream", code, 404, body)
}

func TestCloseEndsEveryStream(t *testing.T) {
	h := newTestHub(t, &fakeJudge{})
	srv := api(t, h)
	id, _ := h.Create(jose, "Closing", DefaultSettings())
	ended := make(chan string, 2)
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel() // if a stream stays open, this frees the test server to shut down
	for _, path := range []string{"/api/rooms/events", "/api/rooms/" + id + "/events"} {
		req, _ := http.NewRequestWithContext(ctx, http.MethodGet, srv.URL+path, nil)
		req.Header.Set("X-Test-User", jose.Login)
		res, err := srv.Client().Do(req)
		if err != nil {
			t.Fatal(err)
		}
		go func() {
			defer func() { _ = res.Body.Close() }()
			_, _ = io.Copy(io.Discard, res.Body)
			ended <- path
		}()
	}
	h.Close()
	h.Close()
	for range 2 {
		select {
		case <-ended:
		case <-time.After(2 * time.Second):
			t.Fatal("a stream stayed open after Close")
		}
	}
}

func TestHTTPLeaderboard(t *testing.T) {
	h := newTestHub(t, &fakeJudge{})
	srv := api(t, h)
	code, body := call(t, srv, auth.User{}, "GET", "/api/leaderboard?since=0", nil)
	expect(t, "signed out", code, 401, body)
	code, body = call(t, srv, jose, "GET", "/api/leaderboard", nil)
	expect(t, "no month", code, 400, body)
	code, body = call(t, srv, jose, "GET", "/api/leaderboard?since=0", nil)
	expect(t, "signed in", code, 200, body)
	if !strings.Contains(body, `"recent":[]`) {
		t.Errorf("leaderboard = %s", body)
	}
	_ = h.store.Close()
	code, body = call(t, srv, jose, "GET", "/api/leaderboard?since=0", nil)
	expect(t, "broken database", code, 500, body)
	if strings.Contains(body, "sql") {
		t.Errorf("the database's own error got out: %s", body)
	}
}
