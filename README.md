# Sing the word

A two-player party game: draw a card with a word, then you have one minute to sing a song that contains it.

## Status

`index.html` is the playable prototype (no build step, open it in a browser): word card, countdown with buzzer, scoreboard, round history with undo, English / Español / Português decks and custom words.

## Planned: AI voice judge

- Browser records the sung clip (MediaRecorder).
- Local Whisper (whisper.cpp) transcribes it.
- GPT-6.3 Astra (OpenAI API) rules on it: did the clip contain the word, and is it a real song?
- The judge announces the verdict out loud (text-to-speech).
