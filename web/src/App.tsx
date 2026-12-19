import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import * as api from "./api";
import type { Verdict } from "./api";
import {
  customValue,
  customWords,
  drawWord,
  EMPTY_GAME,
  loadGame,
  loadSettings,
  playerName,
  roundPoints,
  saveGame,
  saveSettings,
  type Saved,
  type Settings,
} from "./game";
import { Recorder } from "./recorder";
import * as sfx from "./sound";
import { LANG_NAME, type Lang, type Points, type WordLang } from "./words";

type Phase = "idle" | "run" | "pause" | "judging" | "verdict" | "manual" | "won";

interface Turn {
  word: string;
  lang: WordLang;
  pts: Points;
  endsAt: number;
  left: number;
  skipped: boolean;
  recording: boolean;
  timeUp: boolean;
  note: string;
}

const NO_TURN: Turn = { word: "", lang: "en", pts: 1, endsAt: 0, left: 0, skipped: false, recording: false, timeUp: false, note: "" };

function record(g: Saved, t: Turn, ok: boolean, by: "judge" | "players", v?: Verdict): Saved {
  const scores = [...g.scores] as [number, number];
  if (ok) scores[g.turn] += t.pts;
  const round = { p: g.turn, w: t.word, l: t.lang, ok, pts: t.pts, by, song: v?.song || undefined, artist: v?.artist || undefined };
  return { ...g, scores, hist: [round, ...g.hist].slice(0, 200) };
}

const clock = (ms: number) => {
  const s = Math.max(0, Math.ceil(ms / 1000));
  return s >= 60 ? `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}` : String(s);
};

