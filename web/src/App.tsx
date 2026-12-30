import { useEffect, useEffectEvent, useRef, useState, type ReactNode } from "react";
import * as api from "./api";
import type { Verdict } from "./api";
import {
  customValue,
  customWords,
  drawWord,
  EMPTY_GAME,
  sampleWords,
  gameStore,
  langsFor,
  newRoundId,
  nextTurn,
  other,
  playerName,
  type Player,
  roundPoints,
  settingsStore,
  type Saved,
  type Settings,
  winnerOf,
} from "./game";
import { errorText, ptsLabel, secsLabel } from "./format";
import { Recorder } from "./recorder";
import { usePersistentState } from "./store";
import * as sfx from "./sound";
import { speak, stopSpeaking, verdictPause } from "./speech";
import { LANG_TAG, refreshWords, type Points, type WordLang } from "./words";
import styles from "./App.module.css";
import { linkTo } from "./router";
import { SITE_TITLE } from "./site";
import logoUrl from "./assets/logo.svg";
import { GameSetup } from "./components/GameSetup";
import { HowToPlay } from "./components/HowToPlay";
import { RoundHistory } from "./components/RoundHistory";
import { Scoreboard } from "./components/Scoreboard";
import { TurnControls, type Phase } from "./components/TurnControls";
import { VerdictPanel } from "./components/VerdictPanel";
import { WinBanner } from "./components/WinBanner";
import { WordCard } from "./components/WordCard";
import { Icon } from "./components/Icon";
import { useWakeLock } from "./wakeLock";

