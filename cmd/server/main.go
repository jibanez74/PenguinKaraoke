// Command server runs the game: the web app, the judge API and the rooms.
package main

import (
	"context"
	"log"
	"net"
	"net/http"
	"os"
	"os/signal"
	"syscall"
	"time"

	"github.com/jibanez74/PenguinKaraoke/internal/auth"
	"github.com/jibanez74/PenguinKaraoke/internal/store"
	"github.com/jibanez74/PenguinKaraoke/web"
)

func main() {
	loadDotEnv(".env")
	if len(os.Args) > 1 {
		os.Exit(command(os.Args[1], os.Stdout))
	}
	s := newServer()
	var err error
	if s.store, err = store.Open(dbPath(), web.DecksJSON); err != nil {
		log.Fatal(err)
	}

	idCfg := auth.Config{DevUser: os.Getenv("DEV_USER"), AllowDevHeader: env("DEV_USER_HEADER", "off") == "on"}
	if idCfg.DevUser != "" || idCfg.AllowDevHeader {
		log.Print("development identities are ON: do not expose this server")
	}
	identify := func(r *http.Request) (auth.User, bool) { return auth.FromRequest(r, idCfg) }

	hub := s.newHub()
	go func() {
		for range time.Tick(time.Minute) {
			hub.Sweep()
		}
	}()

	if s.judge.APIKey == "" {
		log.Print("OPENAI_API_KEY is not set: the game runs, but the AI judge is off")
	}
	ln, err := net.Listen("tcp", listenAddr())
	if err != nil {
		log.Fatal(err)
	}
	log.Printf("Sing the word on %s (judge model %s)", localURL(), s.judge.Model)
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	srv := &http.Server{Handler: s.handler(hub, identify, frontEnd()), ReadHeaderTimeout: 10 * time.Second, IdleTimeout: 2 * time.Minute}
	if err := serve(ctx, srv, ln, hub.Close, drainFor); err != nil {
		log.Printf("shutdown: %v", err)
	}
	hub.FinishSaving()
	if err := s.store.Close(); err != nil {
		log.Printf("shutdown: %v", err)
	}
}

// drainFor is how long requests in progress, such as a judging, get to finish when the server stops.
// Docker must allow longer than this before it kills the container (stop_grace_period in compose.yaml).
const drainFor = 25 * time.Second

// serve runs srv until ctx ends, then stops taking requests and lets those in progress finish.
// closeStreams ends the live streams, which never go idle and would otherwise hold Shutdown open.
func serve(ctx context.Context, srv *http.Server, ln net.Listener, closeStreams func(), drain time.Duration) error {
	srv.RegisterOnShutdown(closeStreams)
	failed := make(chan error, 1)
	go func() { failed <- srv.Serve(ln) }()
	select {
	case err := <-failed:
		closeStreams() // Shutdown never runs, and the hub retries unsaved games until it's closed
		return err
	case <-ctx.Done():
	}
	log.Print("stopping: finishing requests in progress")
	shutdownCtx, cancel := context.WithTimeout(context.Background(), drain)
	defer cancel()
	return srv.Shutdown(shutdownCtx)
}