export default function App() {
  const [settings, setSettings] = useState<Settings>(loadSettings);
  const [game, setGame] = useState<Saved>(loadGame);
  const [phase, setPhase] = useState<Phase>("idle");
  const [turn, setTurn] = useState<Turn>(NO_TURN);
  const [ms, setMs] = useState(0);
  const [verdict, setVerdict] = useState<Verdict | null>(null);
  const [overruled, setOverruled] = useState(false);
  const [winner, setWinner] = useState(-1);
  const [server, setServer] = useState<api.Health>({ judge: false, tts: false, model: "" });

  const recorder = useRef(new Recorder());
  const abort = useRef<AbortController | null>(null);
  const busy = useRef(false);
  const lastTick = useRef(-1);
  const phaseRef = useRef(phase);
  phaseRef.current = phase;
  const wordRef = useRef<HTMLDivElement>(null);

  useEffect(() => saveSettings(settings), [settings]);
  useEffect(() => sfx.setSound(settings.sound), [settings.sound]);
  useEffect(() => saveGame(game), [game]);
  useEffect(() => {
    void api.health().then(setServer);
    const rec = recorder.current;
    return () => rec.release();
  }, []);

  const names = [playerName(settings, 0), playerName(settings, 1)];
  const singer = names[game.turn];
  const secure = typeof window !== "undefined" && window.isSecureContext;
  const aiOn = settings.aiJudge && server.judge && Recorder.supported() && secure;
  const set = <K extends keyof Settings>(k: K, v: Settings[K]) => setSettings((s) => ({ ...s, [k]: v }));

  /* ---------- the players' own words ---------- */

  const customList = customWords(settings.custom);
  const [rating, setRating] = useState(false);

  function cyclePoints(w: string) {
    const k = w.toLowerCase();
    const next = ((customValue(settings, w) % 3) + 1) as Points;
    setSettings((s) => ({ ...s, customPoints: { ...s.customPoints, [k]: next } }));
  }

  // Once typing settles, have the judge rate any new words.
  const unrated = customList.filter((w) => !(w.toLowerCase() in settings.customPoints));
  const unratedKey = unrated.join("\n");
  useEffect(() => {
    if (!server.judge || !unratedKey) return;
    let stale = false;
    const timer = setTimeout(async () => {
      setRating(true);
      try {
        const ratings = await api.rate(unratedKey.split("\n"));
        if (stale) return;
        setSettings((s) => {
          const cp = { ...s.customPoints };
          ratings.forEach((r) => {
            if (!(r.word.toLowerCase() in cp)) cp[r.word.toLowerCase()] = r.points;
          });
          return { ...s, customPoints: cp };
        });
      } catch {
        /* unrated words count as 2 points; players can tap to set them */
      } finally {
        if (!stale) setRating(false);
      }
    }, 1200);
    return () => {
      stale = true;
      clearTimeout(timer);
      setRating(false);
    };
  }, [unratedKey, server.judge]);

  /* ---------- turn flow ---------- */

  const settle = useCallback(
    (g: Saved) => {
      api.stopSpeaking();
      const t = g.turn;
      if (settings.target > 0 && g.scores[t] >= settings.target) {
        setGame(g);
        setWinner(t);
        setPhase("won");
      } else {
        setGame({ ...g, turn: t ? 0 : 1 });
        setPhase("idle");
      }
    },
    [settings.target],
  );

  async function draw() {
    if (phaseRef.current !== "idle" || busy.current) return;
    busy.current = true;
    sfx.unlockAudio();
    api.stopSpeaking();
    const d = drawWord(settings, game.used);
    setGame((g) => ({ ...g, used: d.used }));
    let recording = false;
    let note = "";
    if (aiOn) {
      try {
        await recorder.current.start();
        recording = true;
      } catch {
        note = "The mic is blocked, so you two are the judges this round.";
      }
    }
    sfx.flip();
    lastTick.current = -1;
    const total = settings.secs * 1000;
    setTurn({ word: d.word, lang: d.lang, pts: d.pts, endsAt: Date.now() + total, left: total, skipped: false, recording, timeUp: false, note });
    setMs(total);
    setVerdict(null);
    setOverruled(false);
    setPhase("run");
    busy.current = false;
  }

  async function finish(reason: "time" | "done") {
    if (phaseRef.current !== "run" && phaseRef.current !== "pause") return;
    const t = { ...turn, timeUp: reason === "time" };
    if (reason === "time") sfx.buzz();
    if (!t.recording) {
      setTurn(t);
      setPhase("manual");
      return;
    }
    phaseRef.current = "judging";
    setPhase("judging");
    setTurn(t);
    const blob = await recorder.current.stop();
    if (!blob) {
      setTurn({ ...t, note: "Nothing was recorded, so you two decide this one." });
      setPhase("manual");
      return;
    }
    const ctl = new AbortController();
    abort.current = ctl;
    try {
      const v = await api.judge({ audio: blob, word: t.word, wordLang: t.lang, judgeLang: settings.judgeLang, singer, points: t.pts, signal: ctl.signal });
      if (ctl.signal.aborted) return;
      setGame((g) => record(g, t, v.pass, "judge", v));
      setVerdict(v);
      setPhase("verdict");
      if (v.pass) sfx.ding();
      if (settings.voice) void api.speak(v.say, settings.judgeLang, server.tts);
    } catch (e) {
      if (ctl.signal.aborted) return;
      setTurn({ ...t, note: `The judge couldn't rule: ${(e as Error).message}. You two decide this one.` });
      setPhase("manual");
    } finally {
      if (abort.current === ctl) abort.current = null;
    }
  }
  const finishRef = useRef(finish);
  finishRef.current = finish;

  // Countdown, with ticks in the last five seconds.
  useEffect(() => {
    if (phase !== "run") return;
    let raf = 0;
    const step = () => {
      const left = turn.endsAt - Date.now();
      if (left <= 0) {
        setMs(0);
        void finishRef.current("time");
        return;
      }
      setMs(left);
      const s = Math.ceil(left / 1000);
      if (s <= 5 && s !== lastTick.current) {
        lastTick.current = s;
        sfx.tick();
      }
      raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [phase, turn.endsAt]);

  function manualVerdict(ok: boolean) {
    recorder.current.discard();
    if (ok) sfx.ding();
    settle(record(game, turn, ok, "players"));
  }

  async function skip() {
    if ((phase !== "run" && phase !== "pause") || turn.skipped || busy.current) return;
    busy.current = true;
    const d = drawWord(settings, game.used, turn.word);
    setGame((g) => ({ ...g, used: d.used }));
    sfx.flip();
    let recording = turn.recording;
    if (recording) {
      // Start a fresh clip so the judge only hears singing for the new word.
      try {
        await recorder.current.start();
        if (phaseRef.current === "pause") recorder.current.pause();
      } catch {
        recording = false;
      }
    }
    setTurn((t) => ({ ...t, word: d.word, lang: d.lang, pts: d.pts, skipped: true, recording }));
    busy.current = false;
  }

  function pause() {
    if (phase === "run") {
      recorder.current.pause();
      setTurn((t) => ({ ...t, left: Math.max(0, t.endsAt - Date.now()) }));
      setPhase("pause");
    } else if (phase === "pause") {
      sfx.unlockAudio();
      recorder.current.resume();
      setTurn((t) => ({ ...t, endsAt: Date.now() + t.left }));
      setPhase("run");
    }
  }

  function cancelJudging() {
    abort.current?.abort();
    abort.current = null;
    setTurn((t) => ({ ...t, note: "Judging cancelled. You two decide this one." }));
    setPhase("manual");
  }

  function overrule() {
    setGame((g) => {
      const [h, ...rest] = g.hist;
      if (!h) return g;
      const scores = [...g.scores] as [number, number];
      scores[h.p] = Math.max(0, scores[h.p] + (h.ok ? -1 : 1) * roundPoints(h));
      return { ...g, scores, hist: [{ ...h, ok: !h.ok, by: overruled ? "judge" : "players" }, ...rest] };
    });
    setOverruled((o) => !o);
  }

  function undo() {
    const [h, ...rest] = game.hist;
    if (!h) return;
    const scores = [...game.scores] as [number, number];
    if (h.ok) scores[h.p] = Math.max(0, scores[h.p] - roundPoints(h));
    setGame({ ...game, scores, hist: rest, turn: h.p });
    setWinner(-1);
    setPhase("idle");
  }

  function newGame() {
    abort.current?.abort();
    recorder.current.discard();
    api.stopSpeaking();
    setGame(EMPTY_GAME);
    setTurn(NO_TURN);
    setVerdict(null);
    setWinner(-1);
    setPhase("idle");
  }

  // Space draws a card.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement).closest("input,textarea,select,button")) return;
      if (e.key === " " && phaseRef.current === "idle") {
        e.preventDefault();
        void draw();
      }
    };
    addEventListener("keydown", onKey);
    return () => removeEventListener("keydown", onKey);
  });

  // Shrink long words so they fit the card.
  const fit = useCallback(() => {
    const w = wordRef.current;
    const box = w?.parentElement;
    if (!w || !box) return;
    let size = Math.min(96, box.clientWidth / 5.2);
    w.style.fontSize = `${size}px`;
    while (w.scrollWidth > box.clientWidth - 44 && size > 22) {
      size -= 3;
      w.style.fontSize = `${size}px`;
    }
  }, []);
  useLayoutEffect(fit, [turn.word, phase, fit]);
  useEffect(() => {
    addEventListener("resize", fit);
    return () => removeEventListener("resize", fit);
  }, [fit]);

  /* ---------- view ---------- */

  const faceUp = phase !== "idle" && (phase !== "won" || !!turn.word);
  const live = phase === "run" || phase === "pause";
  const left = phase === "run" ? ms : phase === "pause" ? turn.left : 0;
  const hurry = phase === "run" && ms > 0 && ms <= 10000;
  const passed = verdict ? verdict.pass !== overruled : false;

  useEffect(() => {
    document.body.classList.toggle("hurry", hurry);
  }, [hurry]);

  const ptsLabel = (n: number) => (n === 1 ? "1 point" : `${n} points`);
  const status = {
    idle: `${singer}, you're up. Draw a card.`,
    run: turn.recording
      ? `${singer}, sing for ${ptsLabel(turn.pts)}! The judge is listening.`
      : `${singer}, sing a song with this word for ${ptsLabel(turn.pts)}.`,
    pause: "Paused",
    judging: "The judge is listening back…",
    verdict: passed ? `${ptsLabel(turn.pts)} for ${singer}!` : "No points this time.",
    manual: `Did ${singer} sing a line with the word?`,
    won: "",
  }[phase];

  const stamp =
    phase === "verdict" ? (passed ? `+${turn.pts}` : "No points") : phase === "judging" ? "Judging…" : phase === "manual" && turn.timeUp ? "Time's up!" : "";

  return (
    <>
      <header className="wrap top">
        <h1>Sing the word</h1>
        <p>Draw a card. Sing a song with that word in it before the buzzer.</p>
      </header>

      <section className="wrap board" aria-label="Scoreboard">
        {names.map((n, i) => {
          const on = i === game.turn && phase !== "won";
          return (
            <div key={i} className={`pl${on ? " on" : ""}`}>
              <span className="nm">{n}</span>
              <span className="tg">{on ? "Singing now" : aiOn ? "Listening" : "Judging"}</span>
              <span className="score">{game.scores[i]}</span>
            </div>
          );
        })}
      </section>

      <main className="wrap stage">
        <p className="turn" aria-live="polite">{status}</p>

        <div className="cw">
          <div className={`card${faceUp ? " up" : ""}`}>
            <div className="face back" role="button" tabIndex={phase === "idle" ? 0 : -1} aria-label="Draw a card"
              onClick={() => void draw()}
              onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); void draw(); } }}>
              <span>Tap to draw</span>
            </div>
            <div className={`face front${stamp ? " done" : ""}${phase === "verdict" ? (passed ? " pass" : " fail") : ""}`}>
              <div className="fh">
                <div className={`pts p${turn.pts}`} aria-label={ptsLabel(turn.pts)}>
                  <b>{turn.pts}</b>
                  <span>{turn.pts === 1 ? "point" : "points"}</span>
                </div>
                <span className="secs">{live || turn.timeUp ? clock(left) : ""}</span>
              </div>
              <div className="word" ref={wordRef}>{turn.word}</div>
              <div className="tags">
                <span className="lang">{LANG_NAME[turn.lang]}</span>
                {turn.recording && live && <span className={`rec${phase === "pause" ? " held" : ""}`}>Recording</span>}
              </div>
              {stamp && <div className="stamp">{stamp}</div>}
              <div className="bar"><i style={{ transform: `scaleX(${live ? Math.max(0, left / (settings.secs * 1000)) : 0})` }} /></div>
            </div>
          </div>
        </div>

        {phase === "won" && (
          <div className="win">
            <h2>{names[winner]} wins!</h2>
            <p>{names.map((n, i) => `${n} ${game.scores[i]}`).join("  ·  ")}</p>
            <button onClick={newGame}>Play again</button>
          </div>
        )}

        {phase === "verdict" && verdict && (
          <div className={`verdict ${passed ? "pass" : "fail"}`}>
            <p className="say">“{verdict.say}”</p>
            {overruled && <p className="over">Overruled by the players: {passed ? `${ptsLabel(turn.pts)} given` : `${ptsLabel(turn.pts)} taken back`}.</p>}
            <dl>
              {verdict.song && (<><dt>Song</dt><dd>{verdict.song}{verdict.artist ? ` · ${verdict.artist}` : ""}</dd></>)}
              <dt>Heard</dt><dd>{verdict.heard || "Nothing the judge could make out"}</dd>
            </dl>
            <ul className="checks">
              <li className={verdict.sang ? "y" : "n"}>{verdict.sang ? "Sang it" : "Didn't really sing"}</li>
              <li className={verdict.word_found ? "y" : "n"}>{verdict.word_found ? "Word in the lyrics" : "Word not heard"}</li>
              <li className={verdict.real_song ? "y" : "n"}>{verdict.real_song ? "Real song" : "Not a song the judge knows"}</li>
            </ul>
          </div>
        )}

        {turn.note && (phase === "run" || phase === "manual" || phase === "pause") && <p className="note-bar">{turn.note}</p>}

        {phase !== "won" && (
          <div className="acts">
            {phase === "idle" && <button className="primary big" onClick={() => void draw()}>Draw a card</button>}

            {live && turn.recording && (
              <button className="primary" onClick={() => void finish("done")}>Done, judge me</button>
            )}
            {live && !turn.recording && (
              <>
                <button className="primary" onClick={() => manualVerdict(true)}>Sang it! +{turn.pts}</button>
                <button onClick={() => manualVerdict(false)}>Missed</button>
              </>
            )}
            {live && (
              <>
                <button className="ghost" disabled={turn.skipped} onClick={() => void skip()}>{turn.skipped ? "New word used" : "New word"}</button>
                <button className="ghost" onClick={pause}>{phase === "pause" ? "Resume" : "Pause"}</button>
              </>
            )}

            {phase === "judging" && (
              <>
                <div className="listening" aria-hidden="true"><i /><i /><i /><i /><i /></div>
                <button className="ghost" onClick={cancelJudging}>Skip the judge, we'll decide</button>
              </>
            )}

            {phase === "verdict" && (
              <>
                <button className="primary" onClick={() => settle(game)}>Next turn</button>
                <button onClick={overrule}>{overruled ? "Undo overrule" : passed ? "Overrule: no points" : `Overrule: give ${ptsLabel(turn.pts)}`}</button>
                {settings.voice && verdict && (
                  <button className="ghost" onClick={() => void api.speak(verdict.say, settings.judgeLang, server.tts)}>Hear the judge again</button>
                )}
              </>
            )}

            {phase === "manual" && (
              <>
                <button className="primary" onClick={() => manualVerdict(true)}>Sang it +{turn.pts}</button>
                <button onClick={() => manualVerdict(false)}>Missed</button>
              </>
            )}
          </div>
        )}
        <p className="hint">
          {phase === "idle" ? "Space draws a card" : live ? "One free new word per turn · sing at least one line with the word in it" : ""}
        </p>
      </main>

      <section className="lower">
        <div className="wrap cols">
          <div>
            <h2>Rounds</h2>
            {game.hist.length ? (
              <ul className="hist">
                {game.hist.map((h, i) => (
                  <li key={game.hist.length - i}>
                    <span>
                      <b>{h.w}</b>
                      <small>
                        {names[h.p]} · {LANG_NAME[h.l]}
                        {h.song ? ` · ${h.song}${h.artist ? ` (${h.artist})` : ""}` : ""}
                        {h.by === "players" && aiOn ? " · players' call" : ""}
                      </small>
                    </span>
                    <span className={h.ok ? "ok" : "no"}>{h.ok ? `+${roundPoints(h)}` : "Missed"}</span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="empty">No rounds yet. Draw the first card.</p>
            )}
            <div className="row">
              <button className="ghost" disabled={!game.hist.length || (phase !== "idle" && phase !== "won")} onClick={undo}>Undo last round</button>
              <button className="ghost" onClick={newGame}>New game</button>
            </div>
          </div>

          <div>
            <h2>Game setup</h2>
            <form onSubmit={(e) => e.preventDefault()}>
              <fieldset>
                <legend>Players</legend>
                <div className="pair">
                  {[0, 1].map((i) => (
                    <input key={i} type="text" maxLength={20} autoComplete="off" aria-label={`Player ${i + 1} name`}
                      value={settings.names[i]}
                      onChange={(e) => {
                        const n = [...settings.names] as [string, string];
                        n[i] = e.target.value;
                        set("names", n);
                      }} />
                  ))}
                </div>
              </fieldset>

              <fieldset>
                <legend>AI judge</legend>
                <div className="chips">
                  <label>
                    <input type="checkbox" checked={settings.aiJudge} disabled={!server.judge}
                      onChange={(e) => set("aiJudge", e.target.checked)} /> Judge listens and rules
                  </label>
                  <label>
                    <input type="checkbox" checked={settings.voice} disabled={!aiOn}
                      onChange={(e) => set("voice", e.target.checked)} /> Judge speaks
                  </label>
                </div>
                <div className="pair">
                  <label className="field">Judge speaks in
                    <select value={settings.judgeLang} disabled={!aiOn} onChange={(e) => set("judgeLang", e.target.value as Lang)}>
                      <option value="en">English</option>
                      <option value="es">Español</option>
                      <option value="pt">Português</option>
                    </select>
                  </label>
                </div>
                {!server.judge && <p className="note">The judge is off: start the server with an OpenAI API key to turn it on.</p>}
                {server.judge && !secure && <p className="note">The mic only works over HTTPS or on localhost, so the judge can't hear you from this address.</p>}
                {server.judge && secure && !Recorder.supported() && <p className="note">This browser can't record audio, so you two judge.</p>}
              </fieldset>

              <fieldset>
                <legend>Word decks</legend>
                <div className="chips">
                  {(["en", "es", "pt"] as Lang[]).map((l) => (
                    <label key={l}>
                      <input type="checkbox" checked={settings.langs.includes(l)}
                        onChange={(e) => set("langs", e.target.checked ? [...settings.langs, l] : settings.langs.filter((x) => x !== l))} />
                      {" "}{LANG_NAME[l]}
                    </label>
                  ))}
                </div>
              </fieldset>

              <div className="pair">
                <label className="field">Time per card
                  <select value={settings.secs} onChange={(e) => set("secs", +e.target.value)}>
                    {[30, 45, 60, 90, 120].map((s) => (
                      <option key={s} value={s}>{s === 60 ? "1 minute" : s === 120 ? "2 minutes" : `${s} seconds`}</option>
                    ))}
                  </select>
                </label>
                <label className="field">Play to
                  <select value={settings.target} onChange={(e) => set("target", +e.target.value)}>
                    {[10, 15, 20, 30, 0].map((t) => (
                      <option key={t} value={t}>{t ? `${t} points` : "No limit"}</option>
                    ))}
                  </select>
                </label>
              </div>

              <fieldset>
                <legend><label htmlFor="custom">Your own words</label></legend>
                <textarea id="custom" placeholder="One per line or separated by commas" value={settings.custom}
                  onChange={(e) => set("custom", e.target.value)} />
                {customList.length > 0 && (
                  <ul className="mine" aria-label="Your words and their points">
                    {customList.map((w) => {
                      const known = settings.customPoints[w.toLowerCase()];
                      return (
                        <li key={w}>
                          <button type="button" className={`p${customValue(settings, w)}`} onClick={() => cyclePoints(w)}
                            title="Tap to change the points">
                            <span>{w}</span>
                            <b>{known ?? (rating ? "…" : 2)}</b>
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                )}
                <p className="note">
                  Shuffled in with the decks you picked. {server.judge ? "The judge sets each word's points; tap a word to change them." : "Tap a word to set its points (1 easy, 2 medium, 3 hard)."}
                  {" "}Untick every deck to play with only your words.
                </p>
              </fieldset>

              <div className="chips">
                <label><input type="checkbox" checked={settings.sound} onChange={(e) => set("sound", e.target.checked)} /> Sounds (ticks and buzzer)</label>
              </div>
            </form>
          </div>
        </div>
      </section>
    </>
  );
}
