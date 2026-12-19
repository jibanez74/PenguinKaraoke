import type { Ref } from "react";
import { PLAYERS } from "../game";
import { Button } from "./Button";
import { Icon } from "./Icon";
import styles from "./WinBanner.module.css";

interface Props {
  winner: string;
  names: [string, string];
  scores: [number, number];
  buttonRef: Ref<HTMLButtonElement>;
  onPlayAgain: () => void;
}

export function WinBanner({ winner, names, scores, buttonRef, onPlayAgain }: Props) {
  return (
    <section className={styles.banner} aria-labelledby="win-title">
      <Icon name="trophy" size="xl" className={styles.trophy} />
      <h2 id="win-title" className={styles.title}>
        {winner} wins!
      </h2>
      <p className={styles.final}>
        Final score:{" "}
        {PLAYERS.map((i) => (
          <span key={i} className={styles.score}>
            {names[i]} {scores[i]}
            {i === 0 ? ", " : ""}
          </span>
        ))}
      </p>
      <Button ref={buttonRef} icon="restart" onClick={onPlayAgain}>
        Play again
      </Button>
    </section>
  );
}
