import type { Ref } from "react";
import { Button } from "./Button";
import styles from "./TurnControls.module.css";

export type Phase = "idle" | "shuffle" | "run" | "pause" | "judging" | "verdict" | "manual" | "won";

interface Props {
  phase: Phase;
  recording: boolean;
  pts: number;
  skipped: boolean;
  passed: boolean;
  overruled: boolean;
  canReplay: boolean;
  /** The button that should take focus when the phase changes. */
  primaryRef: Ref<HTMLButtonElement>;
  onDraw: () => void;
  onDone: () => void;
  onScore: (ok: boolean) => void;
  onSkip: () => void;
  onPause: () => void;
  onCancelJudging: () => void;
  onNext: () => void;
  onOverrule: () => void;
  onReplay: () => void;
}

const ptsLabel = (n: number) => (n === 1 ? "1 point" : `${n} points`);

export function TurnControls(p: Props) {
  const live = p.phase === "run" || p.phase === "pause";
  const hint = p.phase === "idle" ? "Shortcut: Space draws a card." : live ? "One free new word per turn. Sing at least one line with the word in it." : "";

  return (
    <div className={styles.controls}>
      <div className={styles.row} role="group" aria-label="Turn actions">
        {p.phase === "idle" && (
          <Button ref={p.primaryRef} variant="primary" size="big" className={styles.full} aria-keyshortcuts="Space" onClick={p.onDraw}>
            Draw a card
          </Button>
        )}

        {live && p.recording && (
          <Button ref={p.primaryRef} variant="primary" className={styles.wide} onClick={p.onDone}>
            Done, judge me
          </Button>
        )}

        {(p.phase === "manual" || (live && !p.recording)) && (
          <>
            <Button ref={p.primaryRef} variant="primary" className={styles.wide} onClick={() => p.onScore(true)}>
              Sang it, +{p.pts}
            </Button>
            <Button onClick={() => p.onScore(false)}>Missed</Button>
          </>
        )}

        {live && (
          <>
            <Button variant="ghost" disabled={p.skipped} onClick={p.onSkip}>
              {p.skipped ? "New word used" : "New word"}
            </Button>
            <Button variant="ghost" aria-pressed={p.phase === "pause"} onClick={p.onPause}>
              {p.phase === "pause" ? "Resume" : "Pause"}
            </Button>
          </>
        )}

        {p.phase === "judging" && (
          <>
            <div className={styles.listening} aria-hidden="true">
              <i />
              <i />
              <i />
              <i />
              <i />
            </div>
            <Button ref={p.primaryRef} variant="ghost" onClick={p.onCancelJudging}>
              Skip the judge, we'll decide
            </Button>
          </>
        )}

        {p.phase === "verdict" && (
          <>
            <Button ref={p.primaryRef} variant="primary" className={styles.wide} onClick={p.onNext}>
              Next turn
            </Button>
            <Button onClick={p.onOverrule}>
              {p.overruled ? "Undo overrule" : p.passed ? "Overrule: no points" : `Overrule: give ${ptsLabel(p.pts)}`}
            </Button>
            {p.canReplay && (
              <Button variant="ghost" onClick={p.onReplay}>
                Hear the judge again
              </Button>
            )}
          </>
        )}
      </div>
      {hint && <p className={styles.hint}>{hint}</p>}
    </div>
  );
}
