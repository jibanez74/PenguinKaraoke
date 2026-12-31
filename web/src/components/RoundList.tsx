import { LANG_NAME, LANG_TAG, type WordLang } from "../words";
import { Icon } from "./Icon";
import styles from "./RoundList.module.css";
import { Score } from "./Score";

interface Item {
  key: string | number | undefined;
  word: string;
  lang: WordLang;
  singer: string;
  /** What else there is to say, starting with a comma. */
  more: string;
  /** Missing if the singer got none. */
  points?: number | undefined;
  /** Shown instead of the points. */
  miss: string;
}

export function RoundList({ rounds }: { rounds: Item[] }) {
  return (
    <ol className={styles.list} role="list" aria-label="Rounds played, newest first">
      {rounds.map((r) => (
        <li key={r.key} className={styles.round}>
          <span>
            <b lang={LANG_TAG[r.lang]}>{r.word}</b>
            <span className={styles.meta}>
              {r.singer}, {LANG_NAME[r.lang]}
              {r.more}
            </span>
          </span>
          <span className={styles.result} data-ok={r.points !== undefined || undefined}>
            <Icon name={r.points === undefined ? "cross" : "check"} size="s" />
            {r.points === undefined ? (
              r.miss
            ) : (
              <>
                +<Score points={r.points} />
              </>
            )}
          </span>
        </li>
      ))}
    </ol>
  );
}
