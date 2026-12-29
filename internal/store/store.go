// Package store keeps the words, the players and the finished games in one SQLite file.
package store

import (
	"context"
	"database/sql"
	_ "embed"
	"errors"
	"fmt"
	"io/fs"
	"net/url"
	"os"
	"path/filepath"
	"strings"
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

func inTx(db *sql.DB, fn func(*sql.Tx) error) error {
	tx, err := db.Begin()
	if err != nil {
		return fmt.Errorf("database: %w", err)
	}
	defer func() { _ = tx.Rollback() }() // does nothing after Commit
	if err := fn(tx); err != nil {
		return fmt.Errorf("database: %w", err)
	}
	if err := tx.Commit(); err != nil {
		return fmt.Errorf("database: %w", err)
	}
	return nil
}

// Close closes the database.
func (s *Store) Close() error { return errors.Join(s.deal.Close(), s.db.Close()) }

func openExisting(path string) (*sql.DB, error) {
	if _, err := os.Stat(path); err != nil {
		return nil, fmt.Errorf("database: %w", err)
	}
	return connect(path, time.Second)
}

// ExportWords reads the words from a database, whatever its schema version, in the format of decks.json.
func ExportWords(path string) ([]byte, error) {
	db, err := openExisting(path)
	if err != nil {
		return nil, err
	}
	defer func() { _ = db.Close() }()
	decks, err := readDecks(db)
	if err != nil {
		return nil, err
	}
	return decks.encode()
}

// Reset puts a new database, with the same words, in the place of the one at path. It returns the old
// one's new name. It fails while the game, or anything else, has the database open.
func Reset(path string, now time.Time) (string, error) {
	words, err := ExportWords(path)
	if err != nil {
		return "", err
	}
	// Made beside the old one first, so a failure changes nothing.
	fresh := path + ".new"
	if err := os.Remove(fresh); err != nil && !errors.Is(err, fs.ErrNotExist) {
		return "", fmt.Errorf("database: %w", err)
	}
	defer func() { _ = os.Remove(fresh) }() // already gone if all went well
	s, err := Open(fresh, words)
	if err != nil {
		return "", err
	}
	if err := s.Close(); err != nil {
		return "", fmt.Errorf("database: %w", err)
	}
	old, err := retire(path, now)
	if err != nil {
		return "", err
	}
	if err := os.Rename(fresh, path); err != nil {
		return "", fmt.Errorf("the old database is now %s, but the new one couldn't take its place: %w", old, err)
	}
	return old, nil
}

// retire renames a database that nothing has open, and returns its new name.
func retire(path string, now time.Time) (string, error) {
	db, err := openExisting(path)
	if err != nil {
		return "", err
	}
	defer func() { _ = db.Close() }()
	ctx := context.Background()
	conn, err := db.Conn(ctx)
	if err != nil {
		return "", fmt.Errorf("database: %w", err)
	}
	// Leaving WAL mode needs the file to itself, and folds the -wal file into it.
	var mode string
	err = conn.QueryRowContext(ctx, "PRAGMA journal_mode = DELETE").Scan(&mode)
	_ = conn.Close()
	if err != nil || mode != "delete" {
		return "", errors.Join(fmt.Errorf("%s is in use: stop the game and close any program that has it open, then try again", path), err)
	}
	if err := db.Close(); err != nil {
		return "", fmt.Errorf("database: %w", err)
	}
	ext := filepath.Ext(path)
	old := strings.TrimSuffix(path, ext) + now.Format("-20060102-150405") + ext
	if _, err := os.Stat(old); err == nil {
		return "", fmt.Errorf("%s already exists", old)
	}
	if err := os.Rename(path, old); err != nil {
		return "", fmt.Errorf("database: %w", err)
	}
	return old, nil
}