interface Turn {
  p: Player;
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

const NO_TURN: Turn = { p: 0, word: "", lang: "en", pts: 1, endsAt: 0, left: 0, skipped: false, recording: false, timeUp: false, note: "" };

function record(g: Saved, t: Turn, ok: boolean, by: "judge" | "players", v?: Verdict): Saved {
  const scores = [...g.scores] as [number, number];
  if (ok) scores[t.p] += t.pts;
  const round = { id: newRoundId(), p: t.p, w: t.word, l: t.lang, ok, pts: t.pts, by, song: nonEmpty(v?.song), artist: nonEmpty(v?.artist) };
  return { ...g, turn: t.p, scores, hist: [round, ...g.hist].slice(0, 200), open: true };
}

const NO_WORDS = "There are no words to draw. Add some of your own in Game setup.";

const nonEmpty = (s: string | undefined) => (s === "" ? undefined : s);

export default function App() {
  const [settings, setSettings] = usePersistentState(settingsStore);
  const [game, setGame] = usePersistentState(gameStore);
  const [turn, setTurn] = useState<Turn>(NO_TURN);
  const [ms, setMs] = useState(0);
  const [shuffleWord, setShuffleWord] = useState("");
  const [verdict, setVerdict] = useState<Verdict | null>(null);
  const [overruled, setOverruled] = useState(false);
  // A win stays on screen after a reload. The winner is the player whose turn it is in the saved game.
  const [phase, setPhase] = useState<Phase>(() => (winnerOf(game, settings.target) === null ? "idle" : "won"));
  const [noWords, setNoWords] = useState(false); // the last draw found nothing
  const [server, setServer] = useState<api.Health>({ judge: false, tts: false, model: "" });

  const [recorder] = useState(() => new Recorder());
  const abortRef = useRef<AbortController | null>(null);
  const busyRef = useRef(false);
  const lastTickRef = useRef(-1);
  // Async steps (the shuffle, the judge call) need the phase as it is now, not
  // as it was when they started; goTo() keeps this in step with the state.
  const phaseRef = useRef(phase);
  function goTo(next: Phase) {
    phaseRef.current = next;
    setPhase(next);
  }

  // Screen-reader announcements: one polite live region, re-set so repeats are read.
  const [announcement, setAnnouncement] = useState<ReactNode>("");
  function announce(msg: ReactNode) {
    setAnnouncement("");
    requestAnimationFrame(() => {
      setAnnouncement(msg);
    });
  }
  const say = (word: string, lang: WordLang) => <span lang={LANG_TAG[lang]}>{word}</span>;

  useEffect(() => { sfx.configure(settings.sound, settings.volume); }, [settings.sound, settings.volume]);
  // Browsers allow audio only after a tap or key press.
  useEffect(() => {
    const unlock = () => { sfx.unlockAudio(); };
    addEventListener("pointerdown", unlock);
    addEventListener("keydown", unlock);
    return () => {
      removeEventListener("pointerdown", unlock);
      removeEventListener("keydown", unlock);
    };
  }, []);
  useEffect(() => {
    void api.health().then(setServer);
    void refreshWords();
    return () => {
      recorder.release();
    };
  }, [recorder]);

  const names: [string, string] = [playerName(settings, 0), playerName(settings, 1)];
  // The page may have been left before Next was tapped. That turn is over, but it's saved as such only with the next
  // card, because its verdict may still be on screen in another tab.
  const up = phase === "idle" ? nextTurn(game).turn : turn.p;
  const singer = names[up];
  const secure = typeof window !== "undefined" && window.isSecureContext;
  const aiOn = settings.aiJudge && server.judge && Recorder.supported() && secure;
  const set = <K extends keyof Settings>(k: K, v: Settings[K]) => { setSettings((s) => ({ ...s, [k]: v })); };

  const customList = customWords(settings.custom);

  function cyclePoints(w: string) {
    const k = w.toLowerCase();
    const next = ((customValue(settings, w) % 3) + 1) as Points;
    setSettings((s) => ({ ...s, customPoints: { ...s.customPoints, [k]: next } }));
    sfx.click();
  }

  async function addWords(words: string[]) {
    const ratings = server.judge ? await api.rate(words).catch(() => []) : []; // unrated words count as 2 points
    setSettings((s) => ({
      ...s,
      custom: [...customWords(s.custom), ...words].join("\n"),
      customPoints: { ...s.customPoints, ...Object.fromEntries(ratings.map((r) => [r.word.toLowerCase(), r.points])) },
    }));
    sfx.click();
  }

  function removeWord(word: string) {
    setSettings((s) => ({ ...s, custom: customWords(s.custom).filter((w) => w !== word).join("\n") }));
    sfx.undo();
  }

  const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
  const drawIdRef = useRef(0); // bumps on new game so a shuffle in progress stops
  const stopRollRef = useRef<(() => void) | null>(null);

  function quiet() {
    stopRollRef.current?.();
    stopRollRef.current = null;
    stopSpeaking();
  }
  useEffect(
    () => () => {
      drawIdRef.current++; // a card still being picked must not turn the mic back on
      quiet();
    },
    [],
  );

  function settle(g: Saved, chime = true) {
    quiet();
    const t = winnerOf(g, settings.target);
    if (t !== null) {
      setGame(g);
      goTo("won");
      sfx.victory();
      announce(`${playerName(settings, t)} wins with ${ptsLabel(g.scores[t])}! Final score: ${playerName(settings, 0)} ${g.scores[0]}, ${playerName(settings, 1)} ${g.scores[1]}.`);
    } else {
      const next = nextTurn(g);
      setGame(next);
      goTo("idle");
      if (chime) sfx.nextTurn();
      announce(`${playerName(settings, next.turn)}, you're up. Draw a card.`);
    }
  }

  async function draw() {
    if (phaseRef.current !== "idle" || busyRef.current) return;
    busyRef.current = true;
    const id = ++drawIdRef.current;
    sfx.unlockAudio();
    quiet();
    const d = drawWord(settings, game.used, "", langsFor(settings, up));
    setNoWords(!d);
    if (!d) {
      busyRef.current = false;
      announce(NO_WORDS);
      return;
    }
    setGame((g) => ({ ...nextTurn(g), used: d.used }));
    setVerdict(null);
    setOverruled(false);

    const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
    const decoys = reduced ? [] : sampleWords(settings, 12, langsFor(settings, up)).filter((w) => w !== d.word).slice(0, 10);
    setTurn({ ...NO_TURN, p: up, lang: d.lang, pts: d.pts });
    setShuffleWord(decoys[0] ?? d.word);
    goTo("shuffle");
    announce("Picking a card…");
    let delay = 45;
    for (let i = 0; i < decoys.length; i++) {
      setShuffleWord(decoys[i] ?? d.word);
      sfx.shuffleTick(i);
      await sleep(delay);
      delay *= 1.2;
      if (id !== drawIdRef.current) return;
    }

    let recording = false;
    let note = "";
    if (aiOn) {
      try {
        recording = await recorder.start();
      } catch {
        note = "The mic is blocked, so you two are the judges this round.";
      }
    }
    if (id !== drawIdRef.current) {
      recorder.discard();
      return;
    }
    sfx.reveal(d.pts);
    sfx.go();
    lastTickRef.current = -1;
    const total = settings.secs * 1000;
    setTurn({ p: up, word: d.word, lang: d.lang, pts: d.pts, endsAt: Date.now() + total, left: total, skipped: false, recording, timeUp: false, note });
    setMs(total);
    goTo("run");
    announce(
      <>
        {singer}, your word is {say(d.word, d.lang)}, worth {ptsLabel(d.pts)}. You have {secsLabel(settings.secs)}.{" "}
        {recording ? "Recording. Sing, then choose Done." : note || "Sing, then the other player chooses Sang it or Missed."}
      </>,
    );
    busyRef.current = false;
  }

  function judgeSays(v: Verdict) {
    return <>The judge says: <span lang={LANG_TAG[settings.judgeLang]}>{v.say}</span></>;
  }

  function sayVerdict(v: Verdict, wait = 0) {
    void speak({
      text: v.say,
      lang: settings.judgeLang,
      source: server.tts ? api.speechSource(v.say) : undefined,
      wait,
      onUnheard: () => { announce(judgeSays(v)); },
    });
  }

  async function finish(reason: "time" | "done") {
    if (phaseRef.current !== "run" && phaseRef.current !== "pause") return;
    const t = { ...turn, timeUp: reason === "time" };
    if (reason === "time") sfx.buzz();
    if (!t.recording) {
      setTurn(t);
      goTo("manual");
      announce(`${reason === "time" ? "Time's up! " : ""}Did ${singer} sing a line with the word? Choose Sang it or Missed.`);
      return;
    }
    announce(`${reason === "time" ? "Time's up! " : ""}The judge is listening back…`);
    goTo("judging");
    setTurn(t);
    // Let the buzzer finish before the drum roll starts.
    const rollAt = reason === "time" ? 900 : 150;
    const rollTimer = setTimeout(() => {
      stopRollRef.current = sfx.drumroll();
    }, rollAt);
    const endRoll = () => {
      clearTimeout(rollTimer);
      stopRollRef.current?.();
      stopRollRef.current = null;
    };
    const blob = await recorder.stop();
    if (!blob) {
      endRoll();
      setTurn({ ...t, note: "Nothing was recorded, so you two decide this one." });
      goTo("manual");
      announce("Nothing was recorded, so you two decide this one. Choose Sang it or Missed.");
      return;
    }
    const ctl = new AbortController();
    abortRef.current = ctl;
    let v: Verdict;
    try {
      v = await api.judge({ audio: blob, word: t.word, wordLang: t.lang, judgeLang: settings.judgeLang, singer, points: t.pts, signal: ctl.signal });
    } catch (e) {
      if (abortRef.current === ctl) abortRef.current = null;
      endRoll();
      if (ctl.signal.aborted) return;
      const note = `The judge couldn't rule: ${errorText(e, String(e))}. You two decide this one.`;
      setTurn({ ...t, note });
      goTo("manual");
      announce(`${note} Choose Sang it or Missed.`);
      return;
    }
    if (abortRef.current === ctl) abortRef.current = null;
    if (ctl.signal.aborted) return;
    endRoll();
    setGame((g) => record(g, t, v.pass, "judge", v));
    setVerdict(v);
    goTo("verdict");
    if (v.pass) sfx.pass(t.pts);
    else sfx.fail();
    const result = v.pass ? `${ptsLabel(t.pts)} for ${singer}!` : "No points this time.";
    if (settings.voice) {
      announce(result); // the rest would be read out over the judge's voice
      sayVerdict(v, verdictPause(v.pass));
    } else announce(<>{result} {judgeSays(v)}</>);
  }

  const onTimeUp = useEffectEvent(() => {
    void finish("time");
  });
  const onSecond = useEffectEvent((s: number) => {
    if (s <= 10) sfx.tick(s <= 5);
    if ((s === 30 && settings.secs > 30) || s === 10 || s === 5) announce(`${secsLabel(s)} left.`);
  });

  useEffect(() => {
    if (phase !== "run") return;
    let raf = 0;
    let drawn = 0;
    const step = () => {
      const t = Date.now();
      const left = turn.endsAt - t;
      if (left <= 0) {
        setMs(0);
        onTimeUp();
        return;
      }
      const s = Math.ceil(left / 1000);
      const newSecond = s !== lastTickRef.current;
      // Redraw at most 4 times a second (and on each new second): easy on batteries.
      if (newSecond || t - drawn >= 250) {
        drawn = t;
        setMs(left);
      }
      if (newSecond) {
        lastTickRef.current = s;
        onSecond(s);
      }
      raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => { cancelAnimationFrame(raf); };
  }, [phase, turn.endsAt]);

  function manualVerdict(ok: boolean) {
    recorder.discard();
    const g = record(game, turn, ok, "players");
    const wins = winnerOf(g, settings.target) !== null;
    if (!wins) {
      if (ok) sfx.pass(turn.pts);
      else sfx.fail();
    }
    settle(g, false);
    if (!wins) {
      const next = other(g.turn);
      announce(`${ok ? `${ptsLabel(turn.pts)} for ${singer}.` : "Missed."} ${playerName(settings, next)}, you're up. Draw a card.`);
    }
  }

  async function skip() {
    if ((phase !== "run" && phase !== "pause") || turn.skipped || busyRef.current) return;
    const d = drawWord(settings, game.used, turn.word, langsFor(settings, up));
    if (!d) {
      announce("There's no other word to change to.");
      return;
    }
    busyRef.current = true;
    setGame((g) => ({ ...g, used: d.used }));
    sfx.skip(d.pts);
    let recording = turn.recording;
    if (recording) {
      // Start a fresh clip so the judge only hears singing for the new word.
      try {
        recording = await recorder.start();
        if (phaseRef.current === "pause") recorder.pause();
      } catch {
        recording = false;
      }
    }
    setTurn((t) => ({ ...t, word: d.word, lang: d.lang, pts: d.pts, skipped: true, recording }));
    announce(<>New word: {say(d.word, d.lang)}, worth {ptsLabel(d.pts)}. The timer keeps running.</>);
    busyRef.current = false;
  }

  function pause() {
    if (phase === "run") {
      recorder.pause();
      setTurn((t) => ({ ...t, left: Math.max(0, t.endsAt - Date.now()) }));
      goTo("pause");
      sfx.pause();
      announce("Paused.");
    } else if (phase === "pause") {
      sfx.unlockAudio();
      recorder.resume();
      setTurn((t) => ({ ...t, endsAt: Date.now() + t.left }));
      goTo("run");
      sfx.resume();
      announce(`Resumed. ${secsLabel(Math.ceil(turn.left / 1000))} left.`);
    }
  }

  function cancelJudging() {
    abortRef.current?.abort();
    abortRef.current = null;
    quiet();
    setTurn((t) => ({ ...t, note: "Judging cancelled. You two decide this one." }));
    goTo("manual");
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
    goTo("idle"); // before the game changes, or it would look like another tab ended the win
    setGame({ ...game, scores, hist: rest, turn: h.p, open: false });
    sfx.undo();
    announce(`Last round undone. ${playerName(settings, h.p)}, you're up again.`);
  }

  function newGame() {
    drawIdRef.current++;
    busyRef.current = false;
    abortRef.current?.abort();
    recorder.discard();
    quiet();
    goTo("idle"); // first, as in undo()
    setGame((g) => ({ ...EMPTY_GAME, used: g.used })); // so words don't repeat from one game to the next
    setTurn(NO_TURN);
    setVerdict(null);
    sfx.nextTurn();
    announce(`New game. ${playerName(settings, 0)}, you're up.`);
  }

  // Space draws a card (when focus isn't on a control that uses Space itself).
  const onSpace = useEffectEvent((e: KeyboardEvent) => {
    if (e.key !== " " || phaseRef.current !== "idle") return;
    if (e.target instanceof Element && e.target.closest("input, textarea, select, button")) return;
    e.preventDefault();
    void draw();
  });
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      onSpace(e);
    };
    addEventListener("keydown", onKey);
    return () => {
      removeEventListener("keydown", onKey);
    };
  }, []);

  const faceUp = phase !== "idle" && (phase !== "won" || !!turn.word);
  const live = phase === "run" || phase === "pause";
  useWakeLock(phase !== "idle" && phase !== "won");
  const left = phase === "run" ? ms : phase === "pause" ? turn.left : 0;
  const hurry = phase === "run" && ms > 0 && ms <= 10000;
  const passed = verdict ? verdict.pass !== overruled : false;
  const micProblem = !secure
    ? "The mic only works over HTTPS or on localhost, so the judge can't hear you from this address."
    : !Recorder.supported()
      ? "This browser can't record audio, so you two judge."
      : "";

  const status = {
    idle: noWords && !customList.length ? NO_WORDS : `${singer}, you're up. Draw a card.`,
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
  const keepFocusRef = useRef(true); // skips one move: never steal focus on page load
  useEffect(() => {
    if (keepFocusRef.current) {
      keepFocusRef.current = false;
      return;
    }
    const active = document.activeElement;
    const lost = !active || active === document.body;
    if (!lost && !stageRef.current?.contains(active)) return;
    (phase === "won" ? winRef.current : primaryRef.current)?.focus();
  }, [phase]);

  // Another tab can end the win on screen here: a new game, or the last round undone. Only the win
  // follows the saved game; a turn or a verdict here is this tab's own.
  const onGameChange = useEffectEvent(() => {
    if (phaseRef.current !== "won" || winnerOf(gameStore.get(), settings.target) !== null) return;
    keepFocusRef.current = document.activeElement !== winRef.current; // only Play again is going away
    goTo("idle");
    // Not whose turn it is: a tab in the background says this when it's next looked at, and that may have changed.
    announce("The game has moved on in another tab.");
  });
  useEffect(() => gameStore.subscribe(() => { onGameChange(); }), []);

  // Before a game starts, the title stays the descriptive one search engines see.
  const playing = phase !== "idle" || game.hist.length > 0;
  const moment = {
    idle: `${singer}'s turn`,
    shuffle: "Picking a card…",
    run: `${singer} is singing for ${ptsLabel(turn.pts)}`,
    pause: "Paused",
    judging: "The judge is listening",
    verdict: passed ? `${ptsLabel(turn.pts)} for ${singer}!` : "No points this time",
    manual: `Did ${singer} sing it?`,
    won: `${names[game.turn]} wins!`,
  }[phase];
  const tabTitle = playing ? `${moment} · Sing the word` : SITE_TITLE;

  return (
    <div className={styles.app} data-hurry={hurry || undefined}>
      <title>{tabTitle}</title>
      <header className={styles.header}>
        <div className={styles.brand}>
          <img src={logoUrl} alt="" width={72} height={72} className={styles.logo} />
          <h1 className={styles.title}>Sing the word</h1>
        </div>
        <a className={styles.rooms} {...linkTo("/")}>
          <Icon name="home" size="s" /> Home
        </a>
        <p className={styles.tagline}>Draw a card. Sing a song with that word in it before the buzzer.</p>
      </header>

      <main className={styles.main}>
        <Scoreboard names={names} scores={game.scores} singing={phase === "won" ? null : up} otherRole={aiOn ? "Listening" : "Judging"} />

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

          {phase === "won" && <WinBanner winner={names[game.turn]} names={names} scores={game.scores} buttonRef={winRef} onPlayAgain={newGame} />}

          {phase === "verdict" && verdict && (
            <VerdictPanel
              verdict={verdict}
              passed={passed}
              overruledNote={overruled ? `Overruled by the players: ${passed ? `${ptsLabel(turn.pts)} given` : `${ptsLabel(turn.pts)} taken back`}.` : ""}
              sayLang={LANG_TAG[settings.judgeLang]}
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
              onNext={() => { settle(game); }}
              onOverrule={overrule}
              onReplay={() => { if (verdict) sayVerdict(verdict); }}
            />
          )}
        </div>

        <div className={styles.band}>
          <div className={styles.columns}>
            <HowToPlay />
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
              onAddWords={addWords}
              onCyclePoints={cyclePoints}
              onRemoveWord={removeWord}
              onTestSound={() => {
                sfx.unlockAudio();
                sfx.reveal(3);
                setTimeout(() => { sfx.pass(3); }, 900);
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
