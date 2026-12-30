package main

import (
	"os"
	"strings"
)

func env(key, def string) string {
	if v := strings.TrimSpace(os.Getenv(key)); v != "" {
		return v
	}
	return def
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

func dbPath() string { return env("DB_PATH", "data/karaoke.db") }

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
