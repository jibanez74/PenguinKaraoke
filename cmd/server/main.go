// Command server runs Sing the word: it serves the web app and the AI judge API.
package main

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"log"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/jibanez74/sing-the-word/internal/judge"
)

func env(key, def string) string {
	if v := strings.TrimSpace(os.Getenv(key)); v != "" {
		return v
	}
	return def
}

type server struct {
	judge judge.Config
	tts   judge.SpeakConfig
}

func main() {
	loadDotEnv(".env")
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

	mux := http.NewServeMux()
	mux.HandleFunc("GET /api/health", s.health)
	mux.HandleFunc("POST /api/judge", s.handleJudge)
	mux.HandleFunc("POST /api/speak", s.handleSpeak)
	mux.HandleFunc("POST /api/rate", s.handleRate)
	mux.Handle("/", spa(env("STATIC_DIR", "web/dist")))

	addr := env("ADDR", ":8080")
	if key == "" {
		log.Print("OPENAI_API_KEY is not set: the game runs, but the AI judge is off")
	}
	log.Printf("Sing the word on http://localhost%s (judge model %s)", addr, s.judge.Model)
	srv := &http.Server{Addr: addr, Handler: logRequests(mux), ReadHeaderTimeout: 10 * time.Second}
	log.Fatal(srv.ListenAndServe())
}

func (s *server) health(w http.ResponseWriter, _ *http.Request) {
	writeJSON(w, 200, map[string]any{"judge": s.judge.APIKey != "", "tts": s.tts.APIKey != "", "model": s.judge.Model})
}

func (s *server) handleJudge(w http.ResponseWriter, r *http.Request) {
	r.Body = http.MaxBytesReader(w, r.Body, judge.MaxAudioBytes+1<<20)
	if err := r.ParseMultipartForm(judge.MaxAudioBytes); err != nil {
		writeErr(w, 400, "could not read the recording")
		return
	}
	word := strings.TrimSpace(r.FormValue("word"))
	if word == "" || utf8.RuneCountInString(word) > 60 {
		writeErr(w, 400, "missing or too long word")
		return
	}
	f, hdr, err := r.FormFile("audio")
	if err != nil {
		writeErr(w, 400, "missing audio")
		return
	}
	defer f.Close()
	audio, err := io.ReadAll(io.LimitReader(f, judge.MaxAudioBytes+1))
	if err != nil {
		writeErr(w, 400, "could not read the recording")
		return
	}
	ctx, cancel := context.WithTimeout(r.Context(), 90*time.Second)
	defer cancel()
	v, err := judge.Judge(ctx, s.judge, judge.Request{
		Audio:     audio,
		MIME:      hdr.Header.Get("Content-Type"),
		Word:      word,
		WordLang:  r.FormValue("wordLang"),
		JudgeLang: r.FormValue("judgeLang"),
		Singer:    limit(r.FormValue("singer"), 30),
		Points:    atoi(r.FormValue("points")),
	})
	if err != nil {
		log.Printf("judge: %v", err)
		status := 502
		if errors.Is(ctx.Err(), context.DeadlineExceeded) {
			status = 504
		}
		writeErr(w, status, err.Error())
		return
	}
	writeJSON(w, 200, v)
}

func (s *server) handleRate(w http.ResponseWriter, r *http.Request) {
	var in struct {
		Words []string `json:"words"`
	}
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 64<<10)).Decode(&in); err != nil {
		writeErr(w, 400, "bad request")
		return
	}
	words := make([]string, 0, len(in.Words))
	seen := map[string]bool{}
	for _, w := range in.Words {
		w = strings.TrimSpace(w)
		if w != "" && utf8.RuneCountInString(w) <= 60 && !seen[w] && len(words) < 100 {
			seen[w] = true
			words = append(words, w)
		}
	}
	ctx, cancel := context.WithTimeout(r.Context(), 60*time.Second)
	defer cancel()
	ratings, err := judge.Rate(ctx, s.judge, words)
	if err != nil {
		log.Printf("rate: %v", err)
		writeErr(w, 502, err.Error())
		return
	}
	if ratings == nil {
		ratings = []judge.Rating{}
	}
	writeJSON(w, 200, map[string]any{"ratings": ratings})
}

func atoi(s string) int {
	n := 0
	for _, c := range strings.TrimSpace(s) {
		if c < '0' || c > '9' || n > 100 {
			return 0
		}
		n = n*10 + int(c-'0')
	}
	return n
}

func (s *server) handleSpeak(w http.ResponseWriter, r *http.Request) {
	var in struct {
		Text string `json:"text"`
	}
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 8<<10)).Decode(&in); err != nil {
		writeErr(w, 400, "bad request")
		return
	}
	ctx, cancel := context.WithTimeout(r.Context(), 30*time.Second)
	defer cancel()
	audio, err := judge.Speak(ctx, s.tts, in.Text)
	if err != nil {
		log.Printf("speak: %v", err)
		writeErr(w, 502, err.Error())
		return
	}
	defer audio.Close()
	w.Header().Set("Content-Type", "audio/mpeg")
	w.Header().Set("Cache-Control", "no-store")
	_, _ = io.Copy(w, audio)
}

// spa serves the built front end and falls back to index.html for unknown paths.
func spa(dir string) http.Handler {
	files := http.FileServer(http.Dir(dir))
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		p := filepath.Join(dir, filepath.Clean("/"+r.URL.Path))
		if st, err := os.Stat(p); err != nil || st.IsDir() {
			index := filepath.Join(dir, "index.html")
			if _, err := os.Stat(index); err != nil {
				http.Error(w, "Front end not built yet: run `make build` (or `npm run dev` in web/ during development).", 404)
				return
			}
			w.Header().Set("Cache-Control", "no-cache")
			http.ServeFile(w, r, index)
			return
		}
		if strings.HasPrefix(r.URL.Path, "/assets/") {
			w.Header().Set("Cache-Control", "public, max-age=31536000, immutable")
		}
		files.ServeHTTP(w, r)
	})
}

func logRequests(h http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		start := time.Now()
		h.ServeHTTP(w, r)
		if strings.HasPrefix(r.URL.Path, "/api/") {
			log.Printf("%s %s %s", r.Method, r.URL.Path, time.Since(start).Round(time.Millisecond))
		}
	})
}

func writeJSON(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(v)
}

func writeErr(w http.ResponseWriter, status int, msg string) {
	writeJSON(w, status, map[string]string{"error": msg})
}

func limit(s string, n int) string {
	s = strings.TrimSpace(s)
	if r := []rune(s); len(r) > n {
		return string(r[:n])
	}
	return s
}

// loadDotEnv reads KEY=VALUE lines from a .env file, without overriding real env vars.
func loadDotEnv(path string) {
	b, err := os.ReadFile(path)
	if err != nil {
		return
	}
	for _, line := range strings.Split(string(b), "\n") {
		line = strings.TrimSpace(line)
		if line == "" || strings.HasPrefix(line, "#") {
			continue
		}
		k, v, ok := strings.Cut(line, "=")
		if !ok {
			continue
		}
		k, v = strings.TrimSpace(k), strings.Trim(strings.TrimSpace(v), `"'`)
		if _, set := os.LookupEnv(k); !set {
			os.Setenv(k, v)
		}
	}
}
