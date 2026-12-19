import type { Round } from "../game";
import { roundPoints } from "../game";
import { LANG_NAME, LANG_TAG } from "../words";
import { Button } from "./Button";
import { Icon } from "./Icon";
import styles from "./RoundHistory.module.css";

interface Props {
  rounds: Round[];
  names: [string, string];
  showWhoDecided: boolean;
  canUndo: boolean;
  onUndo: () => void;
  onNewGame: () => void;
}

export function RoundHistory({ rounds, names, showWhoDecided, canUndo, onUndo, onNewGame }: Props) {
  return (
    <section className={styles.history} aria-labelledby="rounds-title">
      <h2 id="rounds-title" className={styles.title}>
        <Icon name="list" size="s" />
        Rounds
      </h2>
      {rounds.length ? (
        <ol className={styles.list} role="list" aria-label="Rounds played, newest first">
          {rounds.map((r) => {
            const pts = roundPoints(r);
            return (
              <li key={r.id} className={styles.round}>
                <span>
                  <b lang={LANG_TAG[r.l]}>{r.w}</b>
                  <span className={styles.meta}>
                    {names[r.p]}, {LANG_NAME[r.l]}
                    {r.song ? `, ${r.song}${r.artist ? ` (${r.artist})` : ""}` : ""}
                    {r.by === "players" && showWhoDecided ? ", players' call" : ""}
                  </span>
                </span>
                <span className={styles.result} data-ok={r.ok || undefined}>
                  <Icon name={r.ok ? "check" : "cross"} size="s" />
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
        <Button variant="ghost" icon="undo" disabled={!canUndo} onClick={onUndo}>
          Undo last round
        </Button>
        <Button variant="ghost" icon="restart" onClick={onNewGame}>
          New game
        </Button>
      </div>
    </section>
  );
}
