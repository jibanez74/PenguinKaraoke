# Penguin Karaoke

**Sing the word** is a party game in the spirit of Grab the Mic. You draw a card with a word, then sing a real song that has that word in it before the buzzer. An AI judge listens, names the song, gives its verdict out loud and keeps score.

It runs on your own computer or home server and is played over **Tailscale**, at a private HTTPS address like `https://penguin-karaoke.<your-tailnet>.ts.net`, with no port to type. Everyone signs in with their Tailscale identity, picks a room from the live Rooms page and plays on their own phone. There's also a one-device mode for two people passing a phone around. It installs on a phone's home screen, and the one-device game works offline.

## Contents

- [Features](#features)
- [How to play](#how-to-play)
- [Multiplayer rooms](#multiplayer-rooms)
- [Get it running](#get-it-running)
  - [Before you start](#before-you-start)
  - [Option A: Docker Compose (recommended)](#option-a-docker-compose-recommended)
  - [Option B: The single binary](#option-b-the-single-binary)
  - [Your address: HTTPS, no port](#your-address-https-no-port)
- [Let players in](#let-players-in)
- [Troubleshooting](#troubleshooting)
- [Sign-in and security](#sign-in-and-security)
- [Configuration](#configuration)
- [Managing words](#managing-words)
- [Updating and stopping](#updating-and-stopping)
- [Install it on your phone](#install-it-on-your-phone)
- [Development](#development)
- [How it's built](#how-its-built)
- [Project layout](#project-layout)
- [Cost](#cost)
- [Roadmap](#roadmap)
- [License](#license)

## Features

**The game**
- Starts with 476 hand-sorted words in English, Spanish and Portuguese, worth 1, 2 or 3 points by difficulty, and drawn with weighting so easy words come up most. They live in a database, where you can [add more](#managing-words).
- Words don't repeat from one game to the next until the others of the same language and value have come up.
- Word decks can be one language or any mix, set for everyone or per player.
- You can add your own words, and the AI judge rates how hard each one is.
- An AI judge (GPT-6.3 Astra) hears the recording, checks that you sang at least one full line, with the exact word and the right lyrics, from a real song it knows, names the song and announces its verdict in English, Spanish or Portuguese.
- When there's no judge, players judge each other.
- Game-show sound effects, made in the browser with no audio files, with on/off and volume.
- A light and a dark theme that follow your device.

**Two ways to play**
- **Rooms (multiplayer):** a live list of rooms, signed in with Tailscale. The host sets the rules and starts the game, then everyone plays on their own phone and takes turns. The judge's word is final. A player who drops off gets a miss, and the host can start another game with the same rules.
- **One device:** two players pass one phone or laptop. This mode has overrule, undo, pause, round history and a keyboard shortcut, and the score survives a refresh. Refreshing on a verdict ends that turn, and a win stays on screen until you play again.

**Four pages, easy to get around**
- **Home** (`/`): what the game is, with one button for each way to play.
- **Rooms** (`/rooms`): start a room or join one, live.
- **Leaderboard** (`/leaderboard`): a podium, standings, highlights and recent games, for this month or all time, from every finished room game. Only signed-in players can see it.
- **About** (`/about`): the rules for both ways to play, points, the judge, the host's settings and signing in.
- A menu along the top on wider screens becomes a tab bar along the bottom on phones, in reach of a thumb. The game screens leave it out, so nothing covers the controls.

**An app on your phone**
- Installs to the home screen, with an install button on Android and step-by-step help on iPhone.
- Opens fast from files saved on the phone, and the one-device game works offline.
- Updates only when you tap "Update now", never in the middle of a song.
- Keeps the screen on while you play, so a phone doesn't lock in the middle of a song: during each turn on one phone, and for the whole game for players in a room. Menus and watching can still sleep.

**Easy to run**
- One file: the Go server has the whole React app built in.
- Docker Compose runs it next to a Tailscale container, which gives it its own HTTPS address and sign-in, with nothing to install on the host but Docker.

**Built carefully**
- Accessible to WCAG 2.2 AA: screen reader announcements, full keyboard play, contrast in both themes, reduced motion and high-contrast mode. Lighthouse scores 100 for accessibility.
- Error pages (not found, sign-in, offline, crash) look like part of the game.
- The API key stays on the server. Identity comes only from Tailscale Serve, over loopback.
- Strict TypeScript and ESLint with the React Compiler, and Go with one dependency (the SQLite driver), checked by golangci-lint. There are tests for the server, the rooms, accessibility, multiplayer and the installable app.

## How to play

1. **Draw a card.** It shows a word and what it's worth: 1 point for words in countless songs (love, corazón, saudade), 2 for medium ones (coffee, tequila, cachaça), 3 for hard ones (calculator, paraguas, geladeira).
2. **Sing before the buzzer.** The browser records while you sing at least one full line of a real song containing the exact word. Tap **Done, judge me** when you're finished.
3. **The judge decides.** The clip goes to **GPT-6.3 Astra**, which listens to the audio directly. It is strict: you must sing at least one full line, with the exact word on the card (plurals and other forms don't count), from a real song it can name, and get the lyrics right. If it isn't sure, you don't get the points. It names the song, awards the points and says the verdict out loud, with a roast of your performance whether you win or not.
4. **Take turns.** First to the target score (15 by default) wins.

Stuck? You get **one free new word per turn**.

In the one-device game, if you disagree with the judge, **Overrule** flips the call. If the judge is off or unreachable, players judge each other with **Sang it / Missed**. In rooms, the judge's word is final.

### Settings

| Setting | Rooms (the host sets it) | One device |
|---|---|---|
| Word decks | English, Español, Português: one or any mix, plus each player's own choice | The same, plus your own words |
| Time per card | 30, 45 or 60 seconds, or 1.5 or 2 minutes | The same |
| Target score | 10, 15, 20 or 30 points, or no limit | The same |
| Judge's language | English, Spanish or Portuguese | The same, plus switches for the judge listening and the judge speaking |
| Sound | Each player's own on/off | On/off and volume |
| Players | Up to 12, signed in with Tailscale | Two names |

In the one-device game, scores survive a refresh and stay in sync across tabs.

**Card draws** are weighted so about half are 1-pointers, a third 2-pointers and 15% 3-pointers, with no repeats until the deck runs out.

## Multiplayer rooms

- **Sign-in is Tailscale.** There are no accounts or passwords: Tailscale Serve tells the game who each visitor is. See [Let players in](#let-players-in).
- **Rooms page** (`/rooms`): every room on the server, live. Rooms waiting for players and finished rooms can be joined in one tap. Rooms in the middle of a game are locked but can be watched. Anyone can start a room. Someone arriving by invite link sees the room first and taps **Join this room**.
- **What happens next:** a box at the top of each room says what everyone is waiting for and holds the one button that person needs: Join for visitors, Start for the host. Screen readers hear it change when someone joins. The host's Start stays reachable while it can't be used yet, and says why.
- **Host:** whoever creates the room. Only the host changes the rules (word decks, time per card, target score, the judge's language) and starts the game, which needs at least 2 players. Between games, the host can also remove players who are offline.
- **If the host goes away:** once they've been offline for 20 seconds, any player can do the host's part: start or end a game, decide a turn, change the rules or remove players. Whoever does becomes the host.
- **Languages, for the room or per player:** the host's word decks (English, Español, Português: one or any mix) apply to everyone. Each player can pick their own for their own turns instead, for example Português for one player and Español for another. Everyone sees each player's choice in the lobby. Choices can change before or between games, not during one.
- **Locked while playing:** once the game starts, nobody else can join or leave until it's over, or until it's ended early (see **End game** below).
- **Turns:** everyone plays on their own phone. On your turn you get a few seconds to get ready, then your word and timer. Your phone records you and sends the clip to the judge. Everyone else sees the card and timer, and **only hears the judge's verdict**, which is final (no overrules).
- **Microphone:** it's on only during your turns, except on iPhone and iPad, where it stays on from the first time you allow it until the game ends or you leave the room, so the orange dot stays lit. A home screen app there asks for permission again about a minute after the mic goes off, which used to be almost every turn. Only your turns are recorded.
- **Dropped connection:** a player whose phone dies or loses signal stays in the game. Their turn runs out and counts as a miss (no points). Once they've been offline for 20 seconds, their turns are a miss right away, so nobody waits.
- **Play again:** when someone reaches the target score, the room opens up again. New people can join, and the host starts a new game with the same rules.
- If no AI judge is set up, it fails or contradicts itself on a turn, or the singer's microphone is blocked and they tap **Done**, the host decides that turn. They have a minute; after that it counts as a miss.
- **Lost connections:** a recording that doesn't get through is sent again until the turn is over. If the server restarts, players see that it's reconnecting, and then that the room is gone.
- **End game:** the host can end a game at any point, which is how a game with no point limit finishes. Whoever is ahead wins (nobody does on a tie, or if no one has scored), and a turn that hasn't been judged yet doesn't count.

Rooms live in memory: restarting the server clears them, and rooms nobody has looked at for 30 minutes are removed. When the server is asked to stop (Ctrl-C, or `docker compose down` or a restart), it stops taking new requests, gives those in progress, such as a judging, up to 25 seconds to finish, and closes the live updates so players' phones notice at once. Docker is allowed 30 seconds for this. The server allows 100 rooms at a time, and each person can host up to 5.

Calls that cost OpenAI credits are limited per player: 6 judgings at once, then one every 10 seconds; 5 word ratings, then one every 20 seconds; 12 spoken verdicts, then one every 5 seconds. Players who aren't signed in share one allowance. A real game stays well under these. If a limit is hit, the game carries on: players decide that turn, new words count as 2 points, and the browser reads the verdict. Room turns allow one recording each, so they need no extra limit.

**What counts for the leaderboard:** every room game that ends with a winner, or that is ended early after at least one finished turn. If every player leaves, the game ends by itself after the turn in progress, once they've been gone for 20 seconds, even if someone is still watching. One-device games don't count, because their players aren't signed in. Players are recognized by their Tailscale login and shown by their Tailscale name. The page never shows logins.

## Get it running

There are two ways to run it. Both end at the same place: the game at `https://<name>.<your-tailnet>.ts.net`, over HTTPS, with no port in the address and everyone signed in.

| | Option A: Docker Compose | Option B: The single binary |
|---|---|---|
| Best for | A home server, NAS or Raspberry Pi that runs all the time | Your own computer, or trying it out |
| You install | Docker | Go 1.27+, Node 22+ and Tailscale |
| Its address | Its own machine in your tailnet: `https://penguin-karaoke.<tailnet>.ts.net` | Your computer's name: `https://<your-computer>.<tailnet>.ts.net` |
| Serve is set up | Automatically, by `compose.yaml` | By you, with one command |

### Before you start

1. **A Tailscale account** and a tailnet. The free plan is enough. Sign up at [tailscale.com](https://tailscale.com).
2. **MagicDNS and HTTPS Certificates turned on.** In the Tailscale admin console, open the **DNS** page and enable both. MagicDNS gives machines their `.ts.net` names, and HTTPS Certificates lets Tailscale Serve put the game on HTTPS. Option B can turn HTTPS on for you the first time, but a container can't, so do it here.
3. **Optional: an OpenAI API key** for the AI judge and its voice, from [platform.openai.com](https://platform.openai.com/api-keys). Without one the game still runs, and players judge each other.

Copy the example settings file. You'll fill it in for either option:

```sh
git clone https://github.com/jibanez74/PenguinKaraoke.git
cd PenguinKaraoke
cp .env.example .env
```

`.env` holds your secrets. It's in `.gitignore` and `.dockerignore`, so it never ends up in Git or in the image.

### Option A: Docker Compose (recommended)

Compose runs two containers. One is **Tailscale**: it joins your tailnet as its own machine and serves the game over HTTPS with Tailscale Serve, which also signs players in. The other is the **game**, which shares the Tailscale container's network. No ports are opened on the host.

1. **Get a Tailscale auth key.** In the admin console, go to **Settings**, **Keys**, **Generate auth key**.
   - A **one-off** key is enough. Don't make it reusable.
   - Leave **Ephemeral** off, or the game's machine disappears from your tailnet whenever it stops.
   - If your tailnet requires device approval, turn on **Pre-approved**.
   - Leave **Tags** off. The game's machine then belongs to you, like your other devices, and is easy to share.
   - The key expires after at most 90 days if it's never used. It's only needed for the very first start.
2. **Fill in `.env`:**

   ```sh
   TS_AUTHKEY=tskey-auth-...      # the key from step 1
   OPENAI_API_KEY=sk-...          # optional: the AI judge
   # TS_HOSTNAME=penguin-karaoke  # optional: a different name for its address
   ```

3. **Start it:**

   ```sh
   make docker-up                 # same as: docker compose up -d --build
   ```

   The first build takes a few minutes: it builds the React app and the Go server inside Docker, then starts both containers. The game waits until Tailscale reports it's connected.
4. **Find your address.** In the admin console's **Machines** page, the game appears as `penguin-karaoke`. Its address is `https://penguin-karaoke.<tailnet>.ts.net`, and your tailnet's name is shown on the **DNS** page. You can also ask the container:

   ```sh
   docker compose exec tailscale tailscale serve status
   ```

   It shows something like `https://penguin-karaoke.tail1234.ts.net`. Open it on any device in your tailnet. The first visit can take a few seconds while Tailscale gets the HTTPS certificate.
5. **Keep it connected.** The auth key is only used to join the first time (`TS_AUTH_ONCE`). After that, the container keeps its login in a Docker volume called `tailscale-state`, so restarts and rebuilds keep the same machine and address. You can delete `TS_AUTHKEY` from `.env` once it's running. Tailscale still asks every machine to sign in again every 180 days by default, so in the admin console go to **Machines**, open the game machine's **⋯** menu and choose **Disable key expiry**.
6. **Let players in:** see [Let players in](#let-players-in).

Day to day:

| Command | What it does |
|---|---|
| `make docker-up` | Builds the image if anything changed, and starts or restarts both containers |
| `make docker-logs` | Follows the logs of both containers. Press Ctrl+C to stop following |
| `make docker-down` | Stops and removes the containers. The Tailscale login volume stays |
| `docker compose ps` | Shows whether both containers are running and healthy |

**Building for a Raspberry Pi** from a laptop: `docker buildx build --platform linux/arm64 -t penguin-karaoke .`. Node and Go run natively on the laptop, and Go cross-compiles the server, so the build stays fast. Building directly on the Pi with `make docker-up` works too, just more slowly.

### Option B: The single binary

This runs the game as one program on your computer, with Tailscale Serve (installed on the same computer) in front of it.

1. **Install** [Go 1.27 or newer](https://go.dev/dl/), [Node 22 or newer](https://nodejs.org) and [Tailscale](https://tailscale.com/download), and sign in to Tailscale with your own account.
2. **Fill in `.env`** with `OPENAI_API_KEY` if you want the AI judge. `TS_AUTHKEY` isn't used here: your computer is already signed in to Tailscale.
3. **Build and start it:**

   ```sh
   make run
   ```

   This builds the React app, compiles it into the Go server as `bin/penguin-karaoke` (about 22 MB) and starts it on `127.0.0.1:8080`. It only listens on your own computer, so nothing else on your network can reach it directly.
4. **Put it on your tailnet with HTTPS.** In a second terminal:

   ```sh
   tailscale serve --bg 8080
   ```

   This tells Tailscale to answer HTTPS on port 443 at your computer's `.ts.net` name and pass each request to the game on port 8080, adding who the visitor is. If HTTPS Certificates aren't on yet, the command opens a page that turns them on. `--bg` keeps Serve running in the background, including after a restart, until you turn it off.
5. **Find your address:** `tailscale serve status` shows something like `https://my-laptop.tail1234.ts.net`.
6. **Let players in:** see [Let players in](#let-players-in).

To stop serving, run `tailscale serve reset`. The game itself stops with Ctrl+C.

**Running it on another computer:** `bin/penguin-karaoke` is the whole game, with the pages, scripts, fonts, icons and word decks built in. Copy that one file, plus a `.env` next to it if you use the AI judge, then run `tailscale serve --bg 8080` there. Build it for that computer's system: `GOOS=linux GOARCH=arm64 make server` builds one for a Raspberry Pi.

### Your address: HTTPS, no port

Tailscale Serve is what gives the game a clean address:

- **No port:** Serve answers on the standard HTTPS port (443) and forwards each request to the game on `127.0.0.1:8080`. Players never see or type the 8080.
- **Real HTTPS:** Tailscale gets a certificate for your machine's `.ts.net` name, so browsers trust it.
- **Private:** only devices in your tailnet, or that you've shared the machine with, can open it. It isn't on the public internet.
- **Signed in:** Serve tells the game who each visitor is (see [Sign-in and security](#sign-in-and-security)).

HTTPS isn't optional. Browsers only allow the microphone on `localhost` or over HTTPS, phones only install apps from HTTPS, and sign-in only works through Serve. Opening the game at `http://<ip>:8080` instead gets you the one-device game at most, with no microphone on other devices.

The server reads the address each visitor used, so link previews, the canonical URL and the sitemap point at the right name with no configuration.

## Let players in

Each player needs a free Tailscale account, plus one of these:

| | Invite them to your tailnet | Share only the game's machine |
|---|---|---|
| Best for | Family and housemates who play often | Friends who come over now and then |
| What they can reach | Every device in your tailnet, unless your access rules limit it | Only the game's machine |
| How | Admin console, **Users**, **Invite users** | Admin console, **Machines**, the game machine's **⋯** menu, **Share**, then send them the link |
| Note | They count as a user on your Tailscale plan | They accept the link from their own Tailscale account. Unused links expire after 30 days |

Both ways sign players in. With Docker Compose, the game's machine is the `penguin-karaoke` one. With the single binary, it's your computer. If you use [access controls](https://tailscale.com/kb/1018/acls), allow players to reach that machine on port 443.

**On each player's phone:**

1. Install the Tailscale app, sign in with the account you invited or shared with, and turn it on.
2. Open the game's `https://…ts.net` address. They're signed in: the header shows their name and photo, taken from the account they use for Tailscale (Google, Apple, Microsoft, GitHub and so on).
3. Optional: put the game on the home screen (see [Install it on your phone](#install-it-on-your-phone)).

Keep the Tailscale app on while playing: the game needs it to reach the server. The one-device game needs none of this, and works offline once it's been opened.

## Troubleshooting

| What you see | Why | What to do |
|---|---|---|
| **Sign in with Tailscale** | The game was opened at another address (`localhost`, an IP address or a local hostname), so Serve didn't pass along who you are. Or the device has a [Tailscale tag](https://tailscale.com/kb/1068/tags), and tagged devices get no identity | Open the `.ts.net` address on a personal (not tagged) device |
| **Can't reach the game server** | The Tailscale app is off on the phone, or the server isn't running | Turn Tailscale on. On the server, check `docker compose ps` (Option A), or that `make run` is running and `tailscale serve status` shows it (Option B) |
| The browser can't open the address at all | The phone isn't on your tailnet yet, or the share hasn't been accepted | Accept the invite or share link, and sign in to the Tailscale app with that same account |
| A certificate warning, or the HTTPS address doesn't answer | HTTPS Certificates or MagicDNS are off in your tailnet | Turn both on in the admin console's **DNS** page |
| **The game isn't built yet** | The server was compiled before the React app was built | Run `make build` (Option B), or `make docker-up` (Option A builds everything itself) |
| The Tailscale container keeps restarting | The auth key was wrong, already used or expired | `make docker-logs` shows why. Put a new key in `.env` and run `make docker-up` |
| The address ends in `-1`, like `penguin-karaoke-1` | Your tailnet already had a machine with that name | Remove the old machine in the admin console, or set `TS_HOSTNAME` to another name before the first start |
| The judge never answers | No `OPENAI_API_KEY`, or the key has no credit | The game still works without it: players judge each other. Check the key in `.env`, then restart |

## Sign-in and security

**How sign-in works.** Each phone runs Tailscale, signed in with that person's account. When it opens the game's `.ts.net` address, the request travels over Tailscale's encrypted connection, and Tailscale knows which person it came from. Tailscale Serve, on the game's machine, adds three headers before passing the request on:

| Header | What it holds | What the game uses it for |
|---|---|---|
| `Tailscale-User-Login` | The login, usually an email address | Recognising returning players. It stays on the server: rooms tell players apart by number |
| `Tailscale-User-Name` | The display name, like "José Ibáñez" | The name everyone sees |
| `Tailscale-User-Profile-Pic` | A link to the account's photo (from Google, GitHub and so on) | The player's avatar |

Serve removes any copies of these headers that a visitor sends, so nobody can forge them through Serve. No headers means not signed in, and the game shows its **Sign in with Tailscale** page.

**Why it can't be faked:**

- The game only trusts these headers on connections from its own machine (loopback), which is where Serve connects from.
- It listens on `127.0.0.1` by default, so nothing else on the network can reach it around Serve.
- With Docker Compose, the game shares the Tailscale container's network, so Serve still reaches it over loopback. No port is published on the host, so the game can't be reached any other way at all.
- Put only Tailscale Serve in front of the game. Another proxy on the same machine (Caddy, nginx) would pass visitors' own `Tailscale-User-*` headers through, letting them pretend to be someone else.
- `DEV_USER` and `DEV_USER_HEADER` fake a sign-in for development and tests. Compose never passes them to the container, and they must never be set on a shared network.

**Secrets:**

- The only secrets are `OPENAI_API_KEY` and, for Docker Compose, `TS_AUTHKEY`. Both live in `.env`, which Git and Docker both ignore.
- The OpenAI key stays on the server: the judge and the judge's voice are called from Go, and the browser never sees the key.
- The Docker image holds no secrets. Compose passes the settings in when the container starts.

**The containers:** the game runs as a non-root user on a read-only filesystem, with every Linux capability dropped and privilege escalation blocked. The image has no shell or package manager.

## Configuration

Settings come from `.env` or the environment, and real environment variables win over `.env`. `.env.example` lists them all, with the optional ones commented out.

| Variable | Default | What it does |
|---|---|---|
| `OPENAI_API_KEY` | (none) | Turns on the AI judge and its voice. |
| `OPENAI_BASE_URL` | `https://api.openai.com/v1` | For a proxy or compatible API. |
| `JUDGE_MODEL` | `gpt-6.3-astra` | The model that listens to the clip. It must accept audio input. |
| `JUDGE_EFFORT` | `low` | Reasoning effort. `low` keeps verdicts quick. |
| `TTS` | `on` | `off` uses the browser's built-in voice instead. |
| `TTS_MODEL` | `gpt-realtime-2.1-mini` | The model that speaks the verdict. It must work with OpenAI's Realtime API. |
| `TTS_VOICE` | `marin` | The judge's voice. OpenAI recommends `marin` and `cedar`; `alloy`, `ash`, `ballad`, `coral`, `echo`, `sage`, `shimmer` and `verse` also work. |
| `TS_AUTHKEY` | (none) | **Docker Compose only.** The Tailscale auth key for the first start. |
| `TS_HOSTNAME` | `penguin-karaoke` | **Docker Compose only.** The machine name, and so the address: `https://<this>.<tailnet>.ts.net`. Set it before the first start. |
| `ADDR` | `127.0.0.1:8080` | Where the server listens. Keep it on loopback behind Tailscale Serve. Compose sets it for you. |
| `DB_PATH` | `data/karaoke.db` | The [database](#managing-words), made on the first start. Compose keeps it in `./data`. |
| `GAME_UID` / `GAME_GID` | `1000` | **Docker Compose only.** The user the game runs as, which must own `./data`. Use the output of `id -u` and `id -g`. |
| `STATIC_DIR` | (built in) | Serve the front end from this folder instead of the copy inside the binary, for example `web/dist` to try a new front-end build without recompiling Go. |
| `DEV_USER` | (none) | **Development only.** The identity for requests that don't come through Serve, as `login` or `login\|Name`. |
| `DEV_USER_HEADER` | `off` | **Development and tests only.** `on` lets an `X-Dev-User: login\|Name` header pick the identity. Never on a shared network. |

With Docker Compose, the game container only receives the judge settings above (`OPENAI_*`, `JUDGE_*`, `TTS*`). `ADDR` is fixed, and the development settings are deliberately left out.

## Managing words

The words, which of them have been used, the players and the finished games are in one SQLite file, `data/karaoke.db`. There's no screen for editing words: open the file with `sqlite3` or a program like DB Browser for SQLite. The game sees changes at once, even while it's running.

```sh
sqlite3 data/karaoke.db
```

```sql
-- Add words. lang is en, es or pt; points is 1 (easy), 2 or 3 (hard).
INSERT INTO words (word, lang, points) VALUES ('parachute', 'en', 3), ('mofongo', 'es', 3);

-- Change what a word is worth, or remove it. Past games keep their own copy.
UPDATE words SET points = 2 WHERE lang = 'en' AND word = 'parachute';
DELETE FROM words WHERE lang = 'en' AND word = 'parachute';

-- How many words are left in each group, and how to make them all available again.
SELECT lang, points, count(*) AS words, sum(used_at IS NULL) AS unused FROM words GROUP BY lang, points;
UPDATE words SET used_at = NULL;
```

```sql
-- Delete a game, such as a test one, with its scores and turns. The first line matters.
PRAGMA foreign_keys = ON;
DELETE FROM games WHERE id = 12;
```

In DB Browser, choose **Write Changes** soon after an edit. Until then the file is locked: games go on, but the words they deal aren't marked as used, a new game may not start, and finished games wait to be saved. Stopping the server while the file is locked loses the games that are waiting.

**How words are used up:** a word dealt in a room is marked as used and isn't dealt in any room again until its whole group, the words of the same language and value, has been used. Then that group starts again. Before each game, a group with fewer than 5 unused words per player (or half the group, if that's less) starts again early. The one-device game gets the same words when it's online, and keeps its own list of used ones on the phone.

**Changing the database's structure:** there are no migrations. Edit `internal/store/schema.sql`, raise `schemaVersion` in `store.go`, stop the game and run `make db-reset`. It makes a new database with your words, all of them available, and renames the old file. The stats start again, but the old file still has them. Your database's words are the ones that count: if `web/src/data/decks.json` has words yours doesn't, the command lists them for you to add.

**Sharing your words:** `make db-export-words` replaces `web/src/data/decks.json`, the list a first-time install starts with, with the words in your database. Look at `git diff` before committing it: words that were only in the file are gone.

**Backups:** stop the game and copy `data/karaoke.db`, or run `sqlite3 data/karaoke.db ".backup data/backup.db"` while it runs. Both files hold players' logins: Git and Docker ignore everything in `data/`, so keep copies there or outside the project.

## Updating and stopping

**Updating:** pull the new code and rebuild.

```sh
git pull
make docker-up        # Option A: rebuilds the image and restarts the game
make run              # Option B: rebuilds and starts the binary (stop the old one first)
```

Rooms in progress are lost on a restart, so update between games. The words and the stats are kept. If an update changes the database's structure, the game won't start, and its log (`make docker-logs`) says to run `make db-reset`. Stop the game first (`make docker-down`), then reset and start it again. Players' phones notice the new version and show an **Update now** bar. Nothing reloads in the middle of a song.

**Stopping:**

- Option A: `make docker-down` stops the game. The Tailscale login is kept, so `make docker-up` brings it back at the same address. To remove the machine for good, run `docker compose down -v`, which deletes the login volume too, then remove the machine in the admin console. Neither touches the database in `./data`.
- Option B: stop the game with Ctrl+C, and run `tailscale serve reset` to stop serving.

## Install it on your phone

It installs like an app, with its own icon and a full-screen window:

- **Android (Chrome, Edge, Samsung Internet) and desktop Chrome or Edge:** the home page and About page show an **Install the app** button.
- **iPhone and iPad:** in Safari, tap Share, then **Add to Home Screen**. The home page explains this on Apple devices.

Installing needs HTTPS, which Tailscale Serve provides. On Android, a long press on the icon offers shortcuts straight to the one-phone game or the rooms.

What the service worker (`web/sw/sw.ts`) does:

- **Opens fast:** every built file (scripts, styles, fonts, icons, about 550 kB) is saved on the device, so the app starts without waiting for the network.
- **Works offline:** the one-phone game plays without a connection, with you two judging. Rooms need the server, so offline the Rooms page says so and offers **Try again**. It also says when the server can't be reached, for example with Tailscale off, rather than asking you to sign in.
- **Saves the pages once per version,** together with the files they load, so an update that's waiting can't break offline play.
- **Never caches live data:** sign-in, room updates, recordings and the judge always go straight to the server.
- **Pages come from the server first:** they fall back to the saved copy after 5 seconds without an answer, or if the server is down.
- **Updates when you choose:** when a new version has downloaded, a bar at the top says so, with an **Update now** button. Installed apps check for a new version each time they come back to the screen.
- **Each release gets its own cache:** `scripts/build-sw.mjs` names it after a hash of the build, and updating clears the old one.

## Development

Development runs two processes: Vite serves the front end with instant reloads, and Go answers the API. Run each in its own terminal:

```sh
DEV_USER="you@example.com|You" make dev-server    # Go API on :8080, signed in as you
make dev-web                                      # Vite with hot reload on :5173 (passes /api to :8080)
```

Then open `http://localhost:5173`. `DEV_USER` stands in for Tailscale sign-in, since there's no Serve in front of the development server.

A fresh clone compiles before the front end is built, thanks to a committed placeholder (`web/dist/.keep`). The server then shows its "The game isn't built yet" page. The build puts the placeholder back each time, and it's never served.

### Make commands

| Command | What it does |
|---|---|
| `make run` | Builds everything and runs `bin/penguin-karaoke` |
| `make build` | Builds the React app (`make web`), then the server (`make server`) |
| `make dev-server` / `make dev-web` | The two development processes above |
| `make test` | Every unit test and static check: `make test-go` (go vet, Go tests with the race detector) and `make test-web` (TypeScript, strict ESLint, the React Compiler check and the Vitest tests) |
| `make coverage` | Coverage reports for Go and the front end |
| `make lint` | ESLint only |
| `make lint-go` | golangci-lint with `.golangci.yml`: dead code, duplication, unchecked errors and common Go mistakes. It needs golangci-lint v2 built with Go 1.27+ |
| `make e2e` | The browser tests (see [Tests](#tests)) |
| `make db-export-words` | Saves the database's words to `web/src/data/decks.json` (see [Managing words](#managing-words)) |
| `make db-reset` | Makes a new database with the same words, and keeps the old one under another name |
| `make docker-up` / `make docker-down` / `make docker-logs` | Docker Compose: start (building as needed), stop, follow the logs |

In `web/`, `npm run check` runs the type check, lint and compiler check, `npm test` runs the unit tests (`npm run test:watch` keeps them running), and `node scripts/make-images.mjs` redraws the social card and icons in `web/public/`.

### Tests

There are three layers. Each checks something the others can't, so nothing is tested twice.

**Go unit tests** (`make test-go`) run in-process against `httptest` servers on loopback, so real Tailscale headers work.

- `internal/store`: dealing without repeats, the check before a game, saving games, the leaderboard's sums, and exporting and resetting a database.
- `internal/rooms`: the game engine (turns, timeouts, drops, the host deciding, per-player decks) and, separately, its HTTP API: status codes, who may do what, and the live event streams.
- `cmd/server`: the whole server as players see it: sign-in, security headers, the judge, rating and speech endpoints, health and the health check, the built front end and its cache rules, compression and `.env` loading.
- `internal/judge`: exactly what is sent to OpenAI and how replies and errors are read.
- `internal/auth`, `internal/errorpage`, `internal/httpx`, `internal/strutil`: one small test file each.

Two shared helpers keep the tests short. `internal/openaitest` is a fake OpenAI API (verdicts, word ratings, speech and errors) used by the judge, server and browser tests. `internal/testutil` builds the recording uploads and a new database for each test.

**Front-end unit tests** (`make test-web`, Vitest with happy-dom and Testing Library) cover the logic that's easy to get subtly wrong: dealing cards, word weights (checked against the Go server's own numbers), saved state, the router and which page each address shows, the shared sign-in check, the leaderboard ranking, the screen-reader announcer, the judge's voice and its fallbacks, both API clients, the live-update hook, and the components with tricky accessibility (the word card, deck picker and error panels). `web/src/test/` has the shared setup, a fetch mock, a fake audio player, a fake live-update stream and shared room data.

**Browser tests** (`make e2e`, Playwright) play real games in Chrome against the real Go server, with the fake OpenAI behind it, and run axe-core (WCAG 2.2 AA) on every screen. The tests start everything themselves.

- `one-device.spec.ts`: a whole game by keyboard in light mode on a phone and dark mode on a laptop: your own words, the judge, overruling, players judging and a win. It also checks the score survives a refresh.
- `rooms.spec.ts`: four players (a host, two players and a late arrival) play a room: the live room list, joining, host-only rules, per-player decks, the lock at start, turns, verdicts for everyone, a dropped player's miss and removing them afterwards. It also checks the error pages: not found (a real 404), a room that's gone, Tailscale sign-in and an unknown API address.
- `recovery.spec.ts`: what players see when the server restarts, and a turn with a blocked microphone.
- `pages.spec.ts`: the menu reaches every page on a phone (as a bottom tab bar) and a laptop, in light and dark mode, and the home page's two buttons lead to the two ways to play.
- `installable.spec.ts`: Chrome's install checks, the install button, the iPhone steps, offline play, a server that's down, the offline Rooms page and an update arriving.

`web/e2e/fixtures.ts` holds what the browser tests share: the accessibility audit, signed-in players and the API stand-ins. A failed test leaves a trace in `web/.e2e/results/`; open it with `npx playwright show-trace`.

Every pull request and every push to main runs all three layers on GitHub (`.github/workflows/tests.yml`): Go vet, tests and lint; the front-end checks and unit tests; and the browser tests in Google Chrome. A failed browser run uploads its traces as an artifact. To block merging until they pass, turn on **Require status checks to pass** for `main` under the repository's Settings, Branches.

The browser tests and `make-images` need Chrome: set `CHROME_PATH` if Playwright's own Chromium isn't installed. They also need Go, to build the server.

## How it's built

### Server: Go with one dependency

One binary serves the app, the judge API and the multiplayer rooms. The built React app is compiled in with `go:embed` (`web/dist.go`), and so are the words a new database starts with and the server's own error pages. `STATIC_DIR` can point it at a folder instead.

- **Rooms** (`internal/rooms`) are an in-memory hub guarded by one mutex. The server deals the cards, runs each turn's timer, sends the singer's clip to the judge and generates the spoken verdict once for the whole room.
- **The database** (`internal/store`) is SQLite through [`modernc.org/sqlite`](https://pkg.go.dev/modernc.org/sqlite), which is pure Go, so the server is still one file with nothing to install. `schema.sql` describes every table. A finished game is saved in one transaction, in the background, and tried again until it works if the file is locked. Rooms in progress stay in memory.
- **Live updates:** clients follow the room list and their room over **Server-Sent Events**, which work through Tailscale Serve and reconnect after a dropped connection or a server restart, and act with small JSON requests.
- **The judge** (`internal/judge`): clips go to the OpenAI Responses API as inline `input_audio`, with a strict JSON-schema verdict. The verdict is spoken over the Realtime API's WebSocket ([`coder/websocket`](https://github.com/coder/websocket)) and sent to players as a WAV file, so the API key never reaches the browser. The voice can change a word now and then; the server logs it when it does.
- **The judge's voice in the browser** (`web/src/speech.ts`), for both ways to play: the line downloads during the fanfare, and the browser's own voice steps in if the server's can't be had. Meanwhile screen readers announce only the result, so they don't talk over the judge. If no voice can speak, they announce the whole line.
- **Shared helpers:** `internal/httpx` holds the JSON answers and errors and reads request bodies and recordings for every handler. `internal/strutil` shortens text without splitting accented letters.
- **Also:** gzip for text responses, standard security headers, refusal of changes sent from other websites, recovery from crashes in handlers, `robots.txt` and `sitemap.xml`, the visitor's address filled into the page on each request, and a `healthcheck` command for Docker.

### Container image

`Dockerfile` builds in three stages:

1. **The React app**, with Node 26 on Debian.
2. **The Go server**, with the official Debian-based `golang:1.27` image and the React build compiled in. Alpine isn't used: its Go image isn't officially supported by the Go project, and its musl C library can behave differently.
3. **The runtime image:** just the binary on [distroless static](https://github.com/GoogleContainerTools/distroless) (`static-debian13:nonroot`). It's about 2 MB plus the binary, with no shell, package manager or C library, and it runs as a non-root user.

The server is built with `CGO_ENABLED=0`, which makes it a fully static Go program. It doesn't use the system's C library at all, so the musl-versus-glibc performance differences that affect some programs on Alpine don't apply. The two build stages run on the building machine's own architecture, and Go cross-compiles for the target, so building for a Raspberry Pi stays fast.

`compose.yaml` adds the official `tailscale/tailscale` container:

- It joins the tailnet with `TS_AUTHKEY`, once, and keeps its state in the `tailscale-state` volume.
- It serves the game through a Serve config written into `compose.yaml`: HTTPS on 443, proxying to `http://127.0.0.1:8080`, with Funnel (public access) off. Tailscale fills in the machine's own `.ts.net` name when it starts.
- It runs in userspace networking mode, so it needs no extra privileges or `/dev/net/tun`.
- It has a health check, and the game only starts once Tailscale is connected.

### Front end: React 19 + TypeScript + Vite

React 19 features in use:

- **Static prerendering** (`react-dom/static`): the build renders the start screen to HTML (`scripts/prerender.mjs`), and the browser **hydrates** it with `hydrateRoot`. Search engines, link previews and slow phones see the real page before any JavaScript runs.
- **Actions:** adding your own words is a `<form action>` with `useActionState` for the result, `useFormStatus` for the busy button and `useOptimistic` so new words appear instantly while the judge rates them.
- **Document metadata:** a `<title>` rendered in the tree follows the game ("Raissa's turn", "3 points for José!"), and React puts it in `<head>`.
- **`useEffectEvent`** for the timer and keyboard shortcut, **`ref` as a prop** (no `forwardRef`), and the root error callbacks: `onUncaughtError`, `onRecoverableError`, and `onCaughtError` for errors the error boundary turned into the error page.
- **`useSyncExternalStore`** for saved settings and scores, so prerendered HTML hydrates without mismatches and other tabs stay in sync.
- **`lazy` and `Suspense`:** the room screens, the one-device game and the leaderboard load only when opened, so the first page loads fast.
- **`useId`** gives each error panel its own heading ID.
- **React Compiler** memoizes every component at build time, with no hand-written `useMemo`, `useCallback` or `memo`. `npm run compiler:check` fails if it skips any component, since it otherwise skips them silently (it can't compile `try…finally` yet, for example).

Routing is a small router of about 40 lines (`web/src/router.ts`), built on the History API and `useSyncExternalStore`. With three pages, a library wasn't worth its weight. Links stay real `<a>` elements, so opening one in a new tab works.

### Code quality

- **ESLint 9, strict** (`web/eslint.config.js`): typescript-eslint `strictTypeChecked` + `stylisticTypeChecked` with full type information, `eslint-plugin-react-hooks` with every React Compiler rule as an error, `@eslint-react` strict type-checked, `jsx-a11y` strict, react-refresh, and a project rule that bans inline styles. Warnings fail the run. ESLint stays on 9 because `eslint-plugin-jsx-a11y` doesn't support 10 yet.
- **TypeScript, strict**, plus `noUncheckedIndexedAccess`, `verbatimModuleSyntax`, `erasableSyntaxOnly`, `noImplicitOverride` and `noImplicitReturns`.
- **Go:** golangci-lint with 19 checks (`.golangci.yml`), including unused code, duplication, unchecked errors and error comparisons. It reports zero issues, and every package has tests that pass with the race detector.
- Server responses are validated at runtime before use, not just cast.

### Logo and icons

- **Logo** (`web/src/assets/logo.svg`): a penguin singing into a microphone on a word card. It's the source for the favicon, app icons and social card (`node scripts/make-images.mjs` redraws them all).
- **Icons:** a custom SVG set made for this game (`web/src/components/Icon.tsx`), with no icon library. There are 25 icons on one 24px grid, with rounded 2.4px strokes and filled accents, drawn in `currentColor` so they take the colour of their text. They sit beside labels, never replace them, and are hidden from screen readers. Use one with `<Icon name="mic" />` or `<Button icon="mic">`.

### CSS: plain and modern, no framework, no inline styles

- `web/src/styles/`: cascade layers declared once (`reset < tokens < base < components < utilities`), and design tokens as custom properties, with `light-dark()` for the dark theme.
- One **CSS Module** per component, next to its `.tsx`, inside `@layer components`.
- Native nesting, logical properties, `:has()`, and a container query that sizes the word to the card.
- **Fonts** are self-hosted, so there are no third-party requests. Shrikhand, a retro karaoke-bar display face, is for titles and the word on the card. Atkinson Hyperlegible Next, made by the Braille Institute for low-vision readers, is for everything else. Both cover Spanish and Portuguese accents.

### Error pages

Every error looks like part of the game: a pink card from the deck, dealt at a tilt, with a word on it. Then comes what happened, what to do next, and the error code in small print.

| Screen | Card | When |
|---|---|---|
| We couldn't find that page (404) | Lost | Any address the game doesn't have. The server also answers it with a real 404 status. |
| This room is gone (404) | Gone | A room link after the room has been cleaned up. |
| Sign in with Tailscale (401) | Backstage | Opened without Tailscale identity. It's a full page in a room, and a panel on the Rooms page, which keeps the one-phone game open. |
| Can't reach the game server / You're offline | Offline | The server doesn't answer, for example with Tailscale off. |
| Something went wrong (500) | Off-key | A page crashes while rendering. An error boundary catches it, moves focus to the message, and offers Reload plus the error text for a bug report. |
| This page didn't load | Offline | Part of the app couldn't download. |

The server has its own versions (`internal/errorpage`), with the same fonts, colours and card, for when the app can't load at all:

- **500:** a handler crashes. The request gets the error page instead of a dropped connection, and a live stream that had already started just ends.
- **503:** the front end hasn't been built ("Soundcheck").
- **API errors:** unknown API addresses answer with JSON, like the rest of the API.

### Accessibility (WCAG 2.2 AA)

- **Lighthouse accessibility: 100.** axe-core passes on every one-device game screen in light and dark mode, and on every room screen and error page, in the browser tests.
- Screen readers hear every moment through a live region: the word and its points, the 30, 10 and 5-second warnings, the verdict, overrules and whose turn it is. Spanish and Portuguese words carry `lang`, so they're pronounced correctly.
- Fully keyboard playable (Space draws a card). Focus moves to the next action as the turn changes.
- Every text colour meets contrast in both themes. Reduced motion and Windows high-contrast mode are supported.

### SEO and sharing

**Lighthouse: SEO 100 and best practices 100. Performance is 98 to 100 on every page, with layout shift near zero.**

- Prerendered HTML with a descriptive title, meta description and a "How to play" section.
- Open Graph and X/Twitter cards with a 1200×630 preview image, so links unfurl in iMessage, WhatsApp, Slack and Discord.
- JSON-LD structured data (`WebApplication`), canonical URL, `robots.txt` and `sitemap.xml`.
- Favicon, Apple touch icon, maskable app icons and a web app manifest.

On a private Tailscale network, search engines can't reach the site. These tags still make link previews, browser history, tabs and home-screen installs look right.

## Project layout

```
cmd/server/           Go HTTP server (+ tests): main.go starts and stops it, server.go has the routes; also the API,
                      front end, middleware, settings and commands, one file each
internal/auth/        Tailscale identity (+ tests)
internal/rooms/       Multiplayer rooms (+ tests): hub.go has the rooms, game.go and turn.go the play, save.go the
                      finished games, events.go the live streams, http.go the API
internal/store/       The SQLite database: words, players, finished games, leaderboard (+ tests); schema.sql has the tables
internal/judge/       GPT-6.3 Astra judge, word rating and TTS client (+ tests)
internal/errorpage/   The server's own error pages (500, 503, 404) and crash recovery (+ tests)
internal/httpx/       Shared HTTP helpers: JSON answers and errors, reading JSON bodies and recordings (+ tests)
internal/strutil/     Shortening text without splitting accented letters (+ tests)
internal/openaitest/  A fake OpenAI API for tests; fakeopenai/ runs it for the browser tests
internal/testutil/    Shared Go test helpers
web/decks.go          Lets the Go server read decks.json
web/dist.go           Compiles the built front end into the server binary
web/dist/.keep        Placeholder so a fresh clone compiles before the front end is built
web/src/data/         decks.json: the words a new database starts with, and the browser's until it has seen the server's
web/src/pages/        Home, About and Leaderboard pages; leaderboard-data.ts fetches the numbers
web/src/multi/        Rooms page and room screens
web/src/components/Page.tsx  The layout every page shares: header, menu, title, panels
web/src/components/Form.tsx  The settings fields both ways to play share: groups, chips, menus
web/src/Root.tsx      Routes: / home, /rooms, /leaderboard, /about, /room/<id>, /local one-device game, anything else not found
web/src/router.ts     The small History API router
web/src/App.tsx       The one-device game
web/src/game.ts       One-device game rules: dealing, scoring, settings
web/src/words.ts      Deck types, language names, point weights
web/src/rules.ts      The rules to choose from (time, target), for both ways to play
web/src/format.ts     Counts ("3 points") and error messages as text
web/src/sound.ts      Sound effects, made with the Web Audio API
web/src/speech.ts     The judge's voice, and the browser's when it can't be had
web/src/recorder.ts   Microphone recording
web/src/store.ts      Saved state (useSyncExternalStore)
web/src/pwa.ts        Install button, update banner and online state; registers the service worker
web/src/components/   React components, each with its CSS Module (Icon.tsx is the icon set)
web/src/assets/       Logo
web/src/styles/       Global CSS layers and design tokens
web/src/entry-server.tsx   Build-time prerender entry
web/sw/sw.ts          The service worker (built into dist/sw.js by scripts/build-sw.mjs)
web/scripts/          Prerender, service worker build, compiler check, image generator
web/src/**/*.test.*   Front-end unit tests (Vitest); web/src/test/ has their shared setup
web/e2e/              Browser tests (Playwright): specs, shared fixtures, and the servers they start
web/public/           Icons, social card, manifest
prototype/            The original single-file version (no judge, opens in any browser)
data/                 The database (ignored by Git)
Dockerfile            The image: Node and Go build stages, then the binary on distroless
compose.yaml          The game plus a Tailscale container (Serve, HTTPS, sign-in)
.dockerignore         Keeps secrets, Git history and build output out of the image
.env.example          Every setting, documented; copy it to .env
.github/workflows/    Runs every test on each pull request and push to main
.golangci.yml         Go lint checks (make lint-go)
web/vitest.config.ts  Unit test settings
Makefile              Build, run, test, lint and Docker commands
LICENSE               MIT
```

## Cost

Audio counts as roughly 1,200 input tokens per minute. With the instructions and the judge's short answer, a turn comes to about 3 to 4 cents at current GPT-6.3 Astra pricing, plus a fraction of a cent for the spoken verdict: under a dollar for a typical game. Rating your own words is a small text request. Without an API key, everything is free and players judge each other.

## Roadmap

Planned but not built yet:

- **Logging:** request and error logs worth reading, for spotting problems on the server.
- **Cheaper judging:** local Whisper (whisper.cpp) to turn the singing into text, judged with a ChatGPT subscription instead of per-call API pricing, and Piper for the judge's voice. The current API judge stays as a backup setting.
- **The official OpenAI Go SDK** (`github.com/openai/openai-go`) instead of raw HTTP calls.

Known limits today:

- Rooms are lost when the server restarts.
- On iPhone, installing is manual (Share, then Add to Home Screen), because Safari has no install button for websites.
- Tailscale devices with tags get no identity, so play from personal devices.

## License

[MIT](LICENSE) © 2026 José Ibáñez
