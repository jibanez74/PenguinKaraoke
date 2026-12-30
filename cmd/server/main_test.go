package main

import (
	"bufio"
	"context"
	"errors"
	"io"
	"net"
	"net/http"
	"strings"
	"testing"
	"time"

	"github.com/jibanez74/PenguinKaraoke/internal/auth"
)

// started runs serve on a free loopback port and returns its address, a way to stop it, and its result.
func started(t *testing.T, h http.Handler, closeStreams func(), drain time.Duration) (string, context.CancelFunc, <-chan error) {
	t.Helper()
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	ctx, stop := context.WithCancel(context.Background())
	t.Cleanup(stop)
	done := make(chan error, 1)
	go func() { done <- serve(ctx, &http.Server{Handler: h}, ln, closeStreams, drain) }()
	return "http://" + ln.Addr().String(), stop, done
}

func TestServeFinishesRequestsAndClosesStreamsWhenStopped(t *testing.T) {
	s := &server{}
	hub := s.newHub()
	slowStarted := make(chan struct{})
	mux := http.NewServeMux()
	mux.Handle("/", s.handler(hub, func(r *http.Request) (auth.User, bool) { return auth.FromRequest(r, auth.Config{}) }, site))
	mux.HandleFunc("/slow", func(w http.ResponseWriter, _ *http.Request) {
		close(slowStarted)
		time.Sleep(300 * time.Millisecond)
		_, _ = io.WriteString(w, "done")
	})
	base, stop, done := started(t, mux, hub.Close, 5*time.Second)

	req, _ := http.NewRequest(http.MethodGet, base+"/api/rooms/events", nil)
	req.Header.Set("Tailscale-User-Login", "jose@example.com")
	stream, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = stream.Body.Close() }()
	if line, _ := bufio.NewReader(stream.Body).ReadString('\n'); !strings.HasPrefix(line, "data: ") {
		t.Fatalf("stream didn't start: %q", line)
	}
	slow := make(chan string, 1)
	go func() {
		res, err := http.Get(base + "/slow")
		if err != nil {
			slow <- err.Error()
			return
		}
		defer func() { _ = res.Body.Close() }()
		b, _ := io.ReadAll(res.Body)
		slow <- string(b)
	}()
	<-slowStarted

	streamEnded := make(chan error, 1)
	go func() {
		_, err := io.Copy(io.Discard, stream.Body)
		streamEnded <- err
	}()
	stop()
	within := func(what string, ch <-chan error) {
		t.Helper()
		select {
		case err := <-ch:
			if err != nil {
				t.Errorf("%s: %v", what, err)
			}
		case <-time.After(2 * time.Second):
			t.Fatalf("%s: still waiting after 2s", what)
		}
	}
	within("the live stream ending", streamEnded)
	within("serve stopping cleanly", done)
	if got := <-slow; got != "done" {
		t.Errorf("request in progress got %q, want it to finish", got)
	}
	if _, err := http.Get(base + "/api/health"); err == nil {
		t.Error("still taking requests after stopping")
	}
}

func TestServeGivesUpAfterTheDrainTime(t *testing.T) {
	stuck := make(chan struct{})
	t.Cleanup(func() { close(stuck) })
	entered := make(chan struct{})
	base, stop, done := started(t, http.HandlerFunc(func(http.ResponseWriter, *http.Request) {
		close(entered)
		<-stuck
	}), func() {}, 100*time.Millisecond)
	go func() { _, _ = http.Get(base) }()
	<-entered
	stop()
	select {
	case err := <-done:
		if !errors.Is(err, context.DeadlineExceeded) {
			t.Errorf("serve = %v, want it to give up", err)
		}
	case <-time.After(2 * time.Second):
		t.Fatal("serve waited past the drain time")
	}
}

func TestServeReportsAListenerThatFails(t *testing.T) {
	ln, _ := net.Listen("tcp", "127.0.0.1:0")
	_ = ln.Close()
	closed := false
	if err := serve(context.Background(), &http.Server{}, ln, func() { closed = true }, time.Second); err == nil {
		t.Error("serve on a closed listener returned no error")
	}
	if !closed {
		t.Error("the hub was left open, so saving a game could hold up the exit forever")
	}
}
