import { useEffect, useId, useRef, type ReactNode } from "react";
import { linkTo } from "../router";
import buttonStyles from "./Button.module.css";
import { Icon, type IconName } from "./Icon";
import styles from "./ErrorState.module.css";

const NO_ACTIONS: readonly Action[] = [];

interface Action {
  label: string;
  icon: IconName;
  /** A page in the app, or a function (Reload, Try again). */
  to: string | (() => void);
}

interface Props {
  /** The word on the card: decorative, the heading says what happened. */
  word: string;
  title: string;
  children: ReactNode;
  /** HTTP-style code shown in small print, for whoever reports the problem. */
  code?: number;
  /** The first is the main one. */
  actions?: readonly Action[];
  /** Move focus to the heading (when this replaces a page that had focus). */
  focus?: boolean;
  /** A panel inside another page: an h2, and a smaller card beside the text. */
  compact?: boolean;
}

/**
 * What every error screen looks like: a face-down card from the deck with a
 * word on it, then what happened and what to do next.
 */
export function ErrorState({ word, title, children, code, actions = NO_ACTIONS, focus = false, compact = false }: Props) {
  const headingRef = useRef<HTMLHeadingElement>(null);
  const id = useId();
  const Heading = compact ? "h2" : "h1";
  useEffect(() => {
    if (focus) headingRef.current?.focus();
  }, [focus]);

  return (
    <section className={styles.state} data-compact={compact || undefined} aria-labelledby={id}>
      <div className={styles.card} aria-hidden="true">
        <span className={styles.word} data-long={word.length > 7 || undefined}>
          {word}
        </span>
      </div>
      <div className={styles.text}>
        <Heading id={id} ref={headingRef} className={styles.title} tabIndex={-1}>
          {title}
        </Heading>
        <div className={styles.message}>{children}</div>
        {actions.length > 0 && (
        <div className={styles.actions}>
          {actions.map((a, i) => {
            const look = [buttonStyles.button, i === 0 ? buttonStyles.primary : buttonStyles.ghost].join(" ");
            const content = (
              <>
                <Icon name={a.icon} /> {a.label}
              </>
            );
            return typeof a.to === "string" ? (
              <a key={a.label} className={look} {...linkTo(a.to)}>
                {content}
              </a>
            ) : (
              <button key={a.label} type="button" className={look} onClick={a.to}>
                {content}
              </button>
            );
          })}
        </div>
        )}
        {code !== undefined && <p className={styles.code}>Error {code}</p>}
      </div>
    </section>
  );
}
