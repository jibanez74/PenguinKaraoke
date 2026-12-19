# Sing the word

A two-player party game in the spirit of Grab the Mic: draw a card with a word, then sing a real song that has that word in it before the buzzer. An AI judge listens, names the song, rules on it out loud and keeps score.

Built to run on your own machine and be played from phones on a private network (for example over Tailscale).

## Contents

- [How to play](#how-to-play)
- [Quick start](#quick-start)
- [Configuration](#configuration)
- [Playing on a phone or TV](#playing-on-a-phone-or-tv)
- [Development](#development)
- [How it's built](#how-its-built)
- [Project layout](#project-layout)
- [Cost](#cost)

## How to play

1. **Draw a card.** It shows a word and what it's worth: 1 point for words in countless songs (love, corazón, saudade), 2 for medium ones (coffee, tequila, cachaça), 3 for hard ones (calculator, paraguas, geladeira).
2. **Sing before the buzzer.** The browser records while you sing at least one line of a real song containing the word. Tap **Done, judge me** when you're finished.
3. **The judge decides.** The clip goes to **GPT-6.3 Astra**, which listens to the audio directly and checks three things: did you actually sing, is the word in the lyrics, and is it a real song. It names the song, awards the points and says the verdict out loud.
4. **Take turns.** First to the target score (15 by default) wins.

Disagree with the judge? **Overrule** flips the call. If the judge is off or unreachable, players judge each other with **Sang it / Missed**.

Also: one free new word per turn, pause, round history with undo, English/Spanish/Portuguese decks plus your own words (the judge rates their difficulty), game-show sound effects with a volume control, and scores that survive a refresh and sync across tabs.

**Card draws** are weighted so about half are 1-pointers, a third 2-pointers and 15% 3-pointers, with no repeats until the deck runs out. The 476 built-in words are sorted by hand.

## Quick start

Requires **Go 1.24+** and **Node 20+**.

```sh
cp .env.example .env      # add your OPENAI_API_KEY
make run                  # builds everything, serves on http://localhost:8080
```

Without an API key the game still runs; players judge each other.

## Configuration

Set in `.env` or the environment (real environment variables win).

| Variable | Default | What it does |
|---|---|---|
| `OPENAI_API_KEY` | (none) | Turns on the AI judge and its voice. |
| `JUDGE_MODEL` | `gpt-6.3-astra` | Model that listens to the clip. Must accept audio input. |
| `JUDGE_EFFORT` | `low` | Reasoning effort. `low` keeps verdicts quick. |
| `TTS` | `on` | `off` uses the browser's built-in voice instead. |
| `TTS_MODEL` / `TTS_VOICE` | `gpt-4o-mini-tts` / `coral` | The judge's speaking voice. |
| `ADDR` | `:8080` | Where the server listens. |
| `STATIC_DIR` | `web/dist` | The built front end. |
| `OPENAI_BASE_URL` | `https://api.openai.com/v1` | For a proxy or compatible API. |

## Playing on a phone or TV

Browsers only allow the microphone on `localhost` or over HTTPS. On a Tailscale network the easy way is:

```sh
tailscale serve 8080
```

Then open the `https://<machine>.<tailnet>.ts.net` address on any device in your tailnet. The server reads the address the visitor used, so link previews, the canonical URL and the sitemap point at the right host with no configuration. Without HTTPS the game still works; you just judge each other.

The app is installable: "Add to Home Screen" gives it its own icon and full-screen window.

## Development

```sh
make dev-server    # Go API on :8080
make dev-web       # Vite with hot reload on :5173 (proxies /api to :8080)
```

| Command | Checks |
|---|---|
| `make test` | Go vet and tests, then (in `web/`) TypeScript, strict ESLint and the React Compiler check |
| `make lint` | ESLint only |
| `make a11y` | Plays through every game state in Chrome and runs axe-core (WCAG 2.2 AA) in light and dark mode |
| `npm run check` (in `web/`) | Type check + lint + compiler check |
| `node scripts/make-images.mjs` (in `web/`) | Redraws the social card and icons in `web/public/` |

`make a11y` and `make-images` need Chrome: set `CHROME_PATH` if Playwright's own Chromium isn't installed.

## How it's built

### Server: Go, standard library only

Serves the app and the judge API. Clips go to the OpenAI Responses API as inline `input_audio` with a strict JSON-schema verdict; text-to-speech is proxied so the API key never reaches the browser. Also: gzip for text responses, standard security headers, `robots.txt` and `sitemap.xml`, and the visitor's address filled into the page on each request.

### Front end: React 19 + TypeScript + Vite

React 19 features in use:

- **Static prerendering** (`react-dom/static`): the build renders the start screen to HTML (`scripts/prerender.mjs`), and the browser **hydrates** it with `hydrateRoot`. Search engines, link previews and slow phones see the real page before any JavaScript runs.
- **Actions**: adding your own words is a `<form action>` with `useActionState` for the result, `useFormStatus` for the busy button and `useOptimistic` so new words appear instantly while the judge rates them.
- **Document metadata**: a `<title>` rendered in the tree follows the game ("Raissa's turn", "3 points for José!") and React puts it in `<head>`.
- **`useEffectEvent`** for the timer and keyboard shortcut, **`ref` as a prop** (no `forwardRef`), and the React 19 root error callbacks (`onUncaughtError`, `onRecoverableError`).
- **`useSyncExternalStore`** for saved settings and scores, so prerendered HTML hydrates without mismatches and other tabs stay in sync.
- **React Compiler** memoizes every component at build time: no hand-written `useMemo`, `useCallback` or `memo`. `npm run compiler:check` fails if it skips any component, since it otherwise skips silently (it can't compile `try…finally` yet, for example).

### Code quality

- **ESLint 9, strict** (`web/eslint.config.js`): typescript-eslint `strictTypeChecked` + `stylisticTypeChecked` with full type information, `eslint-plugin-react-hooks` with every React Compiler rule as an error, `@eslint-react` strict type-checked, `jsx-a11y` strict, react-refresh, and a project rule that bans inline styles. Warnings fail the run. ESLint stays on 9 because `eslint-plugin-jsx-a11y` doesn't support 10 yet.
- **TypeScript, strict** plus `noUncheckedIndexedAccess`, `verbatimModuleSyntax`, `erasableSyntaxOnly`, `noImplicitOverride`, `noImplicitReturns`.
- Server responses are validated at runtime before use, not just cast.

### Logo and icons

- **Logo** (`web/src/assets/logo.svg`): a penguin singing into a microphone on a word card. It's the source for the favicon, app icons and social card (`node scripts/make-images.mjs` redraws them all).
- **Icons**: a custom SVG set made for this game (`web/src/components/Icon.tsx`), no icon library. 24 icons on one 24px grid with rounded 2.4px strokes and filled accents, drawn in `currentColor` so they take the colour of their text. They sit beside labels, never replace them, and are hidden from screen readers. Use one with `<Icon name="mic" />` or `<Button icon="mic">`.

### CSS: plain and modern, no framework, no inline styles

- `web/src/styles/`: cascade layers declared once (`reset < tokens < base < components < utilities`), design tokens as custom properties with `light-dark()` for the dark theme.
- One **CSS Module** per component, next to its `.tsx`, inside `@layer components`.
- Native nesting, logical properties, `:has()`, and a container query that sizes the word to the card.
- Fonts (Bowlby One, DM Sans) are self-hosted: no third-party requests.

### Accessibility (WCAG 2.2 AA)

- **Lighthouse accessibility: 100**, and axe-core passes on all 22 audited screens.
- Screen readers hear every moment through a live region: the word and its points, 30/10/5-second warnings, the verdict, overrules, whose turn it is. Spanish and Portuguese words carry `lang` so they're pronounced correctly.
- Fully keyboard playable (Space draws a card); focus moves to the next action as the turn changes.
- Every text colour meets contrast in both themes; reduced motion and Windows high-contrast mode are supported.

### SEO and sharing

**Lighthouse: SEO 100, best practices 100, performance 98.**

- Prerendered HTML with a descriptive title, meta description and a "How to play" section.
- Open Graph and X/Twitter cards with a 1200×630 preview image, so links unfurl in iMessage, WhatsApp, Slack and Discord.
- JSON-LD structured data (`WebApplication`), canonical URL, `robots.txt`, `sitemap.xml`.
- Favicon, Apple touch icon, maskable app icons and a web app manifest.

On a private Tailscale network, search engines can't reach the site; these tags still make link previews, browser history, tabs and home-screen installs look right.

## Project layout

```
cmd/server/           Go HTTP server (+ tests)
internal/judge/       GPT-6.3 Astra judge, word rating and TTS client (+ tests)
web/src/App.tsx       Game flow and state
web/src/components/   React components, each with its CSS Module (Icon.tsx is the icon set)
web/src/assets/       Logo
web/src/styles/       Global CSS layers and design tokens
web/src/store.ts      Saved state (useSyncExternalStore)
web/src/entry-server.tsx   Build-time prerender entry
web/scripts/          Prerender, accessibility audit, compiler check, image generator
web/public/           Icons, social card, manifest
prototype/            The original single-file version (no judge, opens in any browser)
```

## Cost

Audio counts as roughly 1,200 input tokens per minute, so a one-minute turn costs about a cent at current GPT-6.3 Astra pricing, plus a short TTS line. Rating your own words is a small text request.
