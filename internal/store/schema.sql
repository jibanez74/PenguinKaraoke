-- The whole database. There are no migrations: after changing this file, raise schemaVersion
-- in store.go and run `make db-reset`, which moves the words to a new database.
-- AUTOINCREMENT: the ID of a player or game deleted by hand is never given to a new one.
-- Every time is in milliseconds since 1970: datetime(used_at / 1000, 'unixepoch') reads one.

-- Edit this table by hand; the game sees changes at once. To add a word:
--   INSERT INTO words (word, lang, points) VALUES ('parachute', 'en', 3);
CREATE TABLE words (
  id      INTEGER PRIMARY KEY,
  word    TEXT    NOT NULL COLLATE NOCASE CHECK (word = trim(word) AND length(word) BETWEEN 1 AND 60),
  lang    TEXT    NOT NULL CHECK (lang IN ('en', 'es', 'pt')),
  points  INTEGER NOT NULL CHECK (points IN (1, 2, 3)),
  used_at INTEGER, -- when a room last dealt it; NULL means it can be dealt
  UNIQUE (lang, word)
) STRICT;
CREATE INDEX words_to_deal ON words (lang, points, used_at);

-- Everyone who has finished a game in a room, as Tailscale last described them.
CREATE TABLE players (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  login      TEXT    NOT NULL UNIQUE,
  name       TEXT    NOT NULL,
  picture    TEXT    NOT NULL DEFAULT '',
  first_seen INTEGER NOT NULL,
  last_seen  INTEGER NOT NULL
) STRICT;

CREATE TABLE games (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  room        TEXT    NOT NULL,
  host_id     INTEGER NOT NULL REFERENCES players (id),
  winner_id   INTEGER REFERENCES players (id), -- NULL: nobody won, or a tie
  started_at  INTEGER NOT NULL,
  ended_at    INTEGER NOT NULL,
  langs       TEXT    NOT NULL, -- the room's decks, like 'en,pt'
  secs        INTEGER NOT NULL,
  target      INTEGER NOT NULL, -- 0: no limit
  ended_early INTEGER NOT NULL CHECK (ended_early IN (0, 1))
) STRICT;
CREATE INDEX games_by_end ON games (ended_at);

CREATE TABLE game_players (
  game_id   INTEGER NOT NULL REFERENCES games (id) ON DELETE CASCADE,
  player_id INTEGER NOT NULL REFERENCES players (id),
  score     INTEGER NOT NULL,
  PRIMARY KEY (game_id, player_id)
) STRICT, WITHOUT ROWID;

-- Keeps its own copy of the word, so editing the words never changes history.
CREATE TABLE turns (
  id         INTEGER PRIMARY KEY,
  game_id    INTEGER NOT NULL REFERENCES games (id) ON DELETE CASCADE,
  player_id  INTEGER NOT NULL REFERENCES players (id),
  word       TEXT    NOT NULL,
  lang       TEXT    NOT NULL,
  points     INTEGER NOT NULL,
  new_word   INTEGER NOT NULL CHECK (new_word IN (0, 1)), -- the singer swapped their first card
  result     TEXT    NOT NULL CHECK (result IN ('pass', 'fail', 'missed')),
  decided_by TEXT    CHECK (decided_by IN ('judge', 'host')), -- NULL for a miss
  song       TEXT    NOT NULL DEFAULT '',
  artist     TEXT    NOT NULL DEFAULT '',
  ended_at   INTEGER NOT NULL
) STRICT;
CREATE INDEX turns_by_game ON turns (game_id);
