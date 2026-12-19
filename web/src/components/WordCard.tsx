import { LANG_NAME, LANG_TAG, type Points, type WordLang } from "../words";
import { Icon } from "./Icon";
import styles from "./WordCard.module.css";

interface Props {
  faceUp: boolean;
  shuffling: boolean;
  word: string;
  lang: WordLang;
  pts: Points;
  /** Seconds left, shown while the timer matters; null hides the clock. */
  secondsLeft: number | null;
  /** Fraction of the time left, 0 to 1; null hides the time bar. */
  timeFraction: number | null;
  recording: "on" | "paused" | null;
  stamp: string;
  result: "pass" | "fail" | null;
  /** Pointer shortcut: tapping the face-down card draws. The Draw button is the accessible control. */
  onBackClick: () => void;
}

const graphemes = new Intl.Segmenter(undefined, { granularity: "grapheme" });
/** Visible characters, so "ñ", accented letters and emoji count as one. */
const countGraphemes = (s: string) => Array.from(graphemes.segment(s)).length;

/** Word size steps by length; the card is a size container so sizes scale with it. */
function sizeStep(word: string): string {
  const n = countGraphemes(word);
  if (n <= 7) return "xs";
  if (n <= 9) return "s";
  if (n <= 11) return "m";
  if (n <= 14) return "l";
  if (n <= 18) return "xl";
  return "xxl";
}

const clock = (s: number) => (s >= 60 ? `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}` : String(s));

export function WordCard(p: Props) {
  const pointsWord = p.pts === 1 ? "point" : "points";
  return (
    <section className={styles.wrap} aria-labelledby="card-title">
      <h2 id="card-title" className="visually-hidden">
        Current card
      </h2>
      <div className={styles.card} data-up={p.faceUp || undefined}>
        <div className={styles.back} aria-hidden="true" inert={p.faceUp} onClick={p.onBackClick}>
          <span className={styles.backLabel}>Tap to draw</span>
        </div>

        <div className={styles.front} aria-hidden={!p.faceUp} inert={!p.faceUp} data-result={p.result ?? undefined}>
          <div className={styles.top}>
            <p className={styles.points} data-points={p.shuffling ? undefined : p.pts} data-spin={p.shuffling || undefined}>
              {p.shuffling ? (
                <>
                  <b aria-hidden="true">?</b>
                  <span>Picking</span>
                </>
              ) : (
                <>
                  <b>{p.pts}</b>
                  <span>{pointsWord}</span>
                </>
              )}
            </p>
            {p.secondsLeft !== null && (
              <p className={styles.clock}>
                <Icon name="timer" size="s" className={styles.clockIcon} />
                <span className="visually-hidden">Time left: </span>
                {clock(p.secondsLeft)}
                <span className="visually-hidden"> seconds</span>
              </p>
            )}
          </div>

          <p className={styles.word} data-size={sizeStep(p.word)} data-shuffling={p.shuffling || undefined} lang={p.shuffling ? undefined : LANG_TAG[p.lang]}>
            {p.word}
          </p>

          <p className={styles.tags}>
            <span className={styles.lang}>
              <Icon name={p.lang === "me" ? "note" : "globe"} size="s" />
              {LANG_NAME[p.lang]}
            </span>
            {p.recording && (
              <span className={styles.rec} data-paused={p.recording === "paused" || undefined}>
                <Icon name={p.recording === "paused" ? "pause" : "mic"} size="s" className={styles.recIcon} />
                {p.recording === "paused" ? "Recording paused" : "Recording"}
              </span>
            )}
          </p>

          {p.stamp && <p className={styles.stamp}>{p.stamp}</p>}

          {p.timeFraction !== null ? (
            <progress className={styles.progress} max={1} value={p.timeFraction} aria-label="Time left" />
          ) : (
            <div className={styles.progressSpacer} aria-hidden="true" />
          )}
        </div>
      </div>
    </section>
  );
}
