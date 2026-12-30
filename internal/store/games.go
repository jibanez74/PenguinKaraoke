package store

import (
	"database/sql"
	"fmt"
	"strings"
	"time"

	"github.com/jibanez74/PenguinKaraoke/internal/auth"
)

// Results of a turn.
const (
	Pass   = "pass"
	Fail   = "fail"
	Missed = "missed"
)

// Who decided a turn.
const (
	ByJudge = "judge"
	ByHost  = "host"
)

// Game is a finished game in a room. Host, Winner and each turn's Player are logins from Players.
type Game struct {
	Room       string
	Host       string
	Winner     string // empty: nobody won, or a tie
	Started    time.Time
	Ended      time.Time
	Langs      []string
	Secs       int
	Target     int
	EndedEarly bool
	Players    []GamePlayer
	Turns      []Turn
}

// GamePlayer is a player's final score.
type GamePlayer struct {
	auth.User
	Score int
}

// Turn is one finished turn.
type Turn struct {
	Player    string
	Word      string
	Lang      string
	Points    int
	NewWord   bool
	Result    string
	DecidedBy string // empty for a miss
	Song      string
	Artist    string
	Ended     time.Time
}

func orNull(s string) sql.NullString { return sql.NullString{String: s, Valid: s != ""} }

// SaveGame saves a finished game, all of it or nothing.
func (s *Store) SaveGame(g Game) error {
	return inTx(s.db, func(tx *sql.Tx) error {
		ended := g.Ended.UnixMilli()
		ids := map[string]int64{}
		for _, p := range g.Players {
			var id int64
			// Games can be saved out of order, when one had to be tried again: the latest one describes the player.
			err := tx.QueryRow(`INSERT INTO players (login, name, picture, first_seen, last_seen) VALUES (?1, ?2, ?3, ?4, ?4)
				ON CONFLICT (login) DO UPDATE SET
					name = iif(excluded.last_seen >= last_seen, excluded.name, name),
					picture = iif(excluded.last_seen >= last_seen, excluded.picture, picture),
					first_seen = min(first_seen, excluded.first_seen),
					last_seen = max(last_seen, excluded.last_seen)
				RETURNING id`, p.Login, p.Name, p.Picture, ended).Scan(&id)
			if err != nil {
				return fmt.Errorf("saving a player: %w", err)
			}
			ids[p.Login] = id
		}
		winner := sql.NullInt64{Int64: ids[g.Winner], Valid: g.Winner != ""}
		res, err := tx.Exec(`INSERT INTO games (room, host_id, winner_id, started_at, ended_at, langs, secs, target, ended_early) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
			g.Room, ids[g.Host], winner, g.Started.UnixMilli(), ended, strings.Join(g.Langs, ","), g.Secs, g.Target, g.EndedEarly)
		if err != nil {
			return fmt.Errorf("saving a game: %w", err)
		}
		game, err := res.LastInsertId()
		if err != nil {
			return err
		}
		for _, p := range g.Players {
			if _, err := tx.Exec("INSERT INTO game_players (game_id, player_id, score) VALUES (?, ?, ?)", game, ids[p.Login], p.Score); err != nil {
				return fmt.Errorf("saving a score: %w", err)
			}
		}
		for _, t := range g.Turns {
			if _, err := tx.Exec(`INSERT INTO turns (game_id, player_id, word, lang, points, new_word, result, decided_by, song, artist, ended_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
				game, ids[t.Player], t.Word, t.Lang, t.Points, t.NewWord, t.Result, orNull(t.DecidedBy), t.Song, t.Artist, t.Ended.UnixMilli()); err != nil {
				return fmt.Errorf("saving a turn: %w", err)
			}
		}
		return nil
	})
}
