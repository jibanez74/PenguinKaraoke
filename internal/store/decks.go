package store

import (
	"bytes"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"slices"
	"strconv"
	"strings"
)

// Decks are words by language, then points ("1", "2", "3"): the format of web/src/data/decks.json.
type Decks map[string]map[string][]string

// Decks returns every word.
func (s *Store) Decks() (Decks, error) { return readDecks(s.db) }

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

func readDecks(db *sql.DB) (Decks, error) {
	decks := Decks{}
	for _, lang := range []string{"en", "es", "pt"} {
		decks[lang] = map[string][]string{"1": {}, "2": {}, "3": {}}
	}
	err := each(db, func(scan func(...any) error) error {
		var word, lang, points string
		if err := scan(&word, &lang, &points); err != nil {
			return err
		}
		if decks[lang] == nil {
			decks[lang] = map[string][]string{}
		}
		decks[lang][points] = append(decks[lang][points], word)
		return nil
	}, "SELECT word, lang, points FROM words ORDER BY id")
	return decks, err
}

func addDecks(tx *sql.Tx, decksJSON []byte) error {
	var decks Decks
	if err := json.Unmarshal(decksJSON, &decks); err != nil {
		return fmt.Errorf("decks: %w", err)
	}
	for _, lang := range []string{"en", "es", "pt"} {
		for _, points := range levels {
			for _, w := range decks[lang][strconv.Itoa(points)] {
				if _, err := tx.Exec("INSERT INTO words (word, lang, points) VALUES (?, ?, ?)", w, lang, points); err != nil {
					return fmt.Errorf("decks: %q in %s: %w", w, lang, err)
				}
			}
		}
	}
	return nil
}

func (d Decks) encode() ([]byte, error) {
	var b bytes.Buffer
	enc := json.NewEncoder(&b)
	enc.SetEscapeHTML(false)
	enc.SetIndent("", " ")
	err := enc.Encode(d)
	return b.Bytes(), err
}

// NotIn lists the words of one set of decks that another doesn't have, like "sun (en)".
func NotIn(all, some []byte) ([]string, error) {
	var a, b Decks
	if err := errors.Join(json.Unmarshal(all, &a), json.Unmarshal(some, &b)); err != nil {
		return nil, fmt.Errorf("decks: %w", err)
	}
	key := func(lang, word string) string { return lang + ":" + strings.ToLower(word) }
	have := map[string]bool{}
	for lang, deck := range b {
		for _, words := range deck {
			for _, w := range words {
				have[key(lang, w)] = true
			}
		}
	}
	var missing []string
	for lang, deck := range a {
		for _, words := range deck {
			for _, w := range words {
				if !have[key(lang, w)] {
					missing = append(missing, w+" ("+lang+")")
				}
			}
		}
	}
	slices.Sort(missing)
	return missing, nil
}
