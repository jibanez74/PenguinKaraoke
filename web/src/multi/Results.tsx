import { Icon } from "../components/Icon";
import { Score } from "../components/Score";
import type { RoomView } from "./api";
import styles from "./Room.module.css";

export function Results({ room }: { room: RoomView }) {
  const standings = [...(room.results ?? [])].sort((a, b) => b.score - a.score);
  const winner = standings.find((p) => p.login === room.winner);
  return (
    <section className={styles.results} aria-labelledby="results-title">
      <Icon name="trophy" size="xl" className={styles.trophy} />
      <h2 id="results-title" tabIndex={-1} className={styles.resultsTitle}>
        {winner ? `${winner.name} wins!` : "Game over, no winner"}
      </h2>
      <ol className={styles.standings} aria-label="Final scores">
        {standings.map((p) => (
          <li key={p.login}>
            <span>{p.name}</span>
            <span>
              <Score points={p.score} />
            </span>
          </li>
        ))}
      </ol>
    </section>
  );
}
