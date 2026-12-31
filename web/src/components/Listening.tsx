import styles from "./Listening.module.css";

/** Bars that bounce while the judge listens. */
export function Listening() {
  return (
    <div className={styles.listening} aria-hidden="true">
      <i />
      <i />
      <i />
      <i />
      <i />
    </div>
  );
}
