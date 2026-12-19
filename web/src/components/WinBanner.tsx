import type { Ref } from "react";
import { Button } from "./Button";
import styles from "./WinBanner.module.css";

interface Props {
  winner: string;
  names: string[];
  scores: number[];
  buttonRef: Ref<HTMLButtonElement>;
  onPlayAgain: () => void;
}

export function WinBanner({ winner, names, scores, buttonRef, onPlayAgain }: Props) {
  return (
    <section className={styles.banner} aria-labelledby="win-title">
      <h2 id="win-title" className={styles.title}>
        {winner} wins!
      </h2>
      <p className={styles.final}>
        Final score:{" "}
        {names.map((n, i) => (
          <span key={i} className={styles.score}>
            {n} {scores[i]}
            {i < names.length - 1 ? ", " : ""}
          </span>
        ))}
      </p>
      <Button ref={buttonRef} onClick={onPlayAgain}>
        Play again
      </Button>
    </section>
  );
}
