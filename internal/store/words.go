package store

import (
	"bytes"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"log"
	"math/rand/v2"
	"slices"
	"strconv"
	"strings"
	"time"
)

// Card is a dealt word.
type Card struct {
	ID     int64
	Word   string
	Lang   string
	Points int
}

// Decks are words by language, then points ("1", "2", "3"): the format of web/src/data/decks.json.
type Decks map[string]map[string][]string

// ErrNoWords means the decks asked for have nothing to deal.
var ErrNoWords = errors.New("there are no words in the decks you picked")

// levels are the points a word can be worth.
var levels = []int{1, 2, 3}

// tierWeight must match TIER_WEIGHT in web/src/words.ts.
var tierWeight = map[int]int{1: 50, 2: 35, 3: 15}

// wordsPerPlayer is how many unused words each group needs per player before a game starts.
const wordsPerPlayer = 5

// A group is the words of one language worth the same points. Words are used up, and become
// available again, group by group: that keeps the mix of difficulty the same from game to game.
type group struct {
	lang   string
	points int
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

// Decks returns every word.
func (s *Store) Decks() (Decks, error) { return readDecks(s.db) }

// querier is a database or a transaction.
type querier interface {
	Query(query string, args ...any) (*sql.Rows, error)
	QueryRow(query string, args ...any) *sql.Row
}

// each runs a query and calls fn for every row.
func each(db querier, fn func(scan func(...any) error) error, query string, args ...any) error {
	rows, err := db.Query(query, args...)
	if err != nil {
		return fmt.Errorf("database: %w", err)
	}
	defer func() { _ = rows.Close() }()
	for rows.Next() {
		if err := fn(rows.Scan); err != nil {
			return fmt.Errorf("database: %w", err)
		}
	}
	if err := rows.Err(); err != nil {
		return fmt.Errorf("database: %w", err)
	}
	return nil
}

type groupSize struct{ total, unused int }

// groups counts the words in each group, leaving out one spelling, in every language.
func (s *Store) groups(except string) (map[group]groupSize, error) {
	out := map[group]groupSize{}
	err := each(s.deal, func(scan func(...any) error) error {
		var g group
		var n groupSize
		if err := scan(&g.lang, &g.points, &n.total, &n.unused); err != nil {
			return err
		}
		out[g] = n
		return nil
	}, "SELECT lang, points, count(*), sum(used_at IS NULL) FROM words WHERE word <> ? GROUP BY lang, points", except)
	return out, err
}

func (s *Store) makeAvailable(g group) error {
	if _, err := s.deal.Exec("UPDATE words SET used_at = NULL WHERE lang = ? AND points = ? AND used_at IS NOT NULL", g.lang, g.points); err != nil {
		return fmt.Errorf("database: %w", err)
	}
	return nil
}

// PrepareWords gets the words ready for a game, given each player's languages: a group too low
// on unused words is made available again now, rather than in the middle of the game.
func (s *Store) PrepareWords(decks [][]string) error {
	s.dealing.Lock()
	defer s.dealing.Unlock()
	groups, err := s.groups("")
	if err != nil {
		return err
	}
	players := map[string]int{} // by language
	for _, langs := range decks {
		words := 0
		for g, n := range groups {
			if slices.Contains(langs, g.lang) {
				words += n.total
			}
		}
		if words == 0 {
			return ErrNoWords
		}
		for _, l := range langs {
			players[l]++
		}
	}
	for g, n := range groups {
		// At most half the group, or a small one would never get used up.
		if need := min(wordsPerPlayer*players[g.lang], (n.total+1)/2); n.unused < need {
			if err := s.makeAvailable(g); err != nil {
				return err
			}
		}
	}
	return nil
}

// DrawWord deals an unused word and marks it used. dealt holds the words this game has had, which
// it won't repeat until the game has been through their whole group, even if another room made the
// group available again; DrawWord keeps it up to date. except is the word on a card being swapped, or
// empty: it isn't dealt in any language, because Spanish and Portuguese share many spellings.
func (s *Store) DrawWord(langs []string, dealt map[int64]bool, except string) (Card, error) {
	s.dealing.Lock()
	defer s.dealing.Unlock()
	groups, err := s.groups(except)
	if err != nil {
		return Card{}, err
	}
	g, ok := pickGroup(groups, langs)
	if !ok {
		return Card{}, ErrNoWords
	}
	var all []Card
	unused := map[int64]bool{} // the whole group's, with the word being swapped
	err = each(s.deal, func(scan func(...any) error) error {
		c := Card{Lang: g.lang, Points: g.points}
		var used, swapped bool
		if err := scan(&c.ID, &c.Word, &used, &swapped); err != nil {
			return err
		}
		if !used {
			unused[c.ID] = true
		}
		if !swapped {
			all = append(all, c)
		}
		return nil
	}, "SELECT id, word, used_at IS NOT NULL, word = ? FROM words WHERE lang = ? AND points = ?", except, g.lang, g.points)
	if err != nil {
		return Card{}, err
	}
	// This game running out of the group and every room running out of it are separate things:
	// after another room makes the group available again, either can happen first.
	fresh := slices.DeleteFunc(slices.Clone(all), func(c Card) bool { return dealt[c.ID] })
	if len(fresh) == 0 {
		for _, c := range all {
			delete(dealt, c.ID)
		}
		fresh = all
	}
	left := slices.DeleteFunc(slices.Clone(fresh), func(c Card) bool { return !unused[c.ID] })
	if len(left) == 0 {
		if len(unused) == 0 {
			if err := s.makeAvailable(g); err != nil {
				log.Printf("words: %v", err) // the game goes on: it still won't repeat its own words
			}
		}
		// If there are unused words, this game has had them all: other rooms get those, and
		// this one gets a word that's only new to it.
		left = fresh
	}
	if len(left) == 0 {
		return Card{}, ErrNoWords // deleted by hand since the count
	}
	c := left[rand.IntN(len(left))]
	dealt[c.ID] = true
	if _, err := s.deal.Exec("UPDATE words SET used_at = ? WHERE id = ?", time.Now().UnixMilli(), c.ID); err != nil {
		log.Printf("words: %q wasn't marked as used: %v", c.Word, err)
	}
	return c, nil
}

// pickGroup picks points by weight, then a language by how many words it has at that level.
func pickGroup(groups map[group]groupSize, langs []string) (group, bool) {
	tiers := map[int]int{}
	weights := 0
	for g, n := range groups {
		if !slices.Contains(langs, g.lang) {
			continue
		}
		if tiers[g.points] == 0 {
			weights += tierWeight[g.points]
		}
		tiers[g.points] += n.total
	}
	if weights == 0 {
		return group{}, false
	}
	roll := rand.IntN(weights)
	for _, points := range levels {
		if tiers[points] == 0 {
			continue
		}
		if roll -= tierWeight[points]; roll >= 0 {
			continue
		}
		word := rand.IntN(tiers[points])
		for g, n := range groups {
			if g.points != points || !slices.Contains(langs, g.lang) {
				continue
			}
			if word -= n.total; word < 0 {
				return g, true
			}
		}
	}
	return group{}, false
}
