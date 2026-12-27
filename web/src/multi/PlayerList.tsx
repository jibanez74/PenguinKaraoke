import { Avatar } from "../components/Avatar";
import { Icon } from "../components/Icon";
import { decksLabel } from "../words";
import type { PlayerView } from "./api";
import styles from "./Room.module.css";

interface Props {
  players: PlayerView[];
  host: string;
  me: string;
  singing?: string;
  showScores: boolean;
  /** Leave it out when a heading right above already names the list. */
  label?: string;
}

export function PlayerList({ players, host, me, singing, showScores, label }: Props) {
  return (
    <ol className={styles.players} role="list" aria-label={label}>
      {players.map((p) => {
        const on = p.login === singing;
        return (
          <li key={p.login} className={styles.player} data-active={on || undefined} data-offline={!p.online || undefined} aria-current={on ? "true" : undefined}>
            <Avatar name={p.name} picture={p.picture} />
            <span className={styles.who}>
              <span className={styles.name}>
                {p.name}
                {p.login === me && (
                  <span className={styles.tag}>
                    <span className="visually-hidden">, </span>you
                  </span>
                )}
                {p.login === host && (
                  <span className={styles.tag}>
                    <span className="visually-hidden">, </span>host
                  </span>
                )}
              </span>
              <span className={styles.state}>
                <span className="visually-hidden">. </span>
                {on ? (
                  <>
                    <Icon name="mic" size="s" /> Singing now
                  </>
                ) : p.online ? (
                  "Here"
                ) : (
                  "Offline"
                )}
                {p.langs?.length ? `, words: ${decksLabel(p.langs)}` : ""}
              </span>
            </span>
            {showScores && (
              <span className={styles.score}>
                {p.score}
                <span className="visually-hidden"> {p.score === 1 ? "point" : "points"}</span>
              </span>
            )}
          </li>
        );
      })}
    </ol>
  );
}
