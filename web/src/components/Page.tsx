import { useId, type ReactNode, type Ref } from "react";
import { Announcer } from "./Announcer";
import { Icon, type IconName } from "./Icon";
import styles from "./Page.module.css";
import { SiteHeader } from "./SiteHeader";

interface PageProps {
  title: string;
  /** Leave it out to put your own <h1> in the page. */
  heading?: string;
  intro?: string;
  /** Off for game screens, which also sit a little tighter. */
  nav?: boolean;
  children: ReactNode;
}

export function Page({ title, heading, intro, nav = true, children }: PageProps) {
  return (
    <div className={styles.page}>
      <title>{title}</title>
      <SiteHeader nav={nav} />
      <main className={styles.main} data-game={!nav || undefined}>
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
  /** Set it to move the focus to the heading. */
  headingRef?: Ref<HTMLHeadingElement>;
  children: ReactNode;
}

export function Panel({ title, icon, className, busy, headingRef, children }: PanelProps) {
  const id = useId();
  return (
    <section className={className ? `${styles.panel} ${className}` : styles.panel} aria-labelledby={id} aria-busy={busy}>
      <h2 id={id} ref={headingRef} tabIndex={headingRef ? -1 : undefined} className={styles.h2}>
        <Icon name={icon} size="s" /> {title}
      </h2>
      {children}
    </section>
  );
}

