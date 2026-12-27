import type { ReactNode } from "react";
import logoUrl from "../assets/logo.svg";
import { useMe } from "../multi/me";
import { linkTo, usePath } from "../router";
import { Avatar } from "./Avatar";
import { Icon, type IconName } from "./Icon";
import { SoundToggle } from "./SoundToggle";
import styles from "./SiteHeader.module.css";

const NAV: readonly { path: string; label: string; icon: IconName }[] = [
  { path: "/", label: "Home", icon: "home" },
  { path: "/rooms", label: "Rooms", icon: "players" },
  { path: "/leaderboard", label: "Leaderboard", icon: "trophy" },
  { path: "/about", label: "About", icon: "help" },
];

function Me() {
  const { user } = useMe();
  if (user === undefined) return <span className={styles.mePending} aria-hidden="true" />;
  if (!user) return null;
  return (
    <span className={styles.me}>
      <Avatar name={user.name} picture={user.picture} size="s" />
      <span className={styles.meName}>
        <span className="visually-hidden">Signed in as </span>
        {user.name}
      </span>
    </span>
  );
}

/** Pages put their own <h1> below it. Game screens leave the menu out (nav={false}), so nothing covers the controls. */
export function SiteHeader({ nav = true, children }: { nav?: boolean; children?: ReactNode }) {
  const path = usePath().replace(/(.)\/$/, "$1");
  return (
    <header className={styles.bar}>
      <a className={styles.brand} {...linkTo("/")}>
        <img src={logoUrl} alt="" width={44} height={44} />
        <span>Sing the word</span>
      </a>
      {nav && (
        <nav className={styles.nav} aria-label="Main">
          <ul className={styles.links} role="list">
            {NAV.map((item) => (
              <li key={item.path}>
                <a className={styles.link} {...linkTo(item.path)} aria-current={path === item.path ? "page" : undefined}>
                  <span className={styles.linkIcon}>
                    <Icon name={item.icon} size="s" />
                  </span>
                  {item.label}
                </a>
              </li>
            ))}
          </ul>
        </nav>
      )}
      <div className={styles.extras}>
        <Me />
        {children}
        <SoundToggle />
      </div>
    </header>
  );
}
