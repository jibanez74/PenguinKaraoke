# Penguin Karaoke

**Sing the word** is a party game in the spirit of Grab the Mic. You draw a card with a word, then sing a real song that has that word in it before the buzzer. An AI judge listens, names the song, gives its verdict out loud and keeps score.

It runs on your own machine and is played over **Tailscale**. Everyone signs in with their Tailscale identity, picks a room from a live dashboard and plays on their own phone. There's also a one-device mode for two people passing a phone around. It installs on a phone's home screen, and the one-device game works offline.

## Contents

- [Features](#features)
- [How to play](#how-to-play)
- [Multiplayer rooms](#multiplayer-rooms)
- [Signing in with Tailscale](#signing-in-with-tailscale)
- [Quick start](#quick-start)
- [Configuration](#configuration)
- [Run it with Docker Compose](#run-it-with-docker-compose)
- [Playing on a phone or TV](#playing-on-a-phone-or-tv) (including installing it)
- [Development](#development)
- [How it's built](#how-its-built)
- [Project layout](#project-layout)
- [Cost](#cost)
- [Roadmap](#roadmap)
- [License](#license)

## Features

**The game**
- 476 hand-sorted words in English, Spanish and Portuguese, worth 1, 2 or 3 points by difficulty, and drawn with weighting so easy words come up most.
- Word decks can be one language or any mix, set for everyone or per player.
- You can add your own words, and the AI judge rates how hard each one is.
- An AI judge (GPT-6.3 Astra) hears the recording, checks that you sang, that the word is in the lyrics and that the song is real, names the song and announces its verdict in English, Spanish or Portuguese.
- When there's no judge, players judge each other.
- Game-show sound effects, made in the browser with no audio files, with on/off and volume.
- A light and a dark theme that follow your device.

**Two ways to play**
- **Rooms (multiplayer):** a live dashboard of rooms, signed in with Tailscale. The host sets the rules and starts the game, then everyone plays on their own phone and takes turns. The judge's word is final. A player who drops off gets a miss, and the host can start another game with the same rules.
- **One device:** two players pass one phone or laptop. This mode has overrule, undo, pause, round history and a keyboard shortcut, and the score survives a refresh.

**An app on your phone**
- Installs to the home screen, with an install button on Android and step-by-step help on iPhone.
- Opens fast from files saved on the phone, and the one-device game works offline.
- Updates only when you tap "Update now", never in the middle of a song.

**Built carefully**
- Accessible to WCAG 2.2 AA: screen reader announcements, full keyboard play, contrast in both themes, reduced motion and high-contrast mode. Lighthouse scores 100 for accessibility.
- Error pages (not found, sign-in, offline, crash) look like part of the game.
- The API key stays on the server. Identity comes only from Tailscale Serve, over loopback.
- Strict TypeScript and ESLint with the React Compiler, Go standard library only, with tests for the server, the rooms, accessibility, multiplayer and the installable app.

## How to play

1. **Draw a card.** It shows a word and what it's worth: 1 point for words in countless songs (love, corazón, saudade), 2 for medium ones (coffee, tequila, cachaça), 3 for hard ones (calculator, paraguas, geladeira).
2. **Sing before the buzzer.** The browser records while you sing at least one line of a real song containing the word. Tap **Done, judge me** when you're finished.
3. **The judge decides.** The clip goes to **GPT-6.3 Astra**, which listens to the audio directly and checks three things: did you actually sing, is the word in the lyrics, and is it a real song. It names the song, awards the points and says the verdict out loud.
4. **Take turns.** First to the target score (15 by default) wins.

Stuck? You get **one free new word per turn**.

In the one-device game, if you disagree with the judge, **Overrule** flips the call. If the judge is off or unreachable, players judge each other with **Sang it / Missed**. In rooms, the judge's word is final.

Word decks can be English, Spanish, Portuguese or any mix, for everyone or per player (each player can pick their own languages for their turns).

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

**Card draws** are weighted so about half are 1-pointers, a third 2-pointers and 15% 3-pointers, with no repeats until the deck runs out. The 476 built-in words are sorted by hand.

## Multiplayer rooms

- **Sign-in is Tailscale.** There are no accounts or passwords: `tailscale serve` tells the app who each visitor is. See [Signing in with Tailscale](#signing-in-with-tailscale) to set it up.
- **Dashboard** (`/`): every room on the server, live. Rooms waiting for players and finished rooms can be joined; rooms mid-game are locked but can be watched. Anyone can start a room.
- **Host**: whoever creates the room. Only the host changes the rules (word decks, time per card, target score, the judge's language) and starts the game, which needs at least 2 players.
- **Languages, for the room or per player**: the host's word decks (English, Español, Português: one or any mix) apply to everyone, and each player can pick their own for their own turns instead, for example Português for one player and Español for another. Everyone sees each player's choice in the lobby.
- **Locked while playing**: once the game starts nobody else can join or leave until it's over.
- **Turns**: everyone plays on their own phone. On your turn you get a few seconds to get ready, then your word and timer; your phone records you and sends the clip to the judge. Everyone else sees the card and timer, and **only hears the judge's verdict**, which is final (no overrules).
- **Dropped connection**: a player whose phone dies or loses signal stays in the game; their turn runs out and counts as a miss (no points).
- **Play again**: when someone reaches the target score, the room opens up again; new people can join, and the host starts a new game with the same rules.
- If no AI judge is configured (or it fails on a turn), the host decides that turn.

Rooms live in memory: restarting the server clears them, and rooms nobody has looked at for 30 minutes are removed. The server allows 100 rooms at a time, and each person can start up to 5. A leaderboard of past games is on the [roadmap](#roadmap).

## Signing in with Tailscale

The game has no accounts and no passwords. You're signed in by being on the Tailscale network (the "tailnet"): Tailscale Serve tells the game who you are, and your name and photo come from the account you use for Tailscale (Google, Apple, Microsoft, GitHub and so on). The one-device game needs none of this.

### 1. Set up the server (once)

On the computer that runs the game:

1. Install [Tailscale](https://tailscale.com/download) and sign in with your own account.
2. Start the game: `make run`. It listens on `127.0.0.1:8080`, so only Serve can reach it.
3. Put it on your tailnet with HTTPS:

   ```sh
   tailscale serve --bg 8080
   ```

   The first time, if your tailnet doesn't have HTTPS certificates turned on yet, the command opens a page that turns them on for you. `--bg` keeps the game served in the background, including after a restart, until you turn it off.
4. Run `tailscale serve status` to see the game's address. It looks like `https://<machine>.<tailnet>.ts.net`, and it's the address everyone uses.

To stop serving, run `tailscale serve reset`.

### 2. Let people in

Each player needs a free Tailscale account and one of these:

| | Invite them to your tailnet | Share only the game's computer |
|---|---|---|
| Best for | Family and housemates who play often | Friends who come over now and then |
| What they can reach | Every device in your tailnet, unless your access rules limit it | Only the game's computer |
| How | Admin console, **Users**, **Invite users** | Admin console, **Machines**, the computer's **⋯** menu, **Share**, then send them the link |
| Note | They count as a user on your Tailscale plan | They accept the link from their own Tailscale account. Unused links expire after 30 days |

Both ways sign players in. If you use [access controls](https://tailscale.com/kb/1018/acls), allow players to reach the game's computer on port 443.

### 3. On each player's phone

1. Install the Tailscale app, sign in with the account you invited or shared with, and turn it on.
2. Open the `https://<machine>.<tailnet>.ts.net` address. You're signed in: the dashboard shows your name and photo.
3. Optional: put the game on your home screen (see [Install it on your home screen](#install-it-on-your-home-screen)).

Keep the Tailscale app on while you play. The game needs it to reach the server.

### If it doesn't sign you in

| What you see | Why | What to do |
|---|---|---|
| **Sign in with Tailscale** | The game was opened at another address (`localhost`, an IP address or a local hostname), so Serve didn't pass along who you are. Or the device has a [Tailscale tag](https://tailscale.com/kb/1068/tags), and tagged devices get no identity | Open the `.ts.net` address on a personal (not tagged) device |
| **Can't reach the game server** | The Tailscale app is off on the phone, or the server isn't running | Turn Tailscale on. On the server, check `make run` and `tailscale serve status` |
| The browser can't open the address at all | The phone isn't on your tailnet yet, or the share hasn't been accepted | Accept the invite or share link, and sign in to the Tailscale app with that same account |

### Identity and security

`tailscale serve` proxies tailnet traffic to the app and adds `Tailscale-User-Login`, `Tailscale-User-Name` and `Tailscale-User-Profile-Pic` headers, removing any copies a visitor sends. The server only trusts those headers on connections from the same machine (which is where Serve connects from), and listens on `127.0.0.1` by default, so nobody can reach it around Serve and claim to be someone else. Devices with [tags](https://tailscale.com/kb/1068/tags) don't get identity headers, so use the game from user devices.

Put only `tailscale serve` in front of the server. Another proxy on the same machine (Caddy, nginx) would pass visitors' own `Tailscale-User-*` headers through, letting them pretend to be someone else.

## Quick start

Requires **Go 1.27+** and **Node 20+**.

```sh
git clone https://github.com/jibanez74/PenguinKaraoke.git
cd PenguinKaraoke
cp .env.example .env      # add your OPENAI_API_KEY
make run                  # builds everything, serves on http://localhost:8080
```

`make run` builds the React app, compiles it into the Go server and starts it. The result is a single file, `bin/penguin-karaoke` (about 14 MB), with the whole game inside: the pages, scripts, fonts, icons and word decks. To run the game on another computer, copy just that file, plus a `.env` next to it if you use the AI judge. Build it for that computer's system, for example `GOOS=linux GOARCH=arm64 make server` for a Raspberry Pi.

Without an API key the game still runs; players judge each other.

The only secret is `OPENAI_API_KEY`, and it stays on the server: the browser never sees it. `.env` is in `.gitignore`, so it can't be committed by accident. `.env.example` lists every setting, with the optional ones commented out.

## Configuration

Set in `.env` or the environment (real environment variables win).

| Variable | Default | What it does |
|---|---|---|
| `OPENAI_API_KEY` | (none) | Turns on the AI judge and its voice. |
| `JUDGE_MODEL` | `gpt-6.3-astra` | Model that listens to the clip. Must accept audio input. |
| `JUDGE_EFFORT` | `low` | Reasoning effort. `low` keeps verdicts quick. |
| `TTS` | `on` | `off` uses the browser's built-in voice instead. |
| `TTS_MODEL` / `TTS_VOICE` | `gpt-4o-mini-tts` / `coral` | The judge's speaking voice. |
| `ADDR` | `127.0.0.1:8080` | Where the server listens. Keep it on loopback behind `tailscale serve`. |
| `STATIC_DIR` | (compiled in) | Serve the front end from this folder instead of the copy inside the binary, for example `web/dist` to try a new front-end build without recompiling Go. |
| `OPENAI_BASE_URL` | `https://api.openai.com/v1` | For a proxy or compatible API. |
| `DEV_USER` | (none) | **Development only.** Identity for requests that don't come through Serve, as `login` or `login\|Name`. |
| `DEV_USER_HEADER` | `off` | **Development and tests only.** `on` lets an `X-Dev-User: login\|Name` header pick the identity. Never on a shared network. |

## Run it with Docker Compose

Compose runs two containers: the game, and a Tailscale container that puts it on your tailnet at `https://penguin-karaoke.<tailnet>.ts.net`. Nothing is installed on the host apart from Docker, and no ports are opened on it.

1. **Turn on HTTPS for your tailnet**, if you haven't already: in the Tailscale admin console's **DNS** page, enable **HTTPS Certificates**. Serve needs it, and inside a container there's no prompt to turn it on for you.
2. **Get an auth key.** In the Tailscale admin console, go to **Settings**, **Keys**, **Generate auth key**. A one-off key is enough. Leave **Ephemeral** off, or the game's machine disappears from your tailnet when it stops. If your tailnet requires device approval, turn on **Pre-approved**.
3. **Set up `.env`:**

   ```sh
   cp .env.example .env     # set TS_AUTHKEY, and OPENAI_API_KEY for the AI judge
   ```

4. **Start it:**

   ```sh
   make docker-up           # docker compose up -d --build
   ```

   The first build takes a few minutes. After that, `make docker-logs` follows the logs and `make docker-down` stops it.
5. **Keep it signed in.** The key is only used the first time: the Tailscale container saves its login in a Docker volume (`tailscale-state`). Machines still have to sign in again every few months (180 days by default), so in the admin console go to **Machines**, open the game machine's **⋯** menu and choose **Disable key expiry**.
6. **Let people in** and play, exactly as in [Signing in with Tailscale](#signing-in-with-tailscale): players open `https://penguin-karaoke.<tailnet>.ts.net`.

To use another name, set `TS_HOSTNAME` in `.env` before the first start.

**How it fits together**

- **Sign-in still comes from Tailscale Serve, over loopback.** The game container shares the Tailscale container's network (`network_mode: service:tailscale`), so Serve reaches the game at `127.0.0.1:8080`, the only place the game trusts identity headers from. The Serve setup is written into `compose.yaml`, so there's nothing to run by hand.
- **The image is just the binary.** `Dockerfile` has three steps:
  - It builds the React app with Node, on Debian.
  - It compiles the server with the official Debian-based Go image. Alpine isn't used, because the Go project doesn't officially support that variant.
  - It copies the result onto [distroless static](https://github.com/GoogleContainerTools/distroless), which is about 2 MB, with no shell and no libc, and runs as a non-root user.

  The server is built with `CGO_ENABLED=0`, so it's a fully static Go program, and the C library underneath makes no difference to its speed.
- **Locked down:** the game container's filesystem is read-only, it runs with no Linux capabilities, and it publishes no ports. Both containers have health checks. The game's is `penguin-karaoke healthcheck`, since the image has no curl.
- **Other computers:** for a Raspberry Pi, build on your laptop with `docker buildx build --platform linux/arm64 -t penguin-karaoke .`. Node and Go run natively, and Go cross-compiles.

## Playing on a phone or TV

Browsers only allow the microphone on `localhost` or over HTTPS, and rooms need Tailscale identity, so run it behind Tailscale Serve:

```sh
make run                     # serves on 127.0.0.1:8080
tailscale serve --bg 8080    # HTTPS + identity for everyone in your tailnet
```

Then open the `https://<machine>.<tailnet>.ts.net` address on any device in your tailnet. The server reads the address the visitor used, so link previews, the canonical URL and the sitemap point at the right host with no configuration. Without HTTPS the game still works; you just judge each other.

### Install it on your home screen

It installs like an app, with its own icon and a full-screen window:

- **Android (Chrome, Edge, Samsung Internet) and desktop Chrome or Edge:** the dashboard shows an "Install the app" button.
- **iPhone and iPad:** in Safari, tap Share, then Add to Home Screen. The dashboard explains this on Apple devices.

Installing needs HTTPS, which `tailscale serve` provides. A long press on the icon (on Android) offers shortcuts straight to the one-phone game or the rooms.

What the service worker (`web/sw/sw.ts`) does:

- **Opens fast:** every built file (scripts, styles, fonts, icons, about 550 kB) is saved on the device, so the app starts without waiting for the network.
- **Works offline:** the one-phone game plays without a connection, with you two judging. Rooms need the server, so offline the dashboard says so and offers Try again. It also says when the server can't be reached, for example with Tailscale off, rather than asking you to sign in.
- **Never caches live data:** sign-in, room updates, recordings and the judge always go straight to the server.
- **Pages come from the server first:** they fall back to the saved copy after 5 seconds without an answer.
- **Updates when you choose:** when a new version has downloaded, a bar at the top says so, with an Update now button. Nothing reloads in the middle of a song. Installed apps check for a new version each time they come back to the screen.
- **Each release gets its own cache:** `scripts/build-sw.mjs` names it after a hash of the build, and updating clears the old one.

## Development

```sh
DEV_USER="you@example.com|You" make dev-server    # Go API on :8080, signed in as you
make dev-web       # Vite with hot reload on :5173 (proxies /api to :8080)
```

In development these are two processes: Vite serves the front end with instant reloads, and Go answers the API. In production it's one binary with the front end built in (see [Quick start](#quick-start)). A fresh clone compiles before the front end is built, thanks to a placeholder (`web/dist/.keep`), and the server then shows its "The game isn't built yet" page.

| Command | Checks |
|---|---|
| `make test` | Go vet and tests, then (in `web/`) TypeScript, strict ESLint and the React Compiler check |
| `make lint` | ESLint only |
| `make lint-go` | golangci-lint with `.golangci.yml`: dead code, duplication, unchecked errors and common Go mistakes (needs golangci-lint v2 built with Go 1.27+) |
| `make a11y` | Plays through every one-device game state in Chrome and runs axe-core (WCAG 2.2 AA) in light and dark mode |
| `make e2e` | Four simulated players (host, two players and a late arrival) play a room in Chrome against a stand-in judge: live dashboard, joining, host-only rules, lock at start, turns, verdicts for everyone, a dropped player's miss, and accessibility on every screen. It also checks the error pages: not found (with a 404 status), a room that's gone, Tailscale sign-in on the dashboard and in a room, and an unknown API address. Then the installable-app test: Chrome's install checks, the install button, the iPhone steps, the one-phone game offline, the offline dashboard, and an update arriving |
| `npm run check` (in `web/`) | Type check + lint + compiler check |
| `node scripts/make-images.mjs` (in `web/`) | Redraws the social card and icons in `web/public/` |

`make a11y`, `make e2e` and `make-images` need Chrome: set `CHROME_PATH` if Playwright's own Chromium isn't installed.

## How it's built

### Server: Go, standard library only

One binary serves the app, the judge API and the multiplayer rooms. The built React app is compiled in with `go:embed` (`web/dist.go`), and so are the word decks and the server's own error pages. Rooms (`internal/rooms`) are an in-memory hub guarded by one mutex: the server deals the cards, runs each turn's timer, sends the singer's clip to the judge and generates the spoken verdict once for the whole room. Clients follow the dashboard and their room over **Server-Sent Events** (works through Tailscale Serve, reconnects by itself) and act with small JSON requests. Clips go to the OpenAI Responses API as inline `input_audio` with a strict JSON-schema verdict; text-to-speech is proxied so the API key never reaches the browser. Also: gzip for text responses, standard security headers, `robots.txt` and `sitemap.xml`, and the visitor's address filled into the page on each request.

### Front end: React 19 + TypeScript + Vite

React 19 features in use:

- **Static prerendering** (`react-dom/static`): the build renders the start screen to HTML (`scripts/prerender.mjs`), and the browser **hydrates** it with `hydrateRoot`. Search engines, link previews and slow phones see the real page before any JavaScript runs.
- **Actions**: adding your own words is a `<form action>` with `useActionState` for the result, `useFormStatus` for the busy button and `useOptimistic` so new words appear instantly while the judge rates them.
- **Document metadata**: a `<title>` rendered in the tree follows the game ("Raissa's turn", "3 points for José!") and React puts it in `<head>`.
- **`useEffectEvent`** for the timer and keyboard shortcut, **`ref` as a prop** (no `forwardRef`), and the React 19 root error callbacks (`onUncaughtError`, `onRecoverableError`).
- **`useSyncExternalStore`** for saved settings and scores, so prerendered HTML hydrates without mismatches and other tabs stay in sync.
- **`lazy` and `Suspense`**: the room screens and the one-device game load only when opened, so the dashboard loads fast.
- **`onCaughtError`** reports errors that the error boundary turned into the error page, and **`useId`** gives each error panel its own heading ID.
- **React Compiler** memoizes every component at build time: no hand-written `useMemo`, `useCallback` or `memo`. `npm run compiler:check` fails if it skips any component, since it otherwise skips silently (it can't compile `try…finally` yet, for example).

Routing is a small router of about 40 lines (`web/src/router.ts`), built on the History API and `useSyncExternalStore`. With three pages, a library wasn't worth its weight. Links stay real `<a>` elements, so opening one in a new tab works.

### Code quality

- **ESLint 9, strict** (`web/eslint.config.js`): typescript-eslint `strictTypeChecked` + `stylisticTypeChecked` with full type information, `eslint-plugin-react-hooks` with every React Compiler rule as an error, `@eslint-react` strict type-checked, `jsx-a11y` strict, react-refresh, and a project rule that bans inline styles. Warnings fail the run. ESLint stays on 9 because `eslint-plugin-jsx-a11y` doesn't support 10 yet.
- **TypeScript, strict** plus `noUncheckedIndexedAccess`, `verbatimModuleSyntax`, `erasableSyntaxOnly`, `noImplicitOverride`, `noImplicitReturns`.
- Server responses are validated at runtime before use, not just cast.

### Logo and icons

- **Logo** (`web/src/assets/logo.svg`): a penguin singing into a microphone on a word card. It's the source for the favicon, app icons and social card (`node scripts/make-images.mjs` redraws them all).
- **Icons**: a custom SVG set made for this game (`web/src/components/Icon.tsx`), no icon library. 25 icons on one 24px grid with rounded 2.4px strokes and filled accents, drawn in `currentColor` so they take the colour of their text. They sit beside labels, never replace them, and are hidden from screen readers. Use one with `<Icon name="mic" />` or `<Button icon="mic">`.

### CSS: plain and modern, no framework, no inline styles

- `web/src/styles/`: cascade layers declared once (`reset < tokens < base < components < utilities`), design tokens as custom properties with `light-dark()` for the dark theme.
- One **CSS Module** per component, next to its `.tsx`, inside `@layer components`.
- Native nesting, logical properties, `:has()`, and a container query that sizes the word to the card.
- Fonts are self-hosted, so there are no third-party requests: Shrikhand, a retro karaoke-bar display face, for titles and the word on the card, and Atkinson Hyperlegible Next, made by the Braille Institute for low-vision readers, for everything else. Both cover Spanish and Portuguese accents.

### Error pages

Every error looks like part of the game: a pink card from the deck, dealt at a tilt, with a word on it. Then comes what happened, what to do next, and the error code in small print.

| Screen | Card | When |
|---|---|---|
| We couldn't find that page (404) | Lost | Any address the game doesn't have. The server also answers it with a real 404 status. |
| This room is gone (404) | Gone | A room link after the room has been cleaned up. |
| Sign in with Tailscale (401) | Backstage | Opened without Tailscale identity. A full page in a room, and a panel on the dashboard, which keeps the one-phone game open. |
| Can't reach the game server / You're offline | Offline | The server doesn't answer, for example with Tailscale off. |
| Something went wrong (500) | Off-key | A page crashes while rendering. An error boundary catches it, moves focus to the message, and offers Reload plus the error text for a bug report. |
| This page didn't load | Offline | Part of the app couldn't download. |

The server has its own versions (`internal/errorpage`), with the same fonts, colours and card, for when the app can't load at all:
- **500:** a handler panics. Requests are recovered rather than dropped, and a live stream that had already started just ends.
- **503:** the front end hasn't been built.
- **API errors:** unknown API addresses answer with JSON, like the rest of the API.

### Accessibility (WCAG 2.2 AA)

- **Lighthouse accessibility: 100**. axe-core passes on all 22 one-device game screens, and on every room screen and error page in the browser tests.
- Screen readers hear every moment through a live region: the word and its points, 30/10/5-second warnings, the verdict, overrules, whose turn it is. Spanish and Portuguese words carry `lang` so they're pronounced correctly.
- Fully keyboard playable (Space draws a card); focus moves to the next action as the turn changes.
- Every text colour meets contrast in both themes; reduced motion and Windows high-contrast mode are supported.

### SEO and sharing

**Lighthouse: SEO 100 and best practices 100. Performance is 100 signed in and 97 to 99 signed out, with layout shift near zero.**

- Prerendered HTML with a descriptive title, meta description and a "How to play" section.
- Open Graph and X/Twitter cards with a 1200×630 preview image, so links unfurl in iMessage, WhatsApp, Slack and Discord.
- JSON-LD structured data (`WebApplication`), canonical URL, `robots.txt`, `sitemap.xml`.
- Favicon, Apple touch icon, maskable app icons and a web app manifest.

On a private Tailscale network, search engines can't reach the site; these tags still make link previews, browser history, tabs and home-screen installs look right.

## Project layout

```
cmd/server/           Go HTTP server (+ tests)
internal/auth/        Tailscale identity (+ tests)
internal/rooms/       Multiplayer rooms: hub, turns, dealer, HTTP + live events (+ tests)
internal/judge/       GPT-6.3 Astra judge, word rating and TTS client (+ tests)
internal/errorpage/   The server's own error pages (500, 503, 404) and panic recovery (+ tests)
internal/httpx/       Shared HTTP helpers: JSON answers and errors, reading JSON bodies and recordings (+ tests)
internal/strutil/     Shortening text without splitting accented letters (+ tests)
Dockerfile            The image: Node and Go build steps, then the binary on distroless
compose.yaml          The game plus a Tailscale container (Serve, sign-in, HTTPS)
web/decks.go          Lets the Go server read the shared word decks
web/dist.go           Compiles the built front end into the server binary
web/src/data/         Word decks (shared by browser and server)
web/src/multi/        Dashboard and room screens
web/src/Root.tsx      Routes: / dashboard, /room/<id>, /local one-device game, anything else not found
web/src/router.ts     The small History API router
web/src/App.tsx       The one-device game
web/src/game.ts       One-device game rules: dealing, scoring, settings
web/src/words.ts      Deck types, language names, point weights
web/src/sound.ts      Sound effects, made with the Web Audio API
web/src/recorder.ts   Microphone recording
web/src/components/   React components, each with its CSS Module (Icon.tsx is the icon set)
web/src/assets/       Logo
web/src/styles/       Global CSS layers and design tokens
web/src/store.ts      Saved state (useSyncExternalStore)
web/src/pwa.ts        Install button, update banner and online state; registers the service worker
web/sw/sw.ts          The service worker (built into dist/sw.js by scripts/build-sw.mjs)
web/src/entry-server.tsx   Build-time prerender entry
web/scripts/          Prerender, service worker build, accessibility audit, multiplayer and installable-app tests, compiler check, image generator
web/public/           Icons, social card, manifest
prototype/            The original single-file version (no judge, opens in any browser)
.env.example          Every setting, documented; copy it to .env
LICENSE               MIT
```

## Cost

Audio counts as roughly 1,200 input tokens per minute. With the instructions and the judge's short answer, a turn comes to about 3 to 4 cents at current GPT-6.3 Astra pricing, plus a fraction of a cent for the spoken verdict: under a dollar for a typical game. Rating your own words is a small text request.

## Roadmap

Planned but not built yet:

- **Logging:** request and error logs worth reading, for spotting problems on the server.
- **SQLite:** a leaderboard of past games and players, and the word decks moved into a database you can edit.
- **Cheaper judging:** local Whisper (whisper.cpp) to turn the singing into text, judged with a ChatGPT subscription instead of per-call API pricing, and Piper for the judge's voice. The current API judge stays as a backup setting.
- **The official OpenAI Go SDK** (`github.com/openai/openai-go`) instead of raw HTTP calls.

Known limits today:

- Rooms are lost when the server restarts.
- On iPhone, installing is manual (Share, then Add to Home Screen), because Safari has no install button for websites.
- Tailscale devices with tags get no identity, so play from personal devices.

## License

[MIT](LICENSE) © 2026 José Ibáñez
