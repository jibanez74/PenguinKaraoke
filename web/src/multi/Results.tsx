import { Icon } from "../components/Icon";
import type { RoomView } from "./api";
import styles from "./Room.module.css";

/** The end of a game: the winner and the final standings. */
export function Results({ room }: { room: RoomView }) {
  const standings = [...room.players].sort((a, b) => b.score - a.score);
  const winner = room.players.find((p) => p.login === room.winner);
  return (
    <section className={styles.results} aria-labelledby="results-title">
      <Icon name="trophy" size="xl" className={styles.trophy} />
      <h2 id="results-title" className={styles.resultsTitle}>
        {winner ? `${winner.name} wins!` : "Game over"}
      </h2>
      <ol className={styles.standings} aria-label="Final scores">
        {standings.map((p) => (
          <li key={p.login}>
            <span>{p.name}</span>
            <span>
              {p.score}
              <span className="visually-hidden"> {p.score === 1 ? "point" : "points"}</span>
            </span>
          </li>
        ))}
      </ol>
    </section>
  );
}
