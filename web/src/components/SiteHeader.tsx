import type { ReactNode } from "react";
import logoUrl from "../assets/logo.svg";
import { linkTo } from "../router";
import styles from "./SiteHeader.module.css";

/** Logo bar shared by the dashboard and rooms. Pages put their own <h1> below it. */
export function SiteHeader({ children }: { children?: ReactNode }) {
  return (
    <header className={styles.bar}>
      <a className={styles.brand} {...linkTo("/")}>
        <img src={logoUrl} alt="" width={44} height={44} />
        <span>Sing the word</span>
      </a>
      {children !== undefined && <div className={styles.extras}>{children}</div>}
    </header>
  );
}
