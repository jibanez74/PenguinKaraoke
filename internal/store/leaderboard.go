package store

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"time"
)

// recentGames is how many games the leaderboard lists.
const recentGames = 10

// Leaderboard is everything the Leaderboard page shows. It identifies players by a number, never their login.
// web/src/pages/leaderboard-data.ts has the same types.
type Leaderboard struct {
	Month  Board        `json:"month"`
	All    Board        `json:"all"`
	Recent []RecentGame `json:"recent"` // newest first
}

// Board is the numbers for one period.
type Board struct {
	Standings  []Standing `json:"standings"` // in no particular order
	Highlights Highlights `json:"highlights"`
}

// Standing is one player's numbers.
type Standing struct {
	ID      int64  `json:"id"`
	Name    string `json:"name"`
	Picture string `json:"picture,omitempty"`
	Games   int    `json:"games"`
	Wins    int    `json:"wins"`
	Points  int    `json:"points"`
	// Sung leaves out missed turns.
	Sung       int `json:"sung"`
	Passed     int `json:"passed"`
	BestStreak int `json:"bestStreak"`
}

// Highlights are missing when nothing earned them yet.
type Highlights struct {
	Song   *TopSong     `json:"song,omitempty"`
	Word   *HardestWord `json:"word,omitempty"`
	Streak *Streak      `json:"streak,omitempty"`
	Deck   *TopDeck     `json:"deck,omitempty"`
}

// TopSong is the song sung most often.
type TopSong struct {
	Song   string `json:"song"`
	Artist string `json:"artist"`
	Lang   string `json:"lang"`
	Times  int    `json:"times"`
}

// HardestWord is the latest word passed with the most points.
type HardestWord struct {
	Word   string `json:"word"`
	Lang   string `json:"lang"`
	Points int    `json:"points"`
	Player string `json:"player"`
}

// Streak is the longest run of passed turns by one player, across games.
type Streak struct {
	Turns  int    `json:"turns"`
	Player string `json:"player"`
	Ended  int64  `json:"ended"` // unix ms
}

// TopDeck is the language of the most turns. A swapped card doesn't count, only the one played.
type TopDeck struct {
	Lang    string `json:"lang"`
	Percent int    `json:"percent"` // of all turns
}

// RecentGame is a finished game. Winner is nil when nobody won.
type RecentGame struct {
	ID     int64   `json:"id"`
	Room   string  `json:"room"`
	Ended  int64   `json:"ended"` // unix ms
	Winner *string `json:"winner"`
	Scores []Score `json:"scores"` // highest first
}

// Score is a player's result in one game.
type Score struct {
	Name   string `json:"name"`
	Points int    `json:"points"`
}

// Leaderboard adds up the finished games. The month is every game that ended at or after since.
func (s *Store) Leaderboard(since time.Time) (Leaderboard, error) {
	var out Leaderboard
	// One transaction, so a game saved meanwhile is in all of the numbers or in none. Read-only, so it
	// doesn't wait for a lock or hold up anyone else.
	tx, err := s.db.BeginTx(context.Background(), &sql.TxOptions{ReadOnly: true})
	if err != nil {
		return out, fmt.Errorf("database: %w", err)
	}
	defer func() { _ = tx.Rollback() }() // there is nothing to commit
	if out.Month, err = board(tx, since.UnixMilli()); err != nil {
		return out, err
	}
	if out.All, err = board(tx, 0); err != nil {
		return out, err
	}
	out.Recent, err = recent(tx)
	return out, err
}

