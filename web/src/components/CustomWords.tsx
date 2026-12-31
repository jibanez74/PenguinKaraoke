import { useActionState, useOptimistic } from "react";
import { useFormStatus } from "react-dom";
import { splitWords } from "../game";
import type { Points } from "../words";
import styles from "./CustomWords.module.css";
import formStyles from "./Form.module.css";
import { Icon } from "./Icon";
import pageStyles from "./Page.module.css";

interface Props {
  words: string[];
  /** Keyed by lowercase word; a missing word isn't rated yet and counts as 2. */
  points: Record<string, Points>;
  judgeAvailable: boolean;
  onAdd: (words: string[]) => Promise<void>;
  onCyclePoints: (word: string) => void;
  onRemove: (word: string) => void;
}

interface AddState {
  message: string;
}

function AddButton({ judgeAvailable }: { judgeAvailable: boolean }) {
  const { pending } = useFormStatus();
  return (
    <button type="submit" className={styles.add} aria-disabled={pending}>
      <Icon name="plus" />
      {pending ? (judgeAvailable ? "Rating…" : "Adding…") : "Add"}
    </button>
  );
}

export function CustomWords({ words, points, judgeAvailable, onAdd, onCyclePoints, onRemove }: Props) {
  // The saved list can update before the action ends, so a word may already be in `current`.
  const [shown, addOptimistic] = useOptimistic(words, (current: string[], added: string[]) => [...current, ...added.filter((w) => !current.includes(w))]);

  const [state, addAction] = useActionState<AddState, FormData>(async (_prev, form) => {
    const entry = form.get("words");
    const known = new Set(words.map((w) => w.toLowerCase()));
    const fresh = [...new Set(splitWords(typeof entry === "string" ? entry : ""))].filter((w) => !known.has(w.toLowerCase()));
    if (!fresh.length) return { message: "Those words are already in your list." };
    addOptimistic(fresh);
    await onAdd(fresh);
    const list = fresh.join(", ");
    return { message: `Added ${list}.` };
  }, { message: "" });

  return (
    <div className={styles.custom}>
      <form action={addAction} className={styles.form} aria-describedby="custom-help">
        <label htmlFor="new-words" className={styles.label}>
          Your own words
        </label>
        <div className={styles.row}>
          <input id="new-words" name="words" type="text" autoComplete="off" placeholder="parachute, mofongo" className={formStyles.input} />
          <AddButton judgeAvailable={judgeAvailable} />
        </div>
      </form>
      <p role="status" className={styles.status}>
        {state.message}
      </p>

      {shown.length > 0 && (
        <ul className={styles.list} role="list" aria-label="Your words and their points">
          {shown.map((w) => {
            const value = points[w.toLowerCase()];
            const pending = !words.includes(w);
            return (
              <li key={w} className={styles.item}>
                <button
                  type="button"
                  className={styles.word}
                  data-points={value ?? 2}
                  disabled={pending}
                  aria-describedby="custom-help"
                  onClick={() => {
                    onCyclePoints(w);
                  }}
                >
                  <span>{w}</span>
                  <b>
                    {pending ? <span aria-hidden="true">…</span> : (value ?? 2)}
                    <span className="visually-hidden">{pending ? " being rated" : ` ${value === 1 ? "point" : "points"}`}</span>
                  </b>
                </button>
                {!pending && (
                  <button
                    type="button"
                    className={styles.remove}
                    aria-label={`Remove ${w}`}
                    onClick={() => {
                      onRemove(w);
                    }}
                  >
                    <Icon name="cross" size="s" />
                  </button>
                )}
              </li>
            );
          })}
        </ul>
      )}

      <p id="custom-help" className={pageStyles.note}>
        Separate words with commas. They're shuffled in with the decks you picked.{" "}
        {judgeAvailable ? "The judge sets each word's points; select a word to change them." : "Select a word to change its points: 1 easy, 2 medium, 3 hard."} Untick every
        deck to play with only your words.
      </p>
    </div>
  );
}
