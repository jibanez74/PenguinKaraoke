// Command server runs Sing the word: it serves the web app and the AI judge API.
package main

import (
	"compress/gzip"
	"context"
	"encoding/json"
	"errors"
	"io"
	"log"
	"mime"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/jibanez74/PenguinKaraoke/internal/auth"
	"github.com/jibanez74/PenguinKaraoke/internal/errorpage"
	"github.com/jibanez74/PenguinKaraoke/internal/judge"
	"github.com/jibanez74/PenguinKaraoke/internal/rooms"
	"github.com/jibanez74/PenguinKaraoke/web"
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
	_ = mime.AddExtensionType(".webmanifest", "application/manifest+json")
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

	// Players are identified by Tailscale (see internal/auth). DEV_USER and
	// DEV_USER_HEADER are for local development and tests only.
	idCfg := auth.Config{DevUser: os.Getenv("DEV_USER"), AllowDevHeader: env("DEV_USER_HEADER", "off") == "on"}
	if idCfg.DevUser != "" || idCfg.AllowDevHeader {
		log.Print("development identities are ON: do not expose this server")
	}
	identify := func(r *http.Request) (auth.User, bool) { return auth.FromRequest(r, idCfg) }

	deck, err := rooms.LoadDeck(web.DecksJSON)
	if err != nil {
		log.Fatal(err)
	}
	hub := rooms.NewHub(deck, judgeAdapter{s})
	go func() {
		for range time.Tick(time.Minute) {
			hub.Sweep()
		}
	}()

	mux := http.NewServeMux()
	hub.Routes(mux, identify)
	mux.HandleFunc("GET /api/health", s.health)
	mux.HandleFunc("POST /api/judge", s.handleJudge)
	mux.HandleFunc("POST /api/speak", s.handleSpeak)
	mux.HandleFunc("POST /api/rate", s.handleRate)
	mux.HandleFunc("GET /robots.txt", robots)
	mux.HandleFunc("GET /sitemap.xml", sitemap)
	mux.Handle("GET "+errorpage.Prefix, errorpage.Assets())
	mux.Handle("/", spa(env("STATIC_DIR", "web/dist")))

	// Loopback by default: `tailscale serve` connects from this machine, and
	// nobody else on the network can reach the server directly.
	addr := env("ADDR", "127.0.0.1:8080")
	if key == "" {
		log.Print("OPENAI_API_KEY is not set: the game runs, but the AI judge is off")
	}
	shown := addr
	if strings.HasPrefix(shown, ":") {
		shown = "localhost" + shown
	}
	log.Printf("Sing the word on http://%s (judge model %s)", shown, s.judge.Model)
	_ = mime.AddExtensionType(".webmanifest", "application/manifest+json")
	srv := &http.Server{Addr: addr, Handler: securityHeaders(errorpage.Recover(compress(logRequests(mux)))), ReadHeaderTimeout: 10 * time.Second}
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
	defer func() { _ = r.MultipartForm.RemoveAll() }()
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

// validHost matches a host[:port] we are willing to write into the page.
var validHost = regexp.MustCompile(`^[A-Za-z0-9.-]+(:[0-9]{1,5})?$|^\[[0-9A-Fa-f:.]+\](:[0-9]{1,5})?$`)

// origin is the site's address as the visitor reached it, e.g. https://singword.tail1234.ts.net.
// Behind `tailscale serve` or another proxy it uses the X-Forwarded-* headers.
func origin(r *http.Request) string {
	scheme := "http"
	if r.TLS != nil {
		scheme = "https"
	}
	if p := strings.ToLower(strings.TrimSpace(strings.Split(r.Header.Get("X-Forwarded-Proto"), ",")[0])); p == "http" || p == "https" {
		scheme = p
	}
	host := strings.TrimSpace(strings.Split(r.Header.Get("X-Forwarded-Host"), ",")[0])
	if host == "" {
		host = r.Host
	}
	if !validHost.MatchString(host) {
		host = "localhost"
	}
	return scheme + "://" + host
}

// spa serves the built front end and falls back to index.html for unknown paths.
// index.html has its absolute URLs (canonical link, Open Graph image) filled in
// with the address the visitor used, so link previews work on any hostname.
// The app's pages: the dashboard, the one-device game and a room (web/src/Root.tsx).
var appPath = regexp.MustCompile(`^/(index\.html|local/?|room/[a-z0-9]{4,12}/?)?$`)

func spa(dir string) http.Handler {
	files := http.FileServer(http.Dir(dir))
	index := filepath.Join(dir, "index.html")
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		p := filepath.Join(dir, filepath.Clean("/"+r.URL.Path))
		if st, err := os.Stat(p); err == nil && !st.IsDir() && p != index {
			switch {
			case strings.HasPrefix(r.URL.Path, "/assets/"):
				w.Header().Set("Cache-Control", "public, max-age=31536000, immutable")
			case r.URL.Path == "/sw.js" || r.URL.Path == "/manifest.webmanifest":
				// Checked on every visit, so a new version reaches installed apps.
				w.Header().Set("Cache-Control", "no-cache")
			}
			files.ServeHTTP(w, r)
			return
		}
		// A build file that no longer exists (an old page asking for last
		// release's script) is a 404, not the app page in its place.
		if strings.HasPrefix(r.URL.Path, "/assets/") {
			http.NotFound(w, r)
			return
		}
		// An API address that doesn't exist answers in JSON, like the rest of the API.
		if strings.HasPrefix(r.URL.Path, "/api/") {
			errorpage.Write(w, r, http.StatusNotFound)
			return
		}
		page, err := os.ReadFile(index)
		if err != nil {
			errorpage.Write(w, r, http.StatusServiceUnavailable)
			return
		}
		// Addresses the app doesn't have still get the app, which shows its
		// "not found" page, but with a 404 so search engines and tools know.
		status := http.StatusOK
		if !appPath.MatchString(r.URL.Path) {
			status = http.StatusNotFound
		}
		page = []byte(strings.ReplaceAll(string(page), "__ORIGIN__", origin(r)))
		w.Header().Set("Content-Type", "text/html; charset=utf-8")
		w.Header().Set("Cache-Control", "no-cache")
		w.WriteHeader(status)
		_, _ = w.Write(page)
	})
}

