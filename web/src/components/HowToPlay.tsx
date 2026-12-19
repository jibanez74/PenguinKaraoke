import { Icon } from "./Icon";
import styles from "./HowToPlay.module.css";

const STEPS = [
  ["Draw a card", "It shows a word and what it's worth: 1 point for easy words, 2 for medium, 3 for hard ones."],
  ["Sing before the buzzer", "Sing at least one line of a real song with that word in it. Any language, any genre, off-key is fine."],
  ["The judge decides", "The AI judge listens, names the song and gives the points. Disagree? Overrule it."],
  ["Take turns", "The mic passes to the other player. First to the target score wins."],
] as const;

export function HowToPlay() {
  return (
    <section className={styles.how} aria-labelledby="how-title">
      <h2 id="how-title" className={styles.title}>
        <Icon name="help" size="s" />
        How to play
      </h2>
      <ol className={styles.steps} role="list">
        {STEPS.map(([title, text], i) => (
          <li key={title} className={styles.step}>
            <span className={styles.number} aria-hidden="true">
              {i + 1}
            </span>
            <span>
              <b className={styles.stepTitle}>{title}</b>
              <span className={styles.text}>{text}</span>
            </span>
          </li>
        ))}
      </ol>
      <p className={styles.tip}>One free new word per turn if you're stuck. Words come in English, Spanish and Portuguese, and you can add your own.</p>
    </section>
  );
}
