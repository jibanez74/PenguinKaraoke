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

## Run it

Requires Go 1.24+ and Node 20+.

```sh
cp .env.example .env      # add your OPENAI_API_KEY
make run                  # builds everything, serves on http://localhost:8080
```

Development with hot reload: `make dev-server` in one terminal, `make dev-web` in another, then open http://localhost:5173.

Tests: `make test`.

## Playing on a phone or TV

Browsers only allow the microphone on `localhost` or over HTTPS. To play from a phone on your network, put the server behind HTTPS, for example `tailscale serve 8080` or a Caddy reverse proxy. Without HTTPS the game still works; you just judge each other.

## Cost

Audio counts as roughly 1,200 input tokens per minute, so a one-minute turn costs about a cent at current GPT-6.3 Astra pricing, plus a short TTS line.

## Layout

```
cmd/server/       Go HTTP server
internal/judge/   GPT-6.3 Astra judge + TTS client (with tests)
web/              React app
prototype/        The original single-file version (no judge, opens in any browser)
```
