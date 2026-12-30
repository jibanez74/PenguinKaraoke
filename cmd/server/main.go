// Command server runs the game: the web app, the judge API and the rooms.
package main

import (
	"compress/gzip"
	"context"
	"errors"
	"fmt"
	"html"
	"io"
	"io/fs"
	"log"
	"math"
	"mime"
	"net"
	"net/http"
	"os"
	"os/signal"
	"path"
	"regexp"
	"strconv"
	"strings"
	"syscall"
	"time"
	"unicode/utf8"

	"github.com/jibanez74/PenguinKaraoke/internal/auth"
	"github.com/jibanez74/PenguinKaraoke/internal/errorpage"
	"github.com/jibanez74/PenguinKaraoke/internal/httpx"
	"github.com/jibanez74/PenguinKaraoke/internal/judge"
	"github.com/jibanez74/PenguinKaraoke/internal/ratelimit"
	"github.com/jibanez74/PenguinKaraoke/internal/rooms"
	"github.com/jibanez74/PenguinKaraoke/internal/store"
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
	store *store.Store
}

func init() {
	// Go doesn't know this type yet; browsers expect it for the app manifest.
	_ = mime.AddExtensionType(".webmanifest", "application/manifest+json")
}

// Loopback by default: only `tailscale serve`, on this machine, should reach the server.
func listenAddr() string { return env("ADDR", "127.0.0.1:8080") }

func localURL() string {
	addr := listenAddr()
	if strings.HasPrefix(addr, ":") {
		addr = "127.0.0.1" + addr
	}
	return "http://" + addr
}

// healthcheck is for Docker, whose image has no curl: exit 0 if /api/health answers.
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

func dbPath() string { return env("DB_PATH", "data/karaoke.db") }

// command runs `penguin-karaoke <name>` and returns the exit code.
func command(name string, out io.Writer) int {
	var err error
	switch name {
	case "healthcheck":
		return healthcheck()
	case "export-words": // make db-export-words
		var words []byte
		if words, err = store.ExportWords(dbPath()); err == nil {
			_, err = out.Write(words)
		}
	case "reset-db": // make db-reset
		err = resetDB(out)
	default:
		err = fmt.Errorf("unknown command %q: use healthcheck, export-words or reset-db", name)
	}
	if err != nil {
		log.Print(err)
		return 1
	}
	return 0
}

func resetDB(out io.Writer) error {
	old, err := store.Reset(dbPath(), time.Now())
	if err != nil {
		return err
	}
	if _, err := fmt.Fprintf(out, "%s is a new database with the same words. The old one, with the stats, is now %s.\n", dbPath(), old); err != nil {
		return err
	}
	words, err := store.ExportWords(dbPath())
	if err != nil {
		return err
	}
	missing, err := store.NotIn(web.DecksJSON, words)
	if err != nil || len(missing) == 0 {
		return err
	}
	_, err = fmt.Fprintf(out, "In decks.json but not in your database, so add any you want: %s.\n", strings.Join(missing, ", "))
	return err
}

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
		return err
	case <-ctx.Done():
	}
	log.Print("stopping: finishing requests in progress")
	shutdownCtx, cancel := context.WithTimeout(context.Background(), drain)
	defer cancel()
	return srv.Shutdown(shutdownCtx)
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
	return securityHeaders(errorpage.Recover(compress(logRequests(mux))))
}

// paidLimits cap each player's calls that cost OpenAI credits. A real game needs about one
// judging and one spoken verdict per turn, and a turn lasts at least 30 seconds.
// Room turns go through the hub, which allows one recording per turn, so they need no limit here.
type paidLimits struct{ judge, rate, speak *ratelimit.Limiter }

func newPaidLimits() paidLimits {
	return paidLimits{
		judge: ratelimit.New(6, 10*time.Second),
		rate:  ratelimit.New(5, 20*time.Second),
		speak: ratelimit.New(12, 5*time.Second),
	}
}

