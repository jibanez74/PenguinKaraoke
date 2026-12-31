import { Icon } from "../components/Icon";
import { Score } from "../components/Score";
import bannerStyles from "../components/WinBanner.module.css";
import { winnerOf, type RoomView } from "./api";
import styles from "./Room.module.css";

export function Results({ room }: { room: RoomView }) {
  const standings = [...(room.results ?? [])].sort((a, b) => b.score - a.score);
  const winner = winnerOf(room);
  return (
    <section className={bannerStyles.banner} aria-labelledby="results-title">
      <Icon name="trophy" size="xl" className={bannerStyles.trophy} />
      <h2 id="results-title" tabIndex={-1} className={bannerStyles.title}>
        {winner ? `${winner.name} wins!` : "Game over, no winner"}
      </h2>
      <ol className={styles.standings} aria-label="Final scores">
        {standings.map((p) => (
          <li key={p.id}>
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
