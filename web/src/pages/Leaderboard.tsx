import { useEffect, useState } from "react";
import { Avatar } from "../components/Avatar";
import { ErrorState } from "../components/ErrorState";
import { Icon } from "../components/Icon";
import { Page, Panel } from "../components/Page";
import pageStyles from "../components/Page.module.css";
import { refreshMe, useMe } from "../multi/me";
import { fetchLeaderboard, highlightCards, passRate, plural, ranked, result, shortDate, type LeaderboardData, type Period } from "./leaderboard-data";
import styles from "./Leaderboard.module.css";

const PERIODS: readonly { value: Period; label: string }[] = [
  { value: "month", label: "This month" },
  { value: "all", label: "All time" },
];

const LOADING = { data: null, error: "" };

/** The leaderboard for a signed-in player; null data and no error while it loads. */
function useLeaderboard(signedIn: boolean) {
  const [state, setState] = useState<{ data: LeaderboardData | null; error: string }>(LOADING);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!signedIn) return;
    let stale = false;
    fetchLeaderboard().then(
      (data) => {
        if (!stale) setState({ data, error: "" });
      },
      (e: unknown) => {
        if (!stale) setState({ data: null, error: e instanceof Error ? e.message : "Something went wrong" });
      },
    );
    return () => {
      stale = true;
    };
  }, [signedIn, attempt]);
  return {
    ...state,
    retry: () => {
      setState(LOADING);
      setAttempt((n) => n + 1);
    },
  };
}

export function Leaderboard() {
  const { user, unreachable } = useMe();
  const { data, error, retry } = useLeaderboard(!!user);
  return (
    <Page title="Leaderboard · Sing the word" heading="Leaderboard" intro="Who's been carrying the mic. Every finished room game counts.">
      {user === null && !unreachable ? (
        <ErrorState compact word="Backstage" title="Sign in with Tailscale" code={401} actions={[{ label: "Play on one phone", icon: "cards", to: "/local" }]}>
          <p>The leaderboard is for the people who play here. Open the game at its Tailscale address (the one that ends in .ts.net) on a device signed in to your tailnet.</p>
        </ErrorState>
      ) : user === null || error ? (
        <ErrorState compact word="Offline" title="Can't load the leaderboard" actions={[{ label: "Try again", icon: "restart", to: user ? retry : () => void refreshMe() }]}>
          <p>{error || "The game server didn't answer, so check that you're online and that Tailscale is on."}</p>
        </ErrorState>
      ) : !data ? (
        <p role="status" className={pageStyles.note}>
          Loading the leaderboard…
        </p>
      ) : data.recent.length === 0 ? (
        <ErrorState compact word="Encore" title="No finished games yet" actions={[{ label: "Play with friends", icon: "players", to: "/rooms" }]}>
          <p>Finish a game in a room and it shows up here.</p>
        </ErrorState>
      ) : (
        <Boards data={data} />
      )}
    </Page>
  );
}

function Boards({ data }: { data: LeaderboardData }) {
  const [period, setPeriod] = useState<Period>("month");
  const board = data[period];
  const standings = ranked(board.standings);
  const podium = standings.slice(0, 3);

  return (
    <>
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

      {standings.length === 0 && <p className={pageStyles.note}>No finished games this month yet. All time has the earlier ones.</p>}

      {standings.length > 0 && (
        <>
          <section aria-labelledby="podium-title">
            <h2 id="podium-title" className="visually-hidden">
              Top three
            </h2>
            <ol className={styles.podium} role="list">
              {podium.map((s, i) => (
                <li key={s.id} className={styles.spot} data-place={i + 1}>
                  <Avatar name={s.name} picture={s.picture} size="m" />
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
                  <tr key={s.id}>
                    <td className={styles.place}>{i + 1}</td>
                    <th scope="row">
                      <span className={styles.player}>
                        <Avatar name={s.name} picture={s.picture} size="s" />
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
            <p className={pageStyles.note}>Passed: the share of turns sung that got the points.</p>
          </Panel>

          <section aria-labelledby="highlights-title">
            <h2 id="highlights-title" className="visually-hidden">
              Highlights
            </h2>
            <ul className={styles.highlights} role="list">
              {highlightCards(board.highlights).map((h) => (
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
        </>
      )}

      <Panel title="Recent games" icon="list">
        <ul className={styles.recent} role="list">
          {data.recent.map((g) => (
            <li key={g.id} className={styles.game}>
              <span className={styles.gameRoom}>{g.room}</span>
              <time className={styles.gameDate} dateTime={new Date(g.ended).toISOString()}>
                {shortDate(g.ended)}
              </time>
              <span className={styles.gameResult}>{result(g)}</span>
            </li>
          ))}
        </ul>
      </Panel>
    </>
  );
}
