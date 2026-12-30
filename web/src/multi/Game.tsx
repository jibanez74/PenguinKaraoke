import { useEffect, useEffectEvent, useRef, useState } from "react";
import { stopSpeaking } from "../api";
import { announce } from "../announcer";
import { Button } from "../components/Button";
import { Icon } from "../components/Icon";
import { VerdictPanel } from "../components/VerdictPanel";
import { WordCard } from "../components/WordCard";
import { settingsStore } from "../game";
import type { Recorder } from "../recorder";
import * as sfx from "../sound";
import { usePersistentState } from "../store";
import { LANG_NAME, LANG_TAG } from "../words";
import { decide, done, newWord, sendRecording, speechUrl, type RoomView, type User } from "./api";
import { EndGame } from "./EndGame";
import { PlayerList } from "./PlayerList";
import styles from "./Room.module.css";

interface Props {
  room: RoomView;
  user: User;
  /** Server clock minus this device's clock, in ms. */
  skew: number;
  recorder: Recorder;
  onError: (message: string) => void;
}

const ptsLabel = (n: number) => (n === 1 ? "1 point" : `${String(n)} points`);
const SPEECH_LANG = { en: "en-US", es: "es-US", pt: "pt-BR" } as const;

export function Game({ room, user, skew, recorder, onError }: Props) {
  const [settings] = usePersistentState(settingsStore);
  const turn = room.turn;
  const isSinger = turn?.singer === user.login;
  const isHost = room.host === user.login;
  const canEnd = isHost || (room.hostGone && room.players.some((p) => p.login === user.login));
  const nameOf = (login: string) => room.players.find((p) => p.login === login)?.name ?? "Someone";
  const singer = turn ? nameOf(turn.singer) : "";

  const [now, setNow] = useState(0);
  const lastSecondRef = useRef(-1);
  const onSecond = useEffectEvent((s: number) => {
    if (turn?.stage !== "singing") return;
    if (s <= 10) sfx.tick(s <= 5);
    if ((s === 30 && room.settings.secs > 30) || s === 10 || s === 5) announce(`${String(s)} seconds left.`);
  });
  // The clock only runs while there's a countdown on screen, and redraws at most
  // 4 times a second (plus on every new second): smooth enough, easy on batteries.
  const endsAt = turn?.stage === "ready" || turn?.stage === "singing" || turn?.stage === "deciding" ? turn.endsAt : undefined;
  useEffect(() => {
    if (!endsAt) return;
    let raf = 0;
    let drawn = 0;
    const step = () => {
      const t = Date.now();
      const s = Math.max(0, Math.ceil((endsAt - (t + skew)) / 1000));
      const newSecond = s !== lastSecondRef.current;
      if (newSecond || t - drawn >= 250) {
        drawn = t;
        setNow(t);
      }
      if (newSecond) {
        lastSecondRef.current = s;
        onSecond(s);
      }
      if (t + skew < endsAt + 1000) raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => {
      cancelAnimationFrame(raf);
    };
  }, [endsAt, skew]);
  const msLeft = endsAt && now ? Math.max(0, endsAt - (now + skew)) : null;

  const recKeyRef = useRef("");
  const sentRef = useRef(0);
  const goneRef = useRef(false); // the game ended, or the player left the page
  const [recordingTurn, setRecordingTurn] = useState(0); // a turn's number, so a missed ending can't carry over to the next

  async function stopAndSend(n: number) {
    if (sentRef.current === n) return;
    sentRef.current = n;
    const blob = await recorder.stop();
    recorder.release(); // mic off until your next turn
    setRecordingTurn((t) => (t === n ? 0 : t));
    if (!blob) return; // the server counts a miss if nothing arrives
    try {
      await sendRecording(room.id, n, blob);
    } catch (e) {
      if (!goneRef.current) onError(e instanceof Error ? e.message : "Couldn't send your recording");
    }
  }

  const onSingerStage = useEffectEvent(() => {
    if (!turn || !room.judge) return;
    if (!isSinger || !["ready", "singing", "sending"].includes(turn.stage)) {
      recorder.release(); // still on if the end of your turn was missed while reconnecting
      return;
    }
    const key = `${String(turn.n)}:${turn.word}`;
    if (turn.stage === "ready") {
      // Ask for the mic during the get-ready seconds, not while the clock runs.
      recorder.prepare().catch(() => {
        onError("The microphone is blocked, so the judge can't hear you. Allow it in your browser's site settings.");
      });
    } else if (turn.stage === "singing" && recKeyRef.current !== key) {
      recKeyRef.current = key;
      const { n } = turn;
      recorder.start().then(
        (started) => {
          if (recKeyRef.current !== key) return; // a prompt answered late says nothing about the card being sung now
          setRecordingTurn(started ? n : 0);
        },
        () => {
          if (recKeyRef.current !== key) return;
          setRecordingTurn(0);
          onError("The microphone is blocked, so the judge can't hear you.");
        },
      );
    } else if (turn.stage === "sending" && recKeyRef.current.startsWith(`${String(turn.n)}:`)) {
      void stopAndSend(turn.n);
    }
  });
  const stageKey = turn ? `${String(turn.n)}:${turn.stage}:${turn.word}` : "";
  useEffect(() => {
    onSingerStage();
  }, [stageKey]);

  useEffect(() => {
    goneRef.current = false;
    return () => {
      goneRef.current = true;
      recKeyRef.current = ""; // StrictMode runs effects twice: record again after the release
      recorder.release(); // the game can end mid-song
    };
  }, [recorder]);

  const rollRef = useRef<(() => void) | null>(null);
  const speakTimerRef = useRef(0);
  const voiceRef = useRef<HTMLAudioElement | null>(null);
  function hushJudge() {
    clearTimeout(speakTimerRef.current);
    const voice = voiceRef.current;
    voiceRef.current = null; // first, so stopping it doesn't bring in the fallback voice
    voice?.pause();
    stopSpeaking();
  }
  const prevRef = useRef("");

  const onTransition = useEffectEvent(() => {
    const key = `${room.phase}:${String(turn?.n ?? 0)}:${turn?.stage ?? ""}`;
    if (key === prevRef.current) return;
    const first = prevRef.current === "";
    prevRef.current = key;
    if (first || !turn) return; // no fanfare for whatever was going on when we arrived
    if (turn.stage !== "judging") {
      rollRef.current?.();
      rollRef.current = null;
    }
    switch (turn.stage) {
      case "ready":
        sfx.nextTurn();
        announce(isSinger ? "You're up! Get ready." : `${singer} is up next.`);
        break;
      case "singing":
        hushJudge(); // a long verdict may run into the get-ready seconds, but not into the recording
        sfx.reveal(turn.points);
        sfx.go();
        announce(
          isSinger
            ? `Your word is ${turn.word}, worth ${ptsLabel(turn.points)}. Sing!${room.judge ? " Choose Done when you finish." : ""}`
            : `${singer}'s word is ${turn.word}, worth ${ptsLabel(turn.points)}.`,
        );
        break;
      case "sending":
        sfx.buzz();
        announce("Time's up!");
        break;
      case "judging":
        rollRef.current = sfx.drumroll();
        announce("The judge is listening…");
        break;
      case "deciding":
        announce(isHost ? `You decide: did ${singer} sing a line with the word? You have a minute.` : "Waiting for the host to decide.");
        break;
      case "verdict": {
        if (turn.pass) sfx.pass(turn.points);
        else sfx.fail();
        const result = turn.pass ? `${ptsLabel(turn.points)} for ${singer}!` : turn.missed ? `${singer} missed this one.` : `No points for ${singer}.`;
        announce(turn.verdict ? `${result} The judge says: ${turn.verdict.say}` : result);
        if (turn.verdict && settings.voice) {
          const say = turn.verdict.say;
          const url = speechUrl(room.id, turn.n);
          hushJudge();
          speakTimerRef.current = window.setTimeout(
            () => {
              const audio = new Audio(url);
              voiceRef.current = audio;
              audio.play().catch(() => {
                if (voiceRef.current !== audio) return;
                try {
                  const u = new SpeechSynthesisUtterance(say);
                  u.lang = SPEECH_LANG[room.settings.judgeLang];
                  speechSynthesis.speak(u);
                } catch {
                  /* the verdict is on screen anyway */
                }
              });
            },
            settings.sound ? (turn.pass ? 900 : 1700) : 0,
          );
        }
        break;
      }
    }
  });
  useEffect(() => {
    onTransition();
  }, [room.phase, turn?.n, turn?.stage]);

  const onLeave = useEffectEvent(hushJudge);
  useEffect(
    () => () => {
      rollRef.current?.();
      onLeave();
    },
    [],
  );

  if (!turn) return null;

  const status = {
    ready: isSinger ? "You're up! Get ready…" : `${singer} is up next…`,
    singing: isSinger ? `Sing for ${ptsLabel(turn.points)}!` : `${singer} is singing for ${ptsLabel(turn.points)}`,
    sending: isSinger ? "Time's up! Sending your recording…" : `Time's up! Waiting for ${singer}'s recording…`,
    judging: "The judge is listening…",
    deciding: isHost ? `No AI judge: did ${singer} sing a line with the word?` : "Waiting for the host to decide…",
    verdict: turn.pass ? `${ptsLabel(turn.points)} for ${singer}!` : turn.missed ? `${singer} missed this one` : `No points for ${singer}`,
  }[turn.stage];

  const stamp = turn.stage === "verdict" ? (turn.pass ? `+${String(turn.points)}` : turn.missed ? "Missed" : "No points") : turn.stage === "judging" ? "Judging…" : turn.stage === "sending" ? "Time's up!" : "";
  const secondsLeft = msLeft !== null && (turn.stage === "singing" || turn.stage === "ready") ? Math.ceil(msLeft / 1000) : null;
  const wordLang = turn.lang === "" ? "en" : turn.lang;

  return (
    <div className={styles.game}>
      <div className={styles.stage}>
        <p className={styles.status}>{status}</p>

        <WordCard
          faceUp={turn.stage !== "ready"}
          shuffling={false}
          word={turn.word}
          lang={wordLang}
          pts={turn.points}
          secondsLeft={turn.stage === "singing" ? secondsLeft : null}
          timeFraction={turn.stage === "singing" && msLeft !== null ? msLeft / (room.settings.secs * 1000) : null}
          recording={isSinger && recordingTurn === turn.n && turn.stage === "singing" ? "on" : null}
          stamp={stamp}
          result={turn.stage === "verdict" ? (turn.pass ? "pass" : "fail") : null}
          onBackClick={() => undefined}
        />

        {turn.stage === "ready" && secondsLeft !== null && (
          <p className={styles.countdown} aria-hidden="true">
            {secondsLeft || "Go!"}
          </p>
        )}

        {turn.stage === "verdict" && turn.verdict && (
          <VerdictPanel verdict={turn.verdict} passed={turn.pass} overruledNote="" sayLang={room.settings.judgeLang === "pt" ? "pt-BR" : room.settings.judgeLang} />
        )}
        {turn.stage === "verdict" && turn.missed && (
          <p className={styles.notice}>
            {turn.note === "dropped off"
              ? `${singer} dropped off, so this turn is a miss.`
              : turn.note === "the host didn't decide"
                ? "The host didn't decide in time, so this turn is a miss."
                : `No recording arrived from ${singer}, so this turn is a miss.`}
          </p>
        )}
        {turn.note && turn.stage === "deciding" && <p className={styles.notice}>{turn.note}</p>}
        {turn.stage === "deciding" && msLeft !== null && (
          <p className={styles.note}>
            {isHost ? "You have" : "The host has"} {Math.ceil(msLeft / 1000) === 1 ? "1 second" : `${String(Math.ceil(msLeft / 1000))} seconds`} to decide, or it counts as a miss.
          </p>
        )}

        <div className={styles.controls} role="group" aria-label="Turn actions">
          {isSinger && turn.stage === "singing" && (
            <>
              <Button
                variant="primary"
                icon="mic"
                className={styles.wide}
                onClick={() => {
                  if (room.judge) void stopAndSend(turn.n);
                  else {
                    done(room.id, turn.n).catch((e: unknown) => {
                      onError(e instanceof Error ? e.message : "Couldn't end the turn");
                    });
                  }
                }}
              >
                {room.judge ? "Done, judge me" : "Done"}
              </Button>
              <Button
                variant="ghost"
                icon="shuffle"
                disabled={turn.skipped}
                onClick={() => {
                  newWord(room.id, turn.n).catch((e: unknown) => {
                    onError(e instanceof Error ? e.message : "Couldn't get a new word");
                  });
                }}
              >
                {turn.skipped ? "New word used" : "New word"}
              </Button>
            </>
          )}
          {isHost && turn.stage === "deciding" && (
            <>
              <Button
                variant="primary"
                icon="check"
                className={styles.wide}
                onClick={() => {
                  void decide(room.id, turn.n, true).catch((e: unknown) => {
                    onError(e instanceof Error ? e.message : "Couldn't save");
                  });
                }}
              >
                Sang it, +{turn.points}
              </Button>
              <Button
                icon="cross"
                onClick={() => {
                  void decide(room.id, turn.n, false).catch((e: unknown) => {
                    onError(e instanceof Error ? e.message : "Couldn't save");
                  });
                }}
              >
                Missed
              </Button>
            </>
          )}
          {turn.stage === "judging" && (
            <div className={styles.listening} aria-hidden="true">
              <i />
              <i />
              <i />
              <i />
              <i />
            </div>
          )}
        </div>
        {turn.stage === "verdict" && <p className={styles.note}>Next turn in a few seconds.</p>}
      </div>

      <aside className={styles.side} aria-labelledby="scores-title">
        <h2 id="scores-title" className={styles.h2}>
          <Icon name="trophy" size="s" /> Scores
          {room.settings.target > 0 && <span className={styles.sub}>first to {room.settings.target}</span>}
        </h2>
        <PlayerList players={room.players} host={room.host} me={user.login} singing={turn.singer} showScores label="Scores, in turn order" />
        {room.rounds.length > 0 && (
          <>
            <h3 className={styles.h3}>
              <Icon name="list" size="s" /> Rounds
            </h3>
            <ol className={styles.rounds} role="list" aria-label="Rounds played, newest first">
              {room.rounds.slice(0, 12).map((r) => (
                <li key={r.n} className={styles.round}>
                  <span>
                    <b lang={LANG_TAG[r.lang]}>{r.word}</b>
                    <span className={styles.meta}>
                      {nameOf(r.singer)}, {LANG_NAME[r.lang]}
                      {r.song ? `, ${r.song}` : ""}
                    </span>
                  </span>
                  <span className={styles.result} data-ok={r.pass || undefined}>
                    <Icon name={r.pass ? "check" : "cross"} size="s" />
                    {r.pass ? `+${String(r.points)}` : r.missed ? "Missed" : "No"}
                    {r.pass && <span className="visually-hidden"> {r.points === 1 ? "point" : "points"}</span>}
                  </span>
                </li>
              ))}
            </ol>
          </>
        )}
        {canEnd && <EndGame roomId={room.id} hostGone={!isHost} onError={onError} />}
      </aside>
    </div>
  );
}
