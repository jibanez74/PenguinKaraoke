import type { Verdict } from "../api";
import { Icon } from "./Icon";
import styles from "./VerdictPanel.module.css";

interface Props {
  verdict: Verdict;
  passed: boolean;
  overruledNote: string;
  /** Language the judge spoke in, as a BCP 47 tag. */
  sayLang: string;
}

export function VerdictPanel({ verdict, passed, overruledNote, sayLang }: Props) {
  const checks = [
    [verdict.sang, "Sang it", "Didn't really sing"],
    [verdict.full_line, "Full line", "Not a full line"],
    [verdict.word_found, "Exact word", "Exact word not heard"],
    [verdict.real_song, "Real song", "Not a song the judge knows"],
    [verdict.lyrics_match, "Right lyrics", "Lyrics not right"],
  ] as const;

  return (
    <section className={styles.panel} data-result={passed ? "pass" : "fail"} aria-labelledby="verdict-title">
      <h2 id="verdict-title" className="visually-hidden">
        The judge's verdict
      </h2>
      <blockquote className={styles.say} lang={sayLang}>
        <p>{verdict.say}</p>
      </blockquote>
      {overruledNote && <p className={styles.overruled}>{overruledNote}</p>}
      <dl className={styles.details}>
        {verdict.song && (
          <>
            <dt>Song</dt>
            <dd>
              {verdict.song}
              {verdict.artist ? `, ${verdict.artist}` : ""}
            </dd>
          </>
        )}
        <dt>Heard</dt>
        <dd>{verdict.heard || "Nothing the judge could make out"}</dd>
      </dl>
      <ul className={styles.checks} role="list" aria-label="What the judge checked">
        {checks.map(([ok, yes, no]) => (
          <li key={yes} data-ok={ok || undefined}>
            <Icon name={ok ? "check" : "cross"} size="s" />
            {ok ? yes : no}
          </li>
        ))}
      </ul>
    </section>
  );
}