func limited(l *ratelimit.Limiter, identify func(*http.Request) (auth.User, bool), what string, next http.HandlerFunc) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		key := "" // everyone without a Tailscale identity shares one allowance
		if u, ok := identify(r); ok {
			key = u.Login
		}
		if ok, wait := l.Allow(key); !ok {
			secs := int(math.Ceil(wait.Seconds()))
			w.Header().Set("Retry-After", strconv.Itoa(secs))
			httpx.Error(w, http.StatusTooManyRequests, fmt.Sprintf("too many %s requests from you just now, so try again in %d seconds", what, secs))
			return
		}
		next(w, r)
	}
}

func (s *server) health(w http.ResponseWriter, _ *http.Request) {
	httpx.JSON(w, http.StatusOK, map[string]any{"judge": s.judge.APIKey != "", "tts": s.tts.APIKey != "", "model": s.judge.Model})
}

// words is every word, for the one-device game, which also works signed out.
func (s *server) words(w http.ResponseWriter, _ *http.Request) {
	decks, err := s.store.Decks()
	if err != nil {
		log.Printf("words: %v", err)
		httpx.Error(w, http.StatusInternalServerError, "the words can't be read right now")
		return
	}
	w.Header().Set("Cache-Control", "no-store")
	httpx.JSON(w, http.StatusOK, decks)
}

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
	points, _ := strconv.Atoi(strings.TrimSpace(rec.Form("points"))) // the judge clamps it to 1-3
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

// validHost guards the host name before it's written into the page.
var validHost = regexp.MustCompile(`^[A-Za-z0-9.-]+(:[0-9]{1,5})?$|^\[[0-9A-Fa-f:.]+\](:[0-9]{1,5})?$`)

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

// appPath must match the routes in web/src/Root.tsx.
var appPath = regexp.MustCompile(`^/(index\.html|(local|rooms|about|leaderboard)/?|room/[a-z0-9]{4,12}/?)?$`)

func frontEnd() fs.FS {
	if dir := env("STATIC_DIR", ""); dir != "" {
		log.Printf("serving the front end from %s", dir)
		return os.DirFS(dir)
	}
	return web.Dist()
}

// index.html gets the visitor's own address filled in, so link previews work on any hostname.
// canonical is the page's own address, so Lighthouse and search engines don't read every route as a copy of the home page.
func canonical(r *http.Request) string {
	p := path.Clean("/" + r.URL.Path)
	if p == "/index.html" {
		p = "/"
	}
	return origin(r) + html.EscapeString(p)
}

func spa(site fs.FS) http.Handler {
	files := http.FileServerFS(site)
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		name := strings.TrimPrefix(path.Clean("/"+r.URL.Path), "/")
		if st, err := fs.Stat(site, name); err == nil && !st.IsDir() && name != "index.html" && name != ".keep" {
			switch {
			case strings.HasPrefix(r.URL.Path, "/assets/"):
				w.Header().Set("Cache-Control", "public, max-age=31536000, immutable")
			case r.URL.Path == "/sw.js" || r.URL.Path == "/manifest.webmanifest":
				// so installed apps notice a new version
				w.Header().Set("Cache-Control", "no-cache")
			}
			files.ServeHTTP(w, r)
			return
		}
		// An old page asking for last release's script must get a 404, not HTML.
		if strings.HasPrefix(r.URL.Path, "/assets/") {
			http.NotFound(w, r)
			return
		}
		if strings.HasPrefix(r.URL.Path, "/api/") {
			errorpage.Write(w, r, http.StatusNotFound)
			return
		}
		page, err := fs.ReadFile(site, "index.html")
		if err != nil {
			errorpage.Write(w, r, http.StatusServiceUnavailable)
			return
		}
		// Unknown pages still get the app, which shows "not found", but with a 404 status.
		status := http.StatusOK
		if !appPath.MatchString(r.URL.Path) {
			status = http.StatusNotFound
		}
		page = []byte(strings.NewReplacer("__CANONICAL__", canonical(r), "__ORIGIN__", origin(r)).Replace(string(page)))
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
  <url><loc>`+origin(r)+`/about</loc><changefreq>monthly</changefreq></url>
</urlset>
`)
}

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
		return false // Server-Sent Events must not be buffered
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

// Flush lets Server-Sent Events through the compressor.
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

// loadDotEnv never overrides real environment variables.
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
			_ = os.Setenv(k, v) // fails only on an invalid name, which is skipped
		}
	}
}
