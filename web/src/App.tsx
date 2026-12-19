import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import * as api from "./api";
import type { Verdict } from "./api";
import {
  customValue,
  customWords,
  drawWord,
  EMPTY_GAME,
  sampleWords,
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
import { LANG_TAG, type Points, type WordLang } from "./words";
import styles from "./App.module.css";
import { GameSetup } from "./components/GameSetup";
import { RoundHistory } from "./components/RoundHistory";
import { Scoreboard } from "./components/Scoreboard";
import { TurnControls, type Phase } from "./components/TurnControls";
import { VerdictPanel } from "./components/VerdictPanel";
import { WinBanner } from "./components/WinBanner";
import { WordCard } from "./components/WordCard";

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

const ptsLabel = (n: number) => (n === 1 ? "1 point" : `${n} points`);
const secsLabel = (s: number) => (s === 1 ? "1 second" : `${s} seconds`);

export default function App() {
  const [settings, setSettings] = useState<Settings>(loadSettings);
  const [game, setGame] = useState<Saved>(loadGame);
  const [phase, setPhase] = useState<Phase>("idle");
  const [turn, setTurn] = useState<Turn>(NO_TURN);
  const [ms, setMs] = useState(0);
  const [shuffleWord, setShuffleWord] = useState("");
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

  // Screen-reader announcements: one polite live region, re-set so repeats are read.
  const [announcement, setAnnouncement] = useState<ReactNode>("");
  const announce = useCallback((msg: ReactNode) => {
    setAnnouncement("");
    requestAnimationFrame(() => setAnnouncement(msg));
  }, []);
  const say = (word: string, lang: WordLang) => <span lang={LANG_TAG[lang]}>{word}</span>;

  useEffect(() => saveSettings(settings), [settings]);
  useEffect(() => sfx.configure(settings.sound, settings.volume), [settings.sound, settings.volume]);
  // Browsers allow audio only after a tap or key press.
  useEffect(() => {
    const unlock = () => sfx.unlockAudio();
    addEventListener("pointerdown", unlock);
    addEventListener("keydown", unlock);
    return () => {
      removeEventListener("pointerdown", unlock);
      removeEventListener("keydown", unlock);
    };
  }, []);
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
    sfx.click();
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

  const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
  const drawId = useRef(0); // bumps on new game so a shuffle in progress stops
  const stopRoll = useRef<(() => void) | null>(null);
  const speakTimer = useRef(0);

  function quiet() {
    stopRoll.current?.();
    stopRoll.current = null;
    clearTimeout(speakTimer.current);
    api.stopSpeaking();
  }
  useEffect(() => () => quiet(), []);

  const settle = useCallback(
    (g: Saved, chime = true) => {
      quiet();
      const t = g.turn;
      if (settings.target > 0 && g.scores[t] >= settings.target) {
        setGame(g);
        setWinner(t);
        setPhase("won");
        sfx.victory();
        announce(`${playerName(settings, t)} wins with ${ptsLabel(g.scores[t])}! Final score: ${playerName(settings, 0)} ${g.scores[0]}, ${playerName(settings, 1)} ${g.scores[1]}.`);
      } else {
        const next = t ? 0 : 1;
        setGame({ ...g, turn: next });
        setPhase("idle");
        if (chime) sfx.nextTurn();
        announce(`${playerName(settings, next)}, you're up. Draw a card.`);
      }
    },
    [settings, announce],
  );

  async function draw() {
    if (phaseRef.current !== "idle" || busy.current) return;
    busy.current = true;
    const id = ++drawId.current;
    sfx.unlockAudio();
    quiet();
    const d = drawWord(settings, game.used);
    setGame((g) => ({ ...g, used: d.used }));
    setVerdict(null);
    setOverruled(false);

    // Card selection: flick through a few words, slowing down, then land.
    const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
    const decoys = reduced ? [] : sampleWords(settings, 12).filter((w) => w !== d.word).slice(0, 10);
    setTurn({ ...NO_TURN, lang: d.lang, pts: d.pts });
    setShuffleWord(decoys[0] ?? d.word);
    setPhase("shuffle");
    announce("Picking a card…");
    let delay = 45;
    for (let i = 0; i < decoys.length; i++) {
      setShuffleWord(decoys[i]);
      sfx.shuffleTick(i);
      await sleep(delay);
      delay *= 1.2;
      if (id !== drawId.current) return;
    }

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
    if (id !== drawId.current) {
      recorder.current.discard();
      return;
    }
    sfx.reveal(d.pts);
    sfx.go();
    lastTick.current = -1;
    const total = settings.secs * 1000;
    setTurn({ word: d.word, lang: d.lang, pts: d.pts, endsAt: Date.now() + total, left: total, skipped: false, recording, timeUp: false, note });
    setMs(total);
    setPhase("run");
    announce(
      <>
        {singer}, your word is {say(d.word, d.lang)}, worth {ptsLabel(d.pts)}. You have {secsLabel(settings.secs)}.{" "}
        {recording ? "Recording. Sing, then choose Done." : note || "Sing, then the other player chooses Sang it or Missed."}
      </>,
    );
    busy.current = false;
  }

  async function finish(reason: "time" | "done") {
    if (phaseRef.current !== "run" && phaseRef.current !== "pause") return;
    const t = { ...turn, timeUp: reason === "time" };
    if (reason === "time") sfx.buzz();
    if (!t.recording) {
      setTurn(t);
      setPhase("manual");
      announce(`${reason === "time" ? "Time's up! " : ""}Did ${singer} sing a line with the word? Choose Sang it or Missed.`);
      return;
    }
    announce(`${reason === "time" ? "Time's up! " : ""}The judge is listening back…`);
    phaseRef.current = "judging";
    setPhase("judging");
    setTurn(t);
    // Let the buzzer finish before the drum roll starts.
    const rollAt = reason === "time" ? 900 : 150;
    const rollTimer = setTimeout(() => (stopRoll.current = sfx.drumroll()), rollAt);
    const endRoll = () => {
      clearTimeout(rollTimer);
      stopRoll.current?.();
      stopRoll.current = null;
    };
    const blob = await recorder.current.stop();
    if (!blob) {
      endRoll();
      setTurn({ ...t, note: "Nothing was recorded, so you two decide this one." });
      setPhase("manual");
      announce("Nothing was recorded, so you two decide this one. Choose Sang it or Missed.");
      return;
    }
    const ctl = new AbortController();
    abort.current = ctl;
    try {
      const v = await api.judge({ audio: blob, word: t.word, wordLang: t.lang, judgeLang: settings.judgeLang, singer, points: t.pts, signal: ctl.signal });
      if (ctl.signal.aborted) return;
      endRoll();
      setGame((g) => record(g, t, v.pass, "judge", v));
      setVerdict(v);
      setPhase("verdict");
      if (v.pass) sfx.pass(t.pts);
      else sfx.fail();
      announce(
        <>
          {v.pass ? `${ptsLabel(t.pts)} for ${singer}!` : "No points this time."} The judge says: <span lang={settings.judgeLang === "pt" ? "pt-BR" : settings.judgeLang}>{v.say}</span>
        </>,
      );
      // The judge speaks once the fanfare or sad trombone has had its moment.
      if (settings.voice) {
        const wait = settings.sound ? (v.pass ? 900 : 1700) : 0;
        speakTimer.current = window.setTimeout(() => void api.speak(v.say, settings.judgeLang, server.tts), wait);
      }
    } catch (e) {
      endRoll();
      if (ctl.signal.aborted) return;
      const note = `The judge couldn't rule: ${(e as Error).message}. You two decide this one.`;
      setTurn({ ...t, note });
      setPhase("manual");
      announce(`${note} Choose Sang it or Missed.`);
    } finally {
      if (abort.current === ctl) abort.current = null;
    }
  }
  const finishRef = useRef(finish);
  finishRef.current = finish;

  // Countdown: soft ticks from 10 seconds, sharper ones in the last 5.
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
      if (s !== lastTick.current) {
        lastTick.current = s;
        if (s <= 10) sfx.tick(s <= 5);
        if ((s === 30 && settings.secs > 30) || s === 10 || s === 5) announce(`${secsLabel(s)} left.`);
      }
      raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [phase, turn.endsAt, settings.secs, announce]);

  function manualVerdict(ok: boolean) {
    recorder.current.discard();
    const g = record(game, turn, ok, "players");
    const wins = ok && settings.target > 0 && g.scores[g.turn] >= settings.target;
    if (!wins) {
      if (ok) sfx.pass(turn.pts);
      else sfx.fail();
    }
    settle(g, false);
    if (!wins) {
      const next = g.turn ? 0 : 1;
      announce(`${ok ? `${ptsLabel(turn.pts)} for ${singer}.` : "Missed."} ${playerName(settings, next)}, you're up. Draw a card.`);
    }
  }

  async function skip() {
    if ((phase !== "run" && phase !== "pause") || turn.skipped || busy.current) return;
    busy.current = true;
    const d = drawWord(settings, game.used, turn.word);
    setGame((g) => ({ ...g, used: d.used }));
    sfx.skip(d.pts);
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
    announce(<>New word: {say(d.word, d.lang)}, worth {ptsLabel(d.pts)}. The timer keeps running.</>);
    busy.current = false;
  }

  function pause() {
    if (phase === "run") {
      recorder.current.pause();
      setTurn((t) => ({ ...t, left: Math.max(0, t.endsAt - Date.now()) }));
      setPhase("pause");
      sfx.pause();
      announce("Paused.");
    } else if (phase === "pause") {
      sfx.unlockAudio();
      recorder.current.resume();
      setTurn((t) => ({ ...t, endsAt: Date.now() + t.left }));
      setPhase("run");
      sfx.resume();
      announce(`Resumed. ${secsLabel(Math.ceil(turn.left / 1000))} left.`);
    }
  }

  function cancelJudging() {
    abort.current?.abort();
    abort.current = null;
    quiet();
    setTurn((t) => ({ ...t, note: "Judging cancelled. You two decide this one." }));
    setPhase("manual");
    announce("Judging cancelled. You two decide: choose Sang it or Missed.");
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
    quiet();
    sfx.gavel();
    const nowPassed = verdict ? verdict.pass === overruled : false;
    announce(overruled ? "Overrule undone. The judge's call stands." : `Overruled: ${nowPassed ? `${ptsLabel(turn.pts)} given to ${singer}` : `${ptsLabel(turn.pts)} taken back`}.`);
  }

  function undo() {
    const [h, ...rest] = game.hist;
    if (!h) return;
    const scores = [...game.scores] as [number, number];
    if (h.ok) scores[h.p] = Math.max(0, scores[h.p] - roundPoints(h));
    setGame({ ...game, scores, hist: rest, turn: h.p });
    setWinner(-1);
    setPhase("idle");
    sfx.undo();
    announce(`Last round undone. ${playerName(settings, h.p)}, you're up again.`);
  }

  function newGame() {
    drawId.current++;
    busy.current = false;
    abort.current?.abort();
    recorder.current.discard();
    quiet();
    setGame(EMPTY_GAME);
    setTurn(NO_TURN);
    setVerdict(null);
    setWinner(-1);
    setPhase("idle");
    sfx.nextTurn();
    announce(`New game. ${playerName(settings, 0)}, you're up.`);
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

  /* ---------- view ---------- */

  const faceUp = phase !== "idle" && (phase !== "won" || !!turn.word);
  const live = phase === "run" || phase === "pause";
  const left = phase === "run" ? ms : phase === "pause" ? turn.left : 0;
  const hurry = phase === "run" && ms > 0 && ms <= 10000;
  const passed = verdict ? verdict.pass !== overruled : false;
  const micProblem = !secure
    ? "The mic only works over HTTPS or on localhost, so the judge can't hear you from this address."
    : !Recorder.supported()
      ? "This browser can't record audio, so you two judge."
      : "";

  const status = {
    idle: `${singer}, you're up. Draw a card.`,
    shuffle: "Picking a card…",
    run: turn.recording ? `${singer}, sing for ${ptsLabel(turn.pts)}! The judge is listening.` : `${singer}, sing a song with this word for ${ptsLabel(turn.pts)}.`,
    pause: "Paused",
    judging: "The judge is listening back…",
    verdict: passed ? `${ptsLabel(turn.pts)} for ${singer}!` : "No points this time.",
    manual: `Did ${singer} sing a line with the word?`,
    won: "Game over",
  }[phase];

  const stamp = phase === "verdict" ? (passed ? `+${turn.pts}` : "No points") : phase === "judging" ? "Judging…" : phase === "manual" && turn.timeUp ? "Time's up!" : "";

  // Keep keyboard and screen-reader users on the next thing to do. Focus only
  // moves when it was in the turn area or got lost (its button disappeared).
  const stageRef = useRef<HTMLDivElement>(null);
  const primaryRef = useRef<HTMLButtonElement>(null);
  const winRef = useRef<HTMLButtonElement>(null);
  const firstRender = useRef(true);
  useEffect(() => {
    if (firstRender.current) {
      firstRender.current = false; // never steal focus on page load
      return;
    }
    const active = document.activeElement;
    const lost = !active || active === document.body;
    if (!lost && !stageRef.current?.contains(active)) return;
    (phase === "won" ? winRef.current : primaryRef.current)?.focus();
  }, [phase]);

  return (
    <div className={styles.app} data-hurry={hurry || undefined}>
      <header className={styles.header}>
        <h1 className={styles.title}>Sing the word</h1>
        <p className={styles.tagline}>Draw a card. Sing a song with that word in it before the buzzer.</p>
      </header>

      <main className={styles.main}>
        <Scoreboard names={names} scores={game.scores} singing={phase === "won" ? -1 : game.turn} otherRole={aiOn ? "Listening" : "Judging"} />

        <div className={styles.stage} ref={stageRef}>
          <p className={styles.status}>{status}</p>

          <WordCard
            faceUp={faceUp}
            shuffling={phase === "shuffle"}
            word={phase === "shuffle" ? shuffleWord : turn.word}
            lang={turn.lang}
            pts={turn.pts}
            secondsLeft={live || turn.timeUp ? Math.max(0, Math.ceil(left / 1000)) : null}
            timeFraction={live ? Math.max(0, left / (settings.secs * 1000)) : null}
            recording={turn.recording && live ? (phase === "pause" ? "paused" : "on") : null}
            stamp={stamp}
            result={phase === "verdict" ? (passed ? "pass" : "fail") : null}
            onBackClick={() => void draw()}
          />

          {phase === "won" && <WinBanner winner={names[winner]} names={names} scores={game.scores} buttonRef={winRef} onPlayAgain={newGame} />}

          {phase === "verdict" && verdict && (
            <VerdictPanel
              verdict={verdict}
              passed={passed}
              overruledNote={overruled ? `Overruled by the players: ${passed ? `${ptsLabel(turn.pts)} given` : `${ptsLabel(turn.pts)} taken back`}.` : ""}
              sayLang={settings.judgeLang === "pt" ? "pt-BR" : settings.judgeLang}
            />
          )}

          {turn.note && (phase === "run" || phase === "manual" || phase === "pause") && <p className={styles.note}>{turn.note}</p>}

          {phase !== "won" && (
            <TurnControls
              phase={phase}
              recording={turn.recording}
              pts={turn.pts}
              skipped={turn.skipped}
              passed={passed}
              overruled={overruled}
              canReplay={settings.voice && !!verdict}
              primaryRef={primaryRef}
              onDraw={() => void draw()}
              onDone={() => void finish("done")}
              onScore={manualVerdict}
              onSkip={() => void skip()}
              onPause={pause}
              onCancelJudging={cancelJudging}
              onNext={() => settle(game)}
              onOverrule={overrule}
              onReplay={() => verdict && void api.speak(verdict.say, settings.judgeLang, server.tts)}
            />
          )}
        </div>

        <div className={styles.band}>
          <div className={styles.columns}>
            <RoundHistory
              rounds={game.hist}
              names={names}
              showWhoDecided={aiOn}
              canUndo={game.hist.length > 0 && (phase === "idle" || phase === "won")}
              onUndo={undo}
              onNewGame={newGame}
            />
            <GameSetup
              settings={settings}
              set={set}
              judgeAvailable={server.judge}
              judgeUsable={aiOn}
              micProblem={server.judge ? micProblem : ""}
              customList={customList}
              rating={rating}
              onCyclePoints={cyclePoints}
              onTestSound={() => {
                sfx.unlockAudio();
                sfx.reveal(3);
                setTimeout(() => sfx.pass(3), 900);
              }}
            />
          </div>
        </div>
      </main>

      <p role="status" className="visually-hidden">
        {announcement}
      </p>
    </div>
  );
}
