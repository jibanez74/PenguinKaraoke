import { useId } from "react";
import { Icon } from "./Icon";
import styles from "./HowToPlay.module.css";
import pageStyles from "./Page.module.css";

const SING_STEP = "Sing at least one full line of a real song with that exact word in it, and get the lyrics right. Any language, any genre, off-key is fine.";

const LOCAL_STEPS = [
  ["Draw a card", "It shows a word and what it's worth: 1 point for easy words, 2 for medium, 3 for hard ones."],
  ["Sing before the buzzer", SING_STEP],
  ["The judge decides", "The AI judge listens, names the song and gives the points. Disagree? Overrule it."],
  ["Take turns", "The mic passes to the other player. First to the target score wins."],
] as const;

const ROOM_STEPS = [
  ["Join a room", "Everyone plays on their own phone, signed in with Tailscale. The host picks the rules and starts the game."],
  ["Get your card", "On your turn you get a word worth 1, 2 or 3 points, depending on how hard it is to find in a song."],
  ["Sing before the buzzer", SING_STEP],
  ["The judge's word is final", "The AI judge listens and everyone hears the verdict. The turn passes around the room until someone reaches the target score."],
] as const;

export function HowToPlay({ mode = "local", title = "How to play" }: { mode?: "local" | "rooms"; title?: string }) {
  const steps = mode === "rooms" ? ROOM_STEPS : LOCAL_STEPS;
  const id = useId();
  return (
    <section className={styles.how} aria-labelledby={id}>
      <h2 id={id} className={pageStyles.h2}>
        <Icon name={mode === "rooms" ? "players" : "help"} size="s" />
        {title}
      </h2>
      <ol className={styles.steps} role="list">
        {steps.map(([step, text], i) => (
          <li key={step} className={styles.step}>
            <span className={styles.number} aria-hidden="true">
              {i + 1}
            </span>
            <span>
              <b className={styles.stepTitle}>{step}</b>
              <span className={styles.text}>{text}</span>
            </span>
          </li>
        ))}
      </ol>
      <p className={styles.tip}>
        One free new word per turn if you're stuck. Words come in English, Spanish and Portuguese{mode === "local" ? ", and you can add your own" : ""}.
      </p>
    </section>
  );
}
