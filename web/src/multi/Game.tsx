import { useEffect, useEffectEvent, useRef, useState } from "react";
import { speakInBrowser, stopSpeaking } from "../api";
import { announce } from "../announcer";
import { Button } from "../components/Button";
import { Icon } from "../components/Icon";
import { Score } from "../components/Score";
import { VerdictPanel } from "../components/VerdictPanel";
import { WordCard } from "../components/WordCard";
import { errorText, ptsLabel, secsLabel } from "../format";
import { settingsStore } from "../game";
import type { Recorder } from "../recorder";
import * as sfx from "../sound";
import { usePersistentState } from "../store";
import { LANG_NAME, LANG_TAG } from "../words";
import { decide, done, mayHost, newWord, sendRecording, speechUrl, type RoomView, type User } from "./api";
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

const MIC_BLOCKED = "The microphone is blocked, so the judge can't hear you. Allow it in your browser's site settings, or sing anyway: when you tap Done, the host decides.";

export function Game({ room, user, skew, recorder, onError }: Props) {
  const [settings] = usePersistentState(settingsStore);
  const turn = room.turn;
  const isSinger = turn?.singer === user.login;
  const isHost = room.host === user.login;
  const mayDecide = turn?.stage === "deciding" && mayHost(room, user);
  const nameOf = (login: string) => room.players.find((p) => p.login === login)?.name ?? "Someone";
  const singer = turn ? nameOf(turn.singer) : "";

  const [now, setNow] = useState(0);
  const lastSecondRef = useRef(-1);
  const onSecond = useEffectEvent((s: number) => {
    if (turn?.stage !== "singing") return;
    if (s <= 10) sfx.tick(s <= 5);
    if ((s === 30 && room.settings.secs > 30) || s === 10 || s === 5) announce(`${secsLabel(s)} left.`);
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
  const wantedRef = useRef(0); // the turn the server still takes a recording for; 0 once it moves on or the player leaves
  const [ended, setEnded] = useState({ n: 0, clip: false }); // the turn the singer is done with, and if it was recorded
  const endedRef = useRef(0); // its number, for calls that come before the next render
  const [recordingTurn, setRecordingTurn] = useState(0); // a turn's number, so a missed ending can't carry over to the next

  const statusRef = useRef<HTMLParagraphElement>(null);
  const tappedRef = useRef(false); // a button that goes away once it has done its job

  const cardKey = turn ? `${String(turn.n)}:${turn.word}` : "";
  const [swapping, setSwapping] = useState(""); // the card a new word was asked for
  const swapPending = swapping !== "" && swapping === cardKey;

  function markEnded(n: number) {
    endedRef.current = n;
    setEnded({ n, clip: recordingTurn === n });
  }

  /** Ends the singing. Without a recording, a singer who tapped Done leaves it to the host; if the time ran out, it's a miss. */
  async function finish(n: number, tapped: boolean) {
    if (endedRef.current === n) return;
    markEnded(n);
    if (tapped) announce(recordingTurn === n ? "Sending your recording." : "Ending your turn.");
    const blob = await recorder.stop();
    recorder.rest(); // until your next turn
    setRecordingTurn((t) => (t === n ? 0 : t));
    const wanted = () => wantedRef.current === n;
    try {
      if (blob) await sendRecording(room.id, n, blob, wanted);
      else if (tapped) await done(room.id, n);
    } catch (e) {
      if (!wanted()) return;
      markEnded(0); // Done is back, and leaves it to the host
      onError(errorText(e, "Couldn't end the turn"));
    }
  }

  function rule(n: number, pass: boolean) {
    tappedRef.current = true;
    decide(room.id, n, pass).catch((e: unknown) => {
      onError(errorText(e, "Couldn't save"));
    });
  }

  const onSingerStage = useEffectEvent(() => {
    wantedRef.current = turn && isSinger && (turn.stage === "singing" || turn.stage === "sending") ? turn.n : 0;
    if (!turn || !room.judge) return;
    if (!isSinger || !["ready", "singing", "sending"].includes(turn.stage)) {
      recorder.rest(); // still recording if the end of your turn was missed while reconnecting
      return;
    }
    if (turn.stage === "ready") {
      // Ask for the mic during the get-ready seconds, not while the clock runs.
      recorder.prepare().catch(() => {
        onError(MIC_BLOCKED);
      });
    } else if (turn.stage === "singing" && recKeyRef.current !== cardKey && endedRef.current !== turn.n) {
      recKeyRef.current = cardKey;
      const { n } = turn;
      recorder.start().then(
        (started) => {
          if (recKeyRef.current !== cardKey) return; // a prompt answered late says nothing about the card being sung now
          setRecordingTurn(started ? n : 0);
        },
        () => {
          if (recKeyRef.current !== cardKey) return;
          setRecordingTurn(0);
          onError(MIC_BLOCKED);
        },
      );
    } else if (turn.stage === "sending" && recKeyRef.current.startsWith(`${String(turn.n)}:`)) {
      void finish(turn.n, false);
    }
  });
  const stageKey = turn ? `${String(turn.n)}:${turn.stage}:${turn.word}` : "";
  useEffect(() => {
    onSingerStage();
  }, [stageKey]);

  useEffect(() => {
    return () => {
      wantedRef.current = 0;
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
    const key = `${room.phase}:${String(turn?.n ?? 0)}:${turn?.stage ?? ""}:${String(mayDecide)}`;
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
        announce(mayDecide ? `You decide: did ${singer} sing a line with the word?${turn.endsAt ? ` You have ${secsLabel(Math.round((turn.endsAt - Date.now() - skew) / 1000))}.` : ""}` : "Waiting for the host to decide.");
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
                if (voiceRef.current === audio) speakInBrowser(say, room.settings.judgeLang);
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
  }, [room.phase, turn?.n, turn?.stage, mayDecide]);

  // Done and the host's buttons go away once tapped. The status line says what comes next, so the keyboard goes there.
  const over = isSinger && ended.n === turn.n;
  useEffect(() => {
    if (!tappedRef.current) return;
    tappedRef.current = false;
    if (document.activeElement === document.body) statusRef.current?.focus();
  }, [over, mayDecide]);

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
    singing: over ? (ended.clip ? "Sending your recording…" : "Ending your turn…") : isSinger ? `Sing for ${ptsLabel(turn.points)}!` : `${singer} is singing for ${ptsLabel(turn.points)}`,
    sending: isSinger ? (over && !ended.clip ? "Time's up! There's no recording to send." : "Time's up! Sending your recording…") : `Time's up! Waiting for ${singer}'s recording…`,
    judging: "The judge is listening…",
    deciding: mayDecide ? `${room.judge ? "Did" : "No AI judge: did"} ${singer} sing a line with the word?` : "Waiting for the host to decide…",
    verdict: turn.pass ? `${ptsLabel(turn.points)} for ${singer}!` : turn.missed ? `${singer} missed this one` : `No points for ${singer}`,
  }[turn.stage];

  const stamp = turn.stage === "verdict" ? (turn.pass ? `+${String(turn.points)}` : turn.missed ? "Missed" : "No points") : turn.stage === "judging" ? "Judging…" : turn.stage === "sending" ? "Time's up!" : "";
  const secondsLeft = msLeft !== null && (turn.stage === "singing" || turn.stage === "ready") ? Math.ceil(msLeft / 1000) : null;
  const wordLang = turn.lang === "" ? "en" : turn.lang;

  return (
    <div className={styles.game}>
      <div className={styles.stage}>
        <p ref={statusRef} tabIndex={-1} className={styles.status}>
          {status}
        </p>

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
          <VerdictPanel verdict={turn.verdict} passed={turn.pass} overruledNote="" sayLang={LANG_TAG[room.settings.judgeLang]} />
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
            {mayDecide ? "You have" : "The host has"} {secsLabel(Math.ceil(msLeft / 1000))} to decide, or it counts as a miss.
          </p>
        )}

        <div className={styles.controls} role="group" aria-label="Turn actions">
          {isSinger && turn.stage === "singing" && !over && (
            <>
              <Button
                variant="primary"
                icon="mic"
                className={styles.wide}
                aria-disabled={swapPending}
                onClick={() => {
                  if (swapPending) return; // or the old song would be judged against the new word
                  tappedRef.current = true;
                  void finish(turn.n, true);
                }}
              >
                {room.judge ? "Done, judge me" : "Done"}
              </Button>
              <Button
                variant="ghost"
                icon="shuffle"
                disabled={turn.skipped}
                aria-disabled={swapPending}
                onClick={() => {
                  if (swapPending) return;
                  setSwapping(cardKey);
                  newWord(room.id, turn.n).catch((e: unknown) => {
                    setSwapping("");
                    onError(errorText(e, "Couldn't get a new word"));
                  });
                }}
              >
                {turn.skipped ? "New word used" : "New word"}
              </Button>
            </>
          )}
          {mayDecide && (
            <>
              <Button
                variant="primary"
                icon="check"
                className={styles.wide}
                onClick={() => {
                  rule(turn.n, true);
                }}
              >
                Sang it, +{turn.points}
              </Button>
              <Button
                icon="cross"
                onClick={() => {
                  rule(turn.n, false);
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
                    {r.pass ? (
                      <>
                        +<Score points={r.points} />
                      </>
                    ) : r.missed ? (
                      "Missed"
                    ) : (
                      "No"
                    )}
                  </span>
                </li>
              ))}
            </ol>
          </>
        )}
        {mayHost(room, user) && <EndGame roomId={room.id} hostGone={!isHost} onError={onError} />}
      </aside>
    </div>
  );
}
