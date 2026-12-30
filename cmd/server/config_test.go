package main

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestDotEnvValues(t *testing.T) {
	for in, want := range map[string]string{
		"sk-abc":                             "sk-abc",
		" low          # low keeps it quick": "low",
		"127.0.0.1:8080\t# loopback":         "127.0.0.1:8080",
		`"a # b"   # note`:                   "a # b",
		`'quoted'`:                           "quoted",
		"pass#word":                          "pass#word",
		"":                                   "",
		`you@example.com|Your Name    # who`: "you@example.com|Your Name",
	} {
		if got := dotEnvValue(in); got != want {
			t.Errorf("dotEnvValue(%q) = %q, want %q", in, got, want)
		}
	}

	// Uncommenting any line of the example file must give a clean value.
	example, err := os.ReadFile("../../.env.example")
	if err != nil {
		t.Fatal(err)
	}
	src := strings.Split(string(example), "\n")
	lines := make([]string, 0, len(src))
	for _, l := range src {
		if strings.HasPrefix(l, "# ") && strings.Contains(l, "=") && !strings.Contains(l, "cp .env") {
			l = strings.TrimPrefix(l, "# ")
		}
		lines = append(lines, l)
	}
	path := filepath.Join(t.TempDir(), ".env")
	if err := os.WriteFile(path, []byte(strings.Join(lines, "\n")), 0o644); err != nil {
		t.Fatal(err)
	}
	for _, k := range []string{"JUDGE_EFFORT", "ADDR", "TTS", "DEV_USER"} {
		t.Setenv(k, "") // restored after the test
		_ = os.Unsetenv(k)
	}
	loadDotEnv(path)
	for k, want := range map[string]string{"JUDGE_EFFORT": "low", "ADDR": "127.0.0.1:8080", "TTS": "on", "DEV_USER": "you@example.com|Your Name"} {
		if got := os.Getenv(k); got != want {
			t.Errorf("%s = %q from .env.example, want %q", k, got, want)
		}
	}
	t.Setenv("ADDR", "kept")
	loadDotEnv(path)
	if os.Getenv("ADDR") != "kept" {
		t.Error(".env overrode a real environment variable")
	}
}
