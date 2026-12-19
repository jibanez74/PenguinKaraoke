import type { Round } from "../game";
import { roundPoints } from "../game";
import { LANG_NAME, LANG_TAG } from "../words";
import { Button } from "./Button";
import styles from "./RoundHistory.module.css";

interface Props {
  rounds: Round[];
  names: string[];
  showWhoDecided: boolean;
  canUndo: boolean;
  onUndo: () => void;
  onNewGame: () => void;
}

export function RoundHistory({ rounds, names, showWhoDecided, canUndo, onUndo, onNewGame }: Props) {
  return (
    <section className={styles.history} aria-labelledby="rounds-title">
      <h2 id="rounds-title" className={styles.title}>
        Rounds
      </h2>
      {rounds.length ? (
        <ol className={styles.list} role="list" aria-label="Rounds played, newest first" tabIndex={0}>
          {rounds.map((r, i) => {
            const pts = roundPoints(r);
            return (
              <li key={rounds.length - i} className={styles.round}>
                <span>
                  <b lang={LANG_TAG[r.l]}>{r.w}</b>
                  <span className={styles.meta}>
                    {names[r.p]}, {LANG_NAME[r.l]}
                    {r.song ? `, ${r.song}${r.artist ? ` (${r.artist})` : ""}` : ""}
                    {r.by === "players" && showWhoDecided ? ", players' call" : ""}
                  </span>
                </span>
                <span className={styles.result} data-ok={r.ok || undefined}>
                  {r.ok ? (
                    <>
                      +{pts}
                      <span className="visually-hidden"> {pts === 1 ? "point" : "points"}</span>
                    </>
                  ) : (
                    "Missed"
                  )}
                </span>
              </li>
            );
          })}
        </ol>
      ) : (
        <p className={styles.empty}>No rounds yet. Draw the first card.</p>
      )}
      <div className={styles.actions}>
        <Button variant="ghost" disabled={!canUndo} onClick={onUndo}>
          Undo last round
        </Button>
        <Button variant="ghost" onClick={onNewGame}>
          New game
        </Button>
      </div>
    </section>
  );
}
