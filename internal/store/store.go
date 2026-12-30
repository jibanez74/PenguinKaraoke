// Package store keeps the words, the players and the finished games in one SQLite file.
package store

import (
	"database/sql"
	_ "embed"
	"errors"
	"fmt"
	"net/url"
	"os"
	"path/filepath"
	"sync"
	"time"

	_ "modernc.org/sqlite" // the driver, in pure Go so the server still builds without cgo
)

//go:embed schema.sql
var schema string

// schemaVersion goes up with every change to schema.sql.
const schemaVersion = 1

// Store is the open database. It's safe for concurrent use.
type Store struct {
	db *sql.DB
	// deal is the same database, but gives up on a lock quickly: every room waits while a card is dealt.
	deal *sql.DB
	// dealing makes choosing a word and marking it used one step.
	dealing sync.Mutex
}

// Open opens the database, first creating it with the words in decksJSON if it's new.
func Open(path string, decksJSON []byte) (*Store, error) {
	if err := os.MkdirAll(filepath.Dir(path), 0o750); err != nil {
		return nil, fmt.Errorf("database: %w", err)
	}
	// SQLite would let everyone on the machine read it, and it holds players' logins.
	f, err := os.OpenFile(path, os.O_CREATE|os.O_RDWR, 0o600)
	if err != nil {
		return nil, fmt.Errorf("database: %w", err)
	}
	_ = f.Close()
	db, err := connect(path, time.Second)
	if err != nil {
		return nil, err
	}
	if err := prepare(db, path, decksJSON); err != nil {
		_ = db.Close()
		return nil, err
	}
	deal, err := connect(path, 100*time.Millisecond)
	if err != nil {
		_ = db.Close()
		return nil, err
	}
	return &Store{db: db, deal: deal}, nil
}

// connect waits up to wait for a lock, such as an unsaved edit in another program.
func connect(path string, wait time.Duration) (*sql.DB, error) {
	pragmas := url.Values{
		"_pragma": {fmt.Sprintf("busy_timeout(%d)", wait.Milliseconds()), "journal_mode(WAL)", "synchronous(NORMAL)", "foreign_keys(1)"},
		"_txlock": {"immediate"},
	}
	db, err := sql.Open("sqlite", "file:"+(&url.URL{Path: path}).EscapedPath()+"?"+pragmas.Encode())
	if err != nil {
		return nil, fmt.Errorf("database: %w", err)
	}
	return db, nil
}

// prepare fills a new database and refuses one with another schema.
func prepare(db *sql.DB, path string, decksJSON []byte) error {
	return inTx(db, func(tx *sql.Tx) error {
		var version, tables int
		if err := tx.QueryRow("SELECT (SELECT user_version FROM pragma_user_version), (SELECT count(*) FROM sqlite_master)").Scan(&version, &tables); err != nil {
			return err
		}
		if tables > 0 {
			if version != schemaVersion {
				return fmt.Errorf("%s has schema version %d and this server needs %d: stop the game and run `make db-reset`, which keeps the words and starts the stats again", path, version, schemaVersion)
			}
			return nil
		}
		if _, err := tx.Exec(schema); err != nil {
			return err
		}
		if err := addDecks(tx, decksJSON); err != nil {
			return err
		}
		_, err := tx.Exec(fmt.Sprintf("PRAGMA user_version = %d", schemaVersion))
		return err
	})
}

// Close closes the database.
func (s *Store) Close() error { return errors.Join(s.deal.Close(), s.db.Close()) }
