package store

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
	"strings"
	"time"
)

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
	if err := replace(fresh, path, old); err != nil {
		return "", err
	}
	return old, nil
}

// replace moves the new database to path, or puts the old one back there if it can't.
func replace(fresh, path, old string) error {
	err := os.Rename(fresh, path)
	if err == nil {
		return nil
	}
	if back := os.Rename(old, path); back != nil {
		return fmt.Errorf("the old database is now %s, but the new one couldn't take its place: %w", old, errors.Join(err, back))
	}
	return fmt.Errorf("the new database couldn't take the old one's place, so nothing changed: %w", err)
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

func openExisting(path string) (*sql.DB, error) {
	if _, err := os.Stat(path); err != nil {
		return nil, fmt.Errorf("database: %w", err)
	}
	return connect(path, time.Second)
}
