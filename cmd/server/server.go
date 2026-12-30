package main

import (
	"context"
	"io"
	"io/fs"
	"net/http"
	"os"

	"github.com/jibanez74/PenguinKaraoke/internal/auth"
	"github.com/jibanez74/PenguinKaraoke/internal/errorpage"
	"github.com/jibanez74/PenguinKaraoke/internal/judge"
	"github.com/jibanez74/PenguinKaraoke/internal/rooms"
	"github.com/jibanez74/PenguinKaraoke/internal/store"
)

type server struct {
	judge judge.Config
	tts   judge.SpeakConfig
	store *store.Store
}

func newServer() *server {
	base := env("OPENAI_BASE_URL", "https://api.openai.com/v1")
	key := os.Getenv("OPENAI_API_KEY")
	s := &server{
		judge: judge.Config{APIKey: key, BaseURL: base, Model: env("JUDGE_MODEL", "gpt-6.3-astra"), Effort: env("JUDGE_EFFORT", "low")},
		tts: judge.SpeakConfig{
			Config: judge.Config{APIKey: key, BaseURL: base, Model: env("TTS_MODEL", "gpt-4o-mini-tts")},
			Voice:  env("TTS_VOICE", "coral"),
		},
	}
	if env("TTS", "on") == "off" {
		s.tts.APIKey = ""
	}
	return s
}

func (s *server) newHub() *rooms.Hub { return rooms.NewHub(s.store, judgeAdapter{s}) }

func (s *server) handler(hub *rooms.Hub, identify func(*http.Request) (auth.User, bool), site fs.FS) http.Handler {
	mux := http.NewServeMux()
	hub.Routes(mux, identify)
	mux.HandleFunc("GET /api/health", s.health)
	mux.HandleFunc("GET /api/words", s.words)
	paid := newPaidLimits()
	mux.HandleFunc("POST /api/judge", limited(paid.judge, identify, "judging", s.handleJudge))
	mux.HandleFunc("POST /api/speak", limited(paid.speak, identify, "spoken verdict", s.handleSpeak))
	mux.HandleFunc("POST /api/rate", limited(paid.rate, identify, "word rating", s.handleRate))
	mux.HandleFunc("GET /robots.txt", robots)
	mux.HandleFunc("GET /sitemap.xml", sitemap)
	mux.Handle("GET "+errorpage.Prefix, errorpage.Assets())
	mux.Handle("/", spa(site))
	return securityHeaders(errorpage.Recover(compress(logRequests(sameSite(mux)))))
}

type judgeAdapter struct{ s *server }

func (a judgeAdapter) Available() bool { return a.s.judge.APIKey != "" }

func (a judgeAdapter) Judge(ctx context.Context, r judge.Request) (*judge.Verdict, error) {
	return judge.Judge(ctx, a.s.judge, r)
}

func (a judgeAdapter) Speak(ctx context.Context, text string) ([]byte, error) {
	audio, err := judge.Speak(ctx, a.s.tts, text)
	if err != nil {
		return nil, err
	}
	defer func() { _ = audio.Close() }()
	return io.ReadAll(io.LimitReader(audio, 5<<20))
}
