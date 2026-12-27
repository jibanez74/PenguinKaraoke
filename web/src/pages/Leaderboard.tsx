import { useState } from "react";
import { Avatar } from "../components/Avatar";
import { Icon } from "../components/Icon";
import { Page, Panel } from "../components/Page";
import pageStyles from "../components/Page.module.css";
import { BOARDS, passRate, ranked, RECENT_GAMES, result, type Period } from "./leaderboard-data";
import styles from "./Leaderboard.module.css";

const PERIODS: readonly { value: Period; label: string }[] = [
  { value: "month", label: "This month" },
  { value: "all", label: "All time" },
];

const day = new Intl.DateTimeFormat("en", { month: "short", day: "numeric", timeZone: "UTC" });
const plural = (n: number, word: string) => `${String(n)} ${n === 1 ? word : `${word}s`}`;

export function Leaderboard() {
  const [period, setPeriod] = useState<Period>("month");
  const board = BOARDS[period];
  const standings = ranked(board.standings);
  const podium = standings.slice(0, 3);

  return (
    <Page title="Leaderboard · Sing the word" heading="Leaderboard" intro="Who's been carrying the mic. Every finished game counts.">
      <fieldset className={styles.period}>
        <legend className="visually-hidden">Show standings for</legend>
        {PERIODS.map((p) => (
          <label key={p.value} className={styles.option}>
            <input
              type="radio"
              name="period"
              value={p.value}
              checked={period === p.value}
              onChange={() => {
                setPeriod(p.value);
              }}
            />
            {p.label}
          </label>
        ))}
      </fieldset>

      <section aria-labelledby="podium-title">
        <h2 id="podium-title" className="visually-hidden">
          Top three
        </h2>
        <ol className={styles.podium} role="list">
          {podium.map((s, i) => (
            <li key={s.login} className={styles.spot} data-place={i + 1}>
              <Avatar name={s.name} size="m" />
              <span className={styles.spotName}>{s.name}</span>
              <span className={styles.spotStats}>
                {plural(s.wins, "win")}, {s.points} pts
              </span>
              <span className={styles.step}>
                <span className="visually-hidden">Place </span>
                {i + 1}
              </span>
            </li>
          ))}
        </ol>
      </section>

      <Panel title="Standings" icon="trophy">
        <table className={styles.table}>
          <thead>
            <tr>
              <th scope="col">
                <span className="visually-hidden">Place</span>
                <span aria-hidden="true">#</span>
              </th>
              <th scope="col">Player</th>
              <th scope="col">Wins</th>
              <th scope="col">Points</th>
              <th scope="col">Passed</th>
              <th scope="col" className={styles.wide}>
                Games
              </th>
              <th scope="col" className={styles.wide}>
                Best streak
              </th>
            </tr>
          </thead>
          <tbody>
            {standings.map((s, i) => (
              <tr key={s.login}>
                <td className={styles.place}>{i + 1}</td>
                <th scope="row">
                  <span className={styles.player}>
                    <Avatar name={s.name} size="s" />
                    {s.name}
                  </span>
                </th>
                <td>{s.wins}</td>
                <td>{s.points}</td>
                <td>{passRate(s)}</td>
                <td className={styles.wide}>{s.games}</td>
                <td className={styles.wide}>{s.bestStreak}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <p className={pageStyles.note}>Passed: the share of turns the judge passed.</p>
      </Panel>

      <section aria-labelledby="highlights-title">
        <h2 id="highlights-title" className="visually-hidden">
          Highlights
        </h2>
        <ul className={styles.highlights} role="list">
          {board.highlights.map((h) => (
            <li key={h.label} className={`${pageStyles.panel} ${styles.highlight}`}>
              <h3 className={styles.highlightLabel}>
                <Icon name={h.icon} size="s" /> {h.label}
              </h3>
              <p className={styles.highlightValue} lang={h.lang}>
                {h.value}
              </p>
              <p className={pageStyles.note}>{h.detail}</p>
            </li>
          ))}
        </ul>
      </section>

      <Panel title="Recent games" icon="list">
        <ul className={styles.recent} role="list">
          {RECENT_GAMES.map((g) => (
            <li key={g.id} className={styles.game}>
              <span className={styles.gameRoom}>{g.room}</span>
              <time className={styles.gameDate} dateTime={g.date}>
                {day.format(new Date(g.date))}
              </time>
              <span className={styles.gameResult}>{result(g)}</span>
            </li>
          ))}
        </ul>
      </Panel>
    </Page>
  );
}
