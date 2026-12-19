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

export function TurnControls({
  phase,
  recording,
  pts,
  skipped,
  passed,
  overruled,
  canReplay,
  primaryRef,
  onDraw,
  onDone,
  onScore,
  onSkip,
  onPause,
  onCancelJudging,
  onNext,
  onOverrule,
  onReplay,
}: Props) {
  const live = phase === "run" || phase === "pause";
  const hint = phase === "idle" ? "Shortcut: Space draws a card." : live ? "One free new word per turn. Sing at least one line with the word in it." : "";

  return (
    <div className={styles.controls}>
      <div className={styles.row} role="group" aria-label="Turn actions">
        {phase === "idle" && (
          <Button ref={primaryRef} variant="primary" size="big" className={styles.full} aria-keyshortcuts="Space" onClick={onDraw}>
            Draw a card
          </Button>
        )}

        {live && recording && (
          <Button ref={primaryRef} variant="primary" className={styles.wide} onClick={onDone}>
            Done, judge me
          </Button>
        )}

        {(phase === "manual" || (live && !recording)) && (
          <>
            <Button ref={primaryRef} variant="primary" className={styles.wide} onClick={() => { onScore(true); }}>
              Sang it, +{pts}
            </Button>
            <Button onClick={() => { onScore(false); }}>Missed</Button>
          </>
        )}

        {live && (
          <>
            <Button variant="ghost" disabled={skipped} onClick={onSkip}>
              {skipped ? "New word used" : "New word"}
            </Button>
            <Button variant="ghost" aria-pressed={phase === "pause"} onClick={onPause}>
              {phase === "pause" ? "Resume" : "Pause"}
            </Button>
          </>
        )}

        {phase === "judging" && (
          <>
            <div className={styles.listening} aria-hidden="true">
              <i />
              <i />
              <i />
              <i />
              <i />
            </div>
            <Button ref={primaryRef} variant="ghost" onClick={onCancelJudging}>
              Skip the judge, we'll decide
            </Button>
          </>
        )}

        {phase === "verdict" && (
          <>
            <Button ref={primaryRef} variant="primary" className={styles.wide} onClick={onNext}>
              Next turn
            </Button>
            <Button onClick={onOverrule}>
              {overruled ? "Undo overrule" : passed ? "Overrule: no points" : `Overrule: give ${ptsLabel(pts)}`}
            </Button>
            {canReplay && (
              <Button variant="ghost" onClick={onReplay}>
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
