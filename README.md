# Sing the word

A two-player party game in the spirit of Grab the Mic: draw a card with a word, then sing a song that has that word in it before the timer runs out. An AI judge listens to you sing, rules on it out loud, and keeps score.

## How a turn works

1. The singer draws a card. The timer starts and the browser starts recording.
2. The singer sings, then taps **Done, judge me** (or the buzzer goes off).
3. The clip goes to **GPT-6.3 Astra**, which listens to the audio directly (no separate transcription step) and checks three things: did they actually sing, is the word in the lyrics, and is it a real song.
4. The judge announces the verdict out loud, names the song if it knows it, and awards the card's points.
5. If you disagree, **Overrule** flips the call. If the judge is off or unreachable, you judge each other with **Sang it / Missed**.

## Card values

Like the physical game, every card is worth 1, 2 or 3 points depending on how hard the word is to find in a song:

- **1 point**: words in countless songs (love, night, corazón, saudade).
- **2 points**: a few songs come to mind with some thought (coffee, Tuesday, tequila, cachaça).
- **3 points**: few songs use them (calculator, paraguas, geladeira).

Built-in decks are sorted by hand. Draws are weighted so about half the cards are 1-pointers, a third 2-pointers and 15% 3-pointers, with no repeats until the deck runs out. Your own words are rated by the judge as soon as you type them; tap a word to change its value. Default target: 15 points.

## Sound effects

All synthesised in the browser with the Web Audio API, so there are no audio files to license:
card shuffle while a word is picked, a reveal sting that gets bigger for 2- and 3-point cards, ticks in the last 10 seconds, a game-show buzzer, a drum roll while the judge decides, fanfare and applause for points (longer for bigger cards), a sad trombone for a miss, a gavel for overrules, and a victory fanfare. Volume slider and a Test button in Game setup. The judge's voice waits for the fanfare or trombone to finish.

Other features: English, Spanish and Portuguese word decks plus your own words, one free "new word" per turn, pause, play-to-N-points, round history with undo. Scores survive a page refresh.

## Stack

- **Go** server (standard library only): serves the app, sends clips to the OpenAI Responses API as inline `input_audio`, and proxies text-to-speech so the API key never reaches the browser.
- **React + TypeScript + Vite** front end, recording with `MediaRecorder`.
- **Judge:** `gpt-6.3-astra` with a strict JSON-schema verdict. **Voice:** OpenAI TTS, falling back to the browser's built-in voice.

## Accessibility

The game is built to WCAG 2.2 AA and checked the way Chrome checks it:

- **Lighthouse accessibility score: 100.** axe-core (the engine behind Lighthouse) passes on every game state (start, picking a card, singing, paused, judging, verdict, overruled, players judging, game won, setup) in light and dark mode, phone and desktop widths. Run it yourself with `make a11y`.
- **Screen readers** hear every moment through a polite live region: the word and its points when the card lands, 30/10/5-second warnings, time's up, the judge's verdict, overrules, whose turn it is and the winner. Spanish and Portuguese words carry `lang` attributes so they are pronounced correctly.
- **Keyboard**: everything works without a mouse; Space draws a card; focus moves to the next action (Done, Next turn, Play again) when the turn changes, and never jumps on page load.
- **Contrast**: every text colour pair meets 4.5:1 (3:1 for large text) in both themes.
- **Reduced motion** turns off the flip, shuffle and pulses; **forced colours** (Windows high contrast) gets borders and system focus colours.
- Native controls throughout: real buttons, labelled form fields, `<progress>` for the timer, lists, headings and landmarks.

## Code quality

- **React Compiler** (`babel-plugin-react-compiler` in `vite.config.ts`) memoizes every component at build time, so there is no hand-written `useMemo`, `useCallback` or `memo`. `npm run compiler:check` fails if the compiler skips any component (it otherwise skips silently).
- **ESLint 9, strict** (`web/eslint.config.js`): typescript-eslint `strictTypeChecked` + `stylisticTypeChecked` with full type information, `eslint-plugin-react-hooks` with all React Compiler rules as errors (refs, purity, immutability, set-state-in-effect, …), `@eslint-react` strict type-checked, `jsx-a11y` strict, react-refresh, plus a project rule that bans inline styles. Warnings fail the run.
- **TypeScript, strict** plus `noUncheckedIndexedAccess`, `verbatimModuleSyntax`, `erasableSyntaxOnly`, `noImplicitOverride`, `noImplicitReturns`.
- Responses from the server are checked at runtime before use, not just cast.

`npm run check` (in `web/`) runs the type check, lint and compiler check together; `make test` runs it with the Go tests.

ESLint stays on 9 for now: `eslint-plugin-jsx-a11y` doesn't support ESLint 10 yet.

## CSS

Plain modern CSS, no framework, no inline styles:

- `web/src/styles/`: global layers declared once (`reset < tokens < base < components < utilities`), design tokens as custom properties with `light-dark()` for the dark theme, and a `.visually-hidden` utility.
- One **CSS Module** per component next to its `.tsx` (`Button`, `Scoreboard`, `WordCard`, `TurnControls`, `VerdictPanel`, `WinBanner`, `RoundHistory`, `GameSetup`), all inside `@layer components`.
- Native nesting, logical properties, `:has()`, and a container query that sizes the word to the card.

## Run it

Requires Go 1.24+ and Node 20+.

```sh
cp .env.example .env      # add your OPENAI_API_KEY
make run                  # builds everything, serves on http://localhost:8080
```

Development with hot reload: `make dev-server` in one terminal, `make dev-web` in another, then open http://localhost:5173.

Tests: `make test`. Accessibility audit: `make a11y` (needs Chrome; set `CHROME_PATH` if Playwright's own Chromium isn't installed).

## Playing on a phone or TV

Browsers only allow the microphone on `localhost` or over HTTPS. To play from a phone on your network, put the server behind HTTPS, for example `tailscale serve 8080` or a Caddy reverse proxy. Without HTTPS the game still works; you just judge each other.

## Cost

Audio counts as roughly 1,200 input tokens per minute, so a one-minute turn costs about a cent at current GPT-6.3 Astra pricing, plus a short TTS line.

## Layout

```
cmd/server/       Go HTTP server
internal/judge/   GPT-6.3 Astra judge + TTS client (with tests)
web/src/components/  React components, each with its CSS Module
web/src/styles/      Global CSS layers and design tokens
web/scripts/         Accessibility audit
prototype/        The original single-file version (no judge, opens in any browser)
```
