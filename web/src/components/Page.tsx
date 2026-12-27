import { useId, type ReactNode } from "react";
import { Announcer } from "./Announcer";
import { Icon, type IconName } from "./Icon";
import styles from "./Page.module.css";
import { SiteHeader } from "./SiteHeader";

interface PageProps {
  title: string;
  /** Leave it out to put your own <h1> in the page. */
  heading?: string;
  intro?: string;
  children: ReactNode;
}

export function Page({ title, heading, intro, children }: PageProps) {
  return (
    <div className={styles.page}>
      <title>{title}</title>
      <SiteHeader />
      <main className={styles.main}>
        {heading && (
          <div className={styles.hero}>
            <h1 className={styles.title}>{heading}</h1>
            {intro !== undefined && <p className={styles.intro}>{intro}</p>}
          </div>
        )}
        {children}
      </main>
      <Announcer />
    </div>
  );
}

interface PanelProps {
  title: string;
  icon: IconName;
  className?: string;
  busy?: boolean;
  children: ReactNode;
}

export function Panel({ title, icon, className, busy, children }: PanelProps) {
  const id = useId();
  return (
    <section className={className ? `${styles.panel} ${className}` : styles.panel} aria-labelledby={id} aria-busy={busy}>
      <h2 id={id} className={styles.h2}>
        <Icon name={icon} size="s" /> {title}
      </h2>
      {children}
    </section>
  );
}