func board(db querier, since int64) (Board, error) {
	b := Board{Standings: []Standing{}}
	at := map[int64]int{}
	err := each(db, func(scan func(...any) error) error {
		var p Standing
		if err := scan(&p.ID, &p.Name, &p.Picture, &p.Games, &p.Wins, &p.Points); err != nil {
			return err
		}
		at[p.ID] = len(b.Standings)
		b.Standings = append(b.Standings, p)
		return nil
	}, `SELECT p.id, p.name, p.picture, count(*), sum(g.winner_id IS p.id), sum(gp.score)
		FROM games g JOIN game_players gp ON gp.game_id = g.id JOIN players p ON p.id = gp.player_id
		WHERE g.ended_at >= ? GROUP BY p.id ORDER BY p.id`, since)
	if err != nil {
		return b, err
	}
	err = each(db, func(scan func(...any) error) error {
		var id int64
		var sung, passed int
		if err := scan(&id, &sung, &passed); err != nil {
			return err
		}
		if i, ok := at[id]; ok {
			b.Standings[i].Sung, b.Standings[i].Passed = sung, passed
		}
		return nil
	}, `SELECT t.player_id, sum(t.result <> 'missed'), sum(t.result = 'pass')
		FROM games g JOIN turns t ON t.game_id = g.id WHERE g.ended_at >= ? GROUP BY t.player_id`, since)
	if err != nil {
		return b, err
	}
	// Numbering a player's turns twice, once over all and once over the passed ones, leaves
	// the same difference for every pass in an unbroken run.
	err = each(db, func(scan func(...any) error) error {
		var id, ended int64
		var turns int
		if err := scan(&id, &turns, &ended); err != nil {
			return err
		}
		i, ok := at[id]
		if !ok {
			return nil
		}
		p := &b.Standings[i]
		p.BestStreak = max(p.BestStreak, turns)
		if best := b.Highlights.Streak; best == nil || turns > best.Turns {
			b.Highlights.Streak = &Streak{Turns: turns, Player: p.Name, Ended: ended}
		}
		return nil
	}, `WITH numbered AS (
			SELECT t.player_id, t.ended_at, t.result = 'pass' AS passed,
				row_number() OVER (PARTITION BY t.player_id ORDER BY t.ended_at, t.id)
				- row_number() OVER (PARTITION BY t.player_id, t.result = 'pass' ORDER BY t.ended_at, t.id) AS run
			FROM games g JOIN turns t ON t.game_id = g.id WHERE g.ended_at >= ?
		)
		SELECT player_id, count(*) AS turns, max(ended_at) AS ended FROM numbered WHERE passed
		GROUP BY player_id, run ORDER BY turns DESC, ended DESC`, since)
	if err != nil {
		return b, err
	}
	return b, highlights(db, &b.Highlights, since)
}

func highlights(db querier, h *Highlights, since int64) error {
	var song TopSong
	if ok, err := one(db, `SELECT t.song, t.artist, t.lang, count(*) FROM games g JOIN turns t ON t.game_id = g.id
		WHERE g.ended_at >= ? AND t.result = 'pass' AND t.song <> ''
		GROUP BY t.song COLLATE NOCASE, t.artist COLLATE NOCASE ORDER BY count(*) DESC, max(t.ended_at) DESC LIMIT 1`,
		since, &song.Song, &song.Artist, &song.Lang, &song.Times); err != nil {
		return err
	} else if ok {
		h.Song = &song
	}
	var word HardestWord
	if ok, err := one(db, `SELECT t.word, t.lang, t.points, p.name FROM games g JOIN turns t ON t.game_id = g.id JOIN players p ON p.id = t.player_id
		WHERE g.ended_at >= ? AND t.result = 'pass' ORDER BY t.points DESC, t.ended_at DESC, t.id DESC LIMIT 1`,
		since, &word.Word, &word.Lang, &word.Points, &word.Player); err != nil {
		return err
	} else if ok {
		h.Word = &word
	}
	var deck TopDeck
	if ok, err := one(db, `SELECT t.lang, CAST(round(100.0 * count(*) / sum(count(*)) OVER ()) AS INTEGER) FROM games g JOIN turns t ON t.game_id = g.id
		WHERE g.ended_at >= ? GROUP BY t.lang ORDER BY count(*) DESC, t.lang LIMIT 1`,
		since, &deck.Lang, &deck.Percent); err != nil {
		return err
	} else if ok {
		h.Deck = &deck
	}
	return nil
}

// one reads a single row, and reports whether there was one.
func one(db querier, query string, since int64, dest ...any) (bool, error) {
	err := db.QueryRow(query, since).Scan(dest...)
	if errors.Is(err, sql.ErrNoRows) {
		return false, nil
	}
	if err != nil {
		return false, fmt.Errorf("database: %w", err)
	}
	return true, nil
}

func recent(db querier) ([]RecentGame, error) {
	games := []RecentGame{}
	err := each(db, func(scan func(...any) error) error {
		var g RecentGame
		var p Score
		var won bool
		if err := scan(&g.ID, &g.Room, &g.Ended, &p.Name, &p.Points, &won); err != nil {
			return err
		}
		if len(games) == 0 || games[len(games)-1].ID != g.ID {
			games = append(games, g)
		}
		last := &games[len(games)-1]
		last.Scores = append(last.Scores, p)
		if won {
			last.Winner = &p.Name
		}
		return nil
	}, `SELECT g.id, g.room, g.ended_at, p.name, gp.score, g.winner_id IS p.id AS won
		FROM (SELECT * FROM games ORDER BY ended_at DESC, id DESC LIMIT ?) g
		JOIN game_players gp ON gp.game_id = g.id JOIN players p ON p.id = gp.player_id
		ORDER BY g.ended_at DESC, g.id DESC, won DESC, gp.score DESC, p.name`, recentGames)
	return games, err
}
