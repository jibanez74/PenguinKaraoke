// Command server runs Sing the word: it serves the web app and the AI judge API.
package main

import (
	"compress/gzip"
	"context"
	"errors"
	"io"
	"io/fs"
	"log"
	"mime"
	"net/http"
	"os"
	"path"
	"regexp"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/jibanez74/PenguinKaraoke/internal/auth"
	"github.com/jibanez74/PenguinKaraoke/internal/errorpage"
	"github.com/jibanez74/PenguinKaraoke/internal/httpx"
	"github.com/jibanez74/PenguinKaraoke/internal/judge"
	"github.com/jibanez74/PenguinKaraoke/internal/rooms"
	"github.com/jibanez74/PenguinKaraoke/internal/strutil"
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

func init() {
	// Go doesn't know this type yet; browsers expect it for the app manifest.
	_ = mime.AddExtensionType(".webmanifest", "application/manifest+json")
}

// listenAddr is where the server listens: loopback by default, because
// `tailscale serve` connects from the same machine and nobody else on the
// network should reach the server directly.
func listenAddr() string { return env("ADDR", "127.0.0.1:8080") }

// localURL is how to reach the server from this machine: ":8080" means
// every interface, and loopback is one of them.
func localURL() string {
	addr := listenAddr()
	if strings.HasPrefix(addr, ":") {
		addr = "127.0.0.1" + addr
	}
	return "http://" + addr
}

// healthcheck is `penguin-karaoke healthcheck`, for Docker: the image has no
// shell or curl. It exits 0 when the running server answers /api/health.
func healthcheck() int {
	c := http.Client{Timeout: 3 * time.Second}
	res, err := c.Get(localURL() + "/api/health")
	if err != nil {
		return 1
	}
	_ = res.Body.Close()
	if res.StatusCode != http.StatusOK {
		return 1
	}
	return 0
}

func main() {
	loadDotEnv(".env")
	if len(os.Args) > 1 && os.Args[1] == "healthcheck" {
		os.Exit(healthcheck())
	}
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
	mux.Handle("/", spa(frontEnd()))

	if key == "" {
		log.Print("OPENAI_API_KEY is not set: the game runs, but the AI judge is off")
	}
	log.Printf("Sing the word on %s (judge model %s)", localURL(), s.judge.Model)
	srv := &http.Server{Addr: listenAddr(), Handler: securityHeaders(errorpage.Recover(compress(logRequests(mux)))), ReadHeaderTimeout: 10 * time.Second}
	log.Fatal(srv.ListenAndServe())
}

func (s *server) health(w http.ResponseWriter, _ *http.Request) {
	httpx.JSON(w, http.StatusOK, map[string]any{"judge": s.judge.APIKey != "", "tts": s.tts.APIKey != "", "model": s.judge.Model})
}

// maxWordRunes is the longest word card the server accepts.
const maxWordRunes = 60

func (s *server) handleJudge(w http.ResponseWriter, r *http.Request) {
	rec, ok := httpx.ReadRecording(w, r)
	if !ok {
		return
	}
	word := strings.TrimSpace(rec.Form("word"))
	if word == "" || utf8.RuneCountInString(word) > maxWordRunes {
		httpx.Error(w, http.StatusBadRequest, "missing or too long word")
		return
	}
	points, _ := strconv.Atoi(strings.TrimSpace(rec.Form("points"))) // the judge checks the range
	ctx, cancel := context.WithTimeout(r.Context(), judge.Timeout)
	defer cancel()
	v, err := judge.Judge(ctx, s.judge, judge.Request{
		Audio:     rec.Audio,
		MIME:      rec.MIME,
		Word:      word,
		WordLang:  rec.Form("wordLang"),
		JudgeLang: rec.Form("judgeLang"),
		Singer:    strutil.Truncate(strings.TrimSpace(rec.Form("singer")), 30),
		Points:    points,
	})
	if err != nil {
		log.Printf("judge: %v", err)
		status := http.StatusBadGateway
		if errors.Is(ctx.Err(), context.DeadlineExceeded) {
			status = http.StatusGatewayTimeout
		}
		httpx.Error(w, status, err.Error())
		return
	}
	httpx.JSON(w, http.StatusOK, v)
}

func (s *server) handleRate(w http.ResponseWriter, r *http.Request) {
	var in struct {
		Words []string `json:"words"`
	}
	if !httpx.ReadJSON(w, r, 64<<10, &in) {
		return
	}
	words := make([]string, 0, len(in.Words))
	seen := map[string]bool{}
	for _, w := range in.Words {
		w = strings.TrimSpace(w)
		if w != "" && utf8.RuneCountInString(w) <= maxWordRunes && !seen[w] && len(words) < 100 {
			seen[w] = true
			words = append(words, w)
		}
	}
	ctx, cancel := context.WithTimeout(r.Context(), 60*time.Second)
	defer cancel()
	ratings, err := judge.Rate(ctx, s.judge, words)
	if err != nil {
		log.Printf("rate: %v", err)
		httpx.Error(w, http.StatusBadGateway, err.Error())
		return
	}
	if ratings == nil {
		ratings = []judge.Rating{}
	}
	httpx.JSON(w, http.StatusOK, map[string]any{"ratings": ratings})
}

func (s *server) handleSpeak(w http.ResponseWriter, r *http.Request) {
	var in struct {
		Text string `json:"text"`
	}
	if !httpx.ReadJSON(w, r, 8<<10, &in) {
		return
	}
	ctx, cancel := context.WithTimeout(r.Context(), judge.SpeakTimeout)
	defer cancel()
	audio, err := judge.Speak(ctx, s.tts, in.Text)
	if err != nil {
		log.Printf("speak: %v", err)
		httpx.Error(w, http.StatusBadGateway, err.Error())
		return
	}
	defer func() { _ = audio.Close() }()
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

// appPath matches the app's pages: the dashboard, the one-device game and a
// room (web/src/Root.tsx).
var appPath = regexp.MustCompile(`^/(index\.html|local/?|room/[a-z0-9]{4,12}/?)?$`)

// frontEnd is the built React app: the copy compiled into the binary, or a
// folder on disk when STATIC_DIR is set (to try a new build without
// recompiling Go, and for the browser tests).
func frontEnd() fs.FS {
	if dir := env("STATIC_DIR", ""); dir != "" {
		log.Printf("serving the front end from %s", dir)
		return os.DirFS(dir)
	}
	return web.Dist()
}

// spa serves the built front end and falls back to index.html for unknown paths.
// index.html has its absolute URLs (canonical link, Open Graph image) filled in
// with the address the visitor used, so link previews work on any hostname.
func spa(site fs.FS) http.Handler {
	files := http.FileServerFS(site)
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		name := strings.TrimPrefix(path.Clean("/"+r.URL.Path), "/")
		if st, err := fs.Stat(site, name); err == nil && !st.IsDir() && name != "index.html" && name != ".keep" {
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
		page, err := fs.ReadFile(site, "index.html")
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
	defer func() { _ = audio.Close() }()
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
			_ = os.Setenv(k, v) // only fails on an invalid name, which is then skipped
		}
	}
}
