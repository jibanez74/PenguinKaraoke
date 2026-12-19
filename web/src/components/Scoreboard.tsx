import styles from "./Scoreboard.module.css";

interface Props {
  names: string[];
  scores: number[];
  /** Index of the player singing now, or -1 when nobody is (game over). */
  singing: number;
  /** What the other player is doing: "Listening" with the AI judge, else "Judging". */
  otherRole: string;
}

export function Scoreboard({ names, scores, singing, otherRole }: Props) {
  return (
    <section className={styles.board} aria-labelledby="scores-title">
      <h2 id="scores-title" className="visually-hidden">
        Scores
      </h2>
      <ul className={styles.list} role="list">
        {names.map((name, i) => {
          const on = i === singing;
          return (
            <li key={i} className={styles.player} data-active={on || undefined} aria-current={on ? "true" : undefined}>
              <span className={styles.name}>{name}</span>
              <span className={styles.role}>{on ? "Singing now" : otherRole}</span>
              <span className={styles.score}>
                {scores[i]}
                <span className="visually-hidden"> {scores[i] === 1 ? "point" : "points"}</span>
              </span>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
