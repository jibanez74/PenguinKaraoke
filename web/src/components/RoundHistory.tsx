import type { Round } from "../game";
import { roundPoints } from "../game";
import { Button } from "./Button";
import { Icon } from "./Icon";
import pageStyles from "./Page.module.css";
import styles from "./RoundHistory.module.css";
import { RoundList } from "./RoundList";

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
      <h2 id="rounds-title" className={pageStyles.h2}>
        <Icon name="list" size="s" />
        Rounds
      </h2>
      {rounds.length ? (
        <RoundList
          rounds={rounds.map((r) => ({
            key: r.id,
            word: r.w,
            lang: r.l,
            singer: names[r.p],
            more: `${r.song ? `, ${r.song}${r.artist ? ` (${r.artist})` : ""}` : ""}${r.by === "players" && showWhoDecided ? ", players' call" : ""}`,
            points: r.ok ? roundPoints(r) : undefined,
            miss: "Missed",
          }))}
        />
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
