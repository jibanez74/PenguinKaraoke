package main

import (
	"fmt"
	"io"
	"log"
	"net/http"
	"strings"
	"time"

	"github.com/jibanez74/PenguinKaraoke/internal/store"
	"github.com/jibanez74/PenguinKaraoke/web"
)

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
