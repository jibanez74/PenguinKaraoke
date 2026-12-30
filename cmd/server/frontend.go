package main

import (
	"html"
	"io"
	"io/fs"
	"log"
	"mime"
	"net/http"
	"os"
	"path"
	"regexp"
	"strings"

	"github.com/jibanez74/PenguinKaraoke/internal/errorpage"
	"github.com/jibanez74/PenguinKaraoke/web"
)

func init() {
	// Go doesn't know this type yet; browsers expect it for the app manifest.
	_ = mime.AddExtensionType(".webmanifest", "application/manifest+json")
}

func frontEnd() fs.FS {
	if dir := env("STATIC_DIR", ""); dir != "" {
		log.Printf("serving the front end from %s", dir)
		return os.DirFS(dir)
	}
	return web.Dist()
}

// appPath must match the routes in web/src/Root.tsx.
var appPath = regexp.MustCompile(`^/(index\.html|(local|rooms|about|leaderboard)/?|room/[a-z0-9]{4,12}/?)?$`)

// spa serves the built front end. index.html gets the visitor's own address filled in, so link previews work on any hostname.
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

// canonical is the page's own address, so Lighthouse and search engines don't read every route as a copy of the home page.
func canonical(r *http.Request) string {
	p := path.Clean("/" + r.URL.Path)
	if p == "/index.html" {
		p = "/"
	}
	return origin(r) + html.EscapeString(p)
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