func robots(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Content-Type", "text/plain; charset=utf-8")
	_, _ = io.WriteString(w, "User-agent: *\nAllow: /\n\nSitemap: "+origin(r)+"/sitemap.xml\n")
}

func sitemap(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Content-Type", "application/xml; charset=utf-8")
	_, _ = io.WriteString(w, `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
  <url><loc>`+origin(r)+`/</loc><changefreq>monthly</changefreq></url>
</urlset>
`)
}

// compress gzips text responses (HTML, JS, CSS, JSON, SVG, XML) for browsers that accept it.
func compress(h http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if !strings.Contains(r.Header.Get("Accept-Encoding"), "gzip") || r.Method == http.MethodHead {
			h.ServeHTTP(w, r)
			return
		}
		gw := &gzipWriter{ResponseWriter: w}
		defer gw.close()
		h.ServeHTTP(gw, r)
	})
}

type gzipWriter struct {
	http.ResponseWriter
	gz      *gzip.Writer
	decided bool
}

func compressible(ct string) bool {
	ct = strings.ToLower(ct)
	if strings.Contains(ct, "event-stream") {
		return false // live updates must not be buffered
	}
	for _, t := range []string{"text/", "javascript", "json", "xml", "svg"} {
		if strings.Contains(ct, t) {
			return true
		}
	}
	return false
}

func (g *gzipWriter) WriteHeader(status int) {
	if !g.decided {
		g.decided = true
		hd := g.Header()
		if status == http.StatusOK && hd.Get("Content-Encoding") == "" && compressible(hd.Get("Content-Type")) {
			hd.Del("Content-Length")
			hd.Set("Content-Encoding", "gzip")
			hd.Add("Vary", "Accept-Encoding")
			g.gz = gzip.NewWriter(g.ResponseWriter)
		}
	}
	g.ResponseWriter.WriteHeader(status)
}

func (g *gzipWriter) Write(b []byte) (int, error) {
	if !g.decided {
		if g.Header().Get("Content-Type") == "" {
			g.Header().Set("Content-Type", http.DetectContentType(b))
		}
		g.WriteHeader(http.StatusOK)
	}
	if g.gz != nil {
		return g.gz.Write(b)
	}
	return g.ResponseWriter.Write(b)
}

// Flush lets streamed responses (Server-Sent Events) through the compressor.
func (g *gzipWriter) Flush() {
	if g.gz != nil {
		_ = g.gz.Flush()
	}
	if f, ok := g.ResponseWriter.(http.Flusher); ok {
		f.Flush()
	}
}

func (g *gzipWriter) close() {
	if g.gz != nil {
		_ = g.gz.Close()
	}
}

// securityHeaders adds the standard protective headers to every response.
func securityHeaders(h http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("X-Content-Type-Options", "nosniff")
		w.Header().Set("Referrer-Policy", "strict-origin-when-cross-origin")
		w.Header().Set("Permissions-Policy", "microphone=(self), camera=(), geolocation=()")
		w.Header().Set("X-Frame-Options", "SAMEORIGIN")
		h.ServeHTTP(w, r)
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

// judgeAdapter connects the room engine to the OpenAI judge and voice.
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
	defer audio.Close()
	return io.ReadAll(io.LimitReader(audio, 5<<20))
}

// dotEnvValue reads one value: `"a # b"` keeps everything inside the quotes,
// and in `low   # a note` the note after the value is dropped.
func dotEnvValue(v string) string {
	v = strings.TrimSpace(v)
	if len(v) >= 2 && (v[0] == '"' || v[0] == '\'') {
		if end := strings.IndexByte(v[1:], v[0]); end >= 0 {
			return v[1 : end+1]
		}
	}
	if i := strings.Index(v, " #"); i >= 0 {
		v = v[:i]
	} else if i := strings.Index(v, "\t#"); i >= 0 {
		v = v[:i]
	}
	return strings.TrimSpace(v)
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
		k, v = strings.TrimSpace(k), dotEnvValue(v)
		if _, set := os.LookupEnv(k); !set {
			os.Setenv(k, v)
		}
	}
}
