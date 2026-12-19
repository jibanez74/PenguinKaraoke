import { customValue, type Settings } from "../game";
import { LANG_NAME, type Lang } from "../words";
import { Button } from "./Button";
import styles from "./GameSetup.module.css";

interface Props {
  settings: Settings;
  set: <K extends keyof Settings>(key: K, value: Settings[K]) => void;
  judgeAvailable: boolean;
  judgeUsable: boolean;
  micProblem: string;
  customList: string[];
  rating: boolean;
  onCyclePoints: (word: string) => void;
  onTestSound: () => void;
}

const LANGS: Lang[] = ["en", "es", "pt"];
const SECONDS = [30, 45, 60, 90, 120];
const TARGETS = [10, 15, 20, 30, 0];

export function GameSetup({ settings, set, judgeAvailable, judgeUsable, micProblem, customList, rating, onCyclePoints, onTestSound }: Props) {
  const rename = (i: number, value: string) => {
    const names = [...settings.names] as [string, string];
    names[i] = value;
    set("names", names);
  };

  return (
    <section className={styles.setup} aria-labelledby="setup-title">
      <h2 id="setup-title" className={styles.title}>
        Game setup
      </h2>
      <form className={styles.form} onSubmit={(e) => { e.preventDefault(); }}>
        <fieldset className={styles.group}>
          <legend>Players</legend>
          <div className={styles.pair}>
            {[0, 1].map((i) => (
              <div key={i} className={styles.field}>
                <label htmlFor={`player-${i}`}>Player {i + 1}</label>
                <input id={`player-${i}`} type="text" maxLength={20} autoComplete="off" value={settings.names[i]} onChange={(e) => { rename(i, e.target.value); }} />
              </div>
            ))}
          </div>
        </fieldset>

        <fieldset className={styles.group} aria-describedby={!judgeAvailable || micProblem ? "judge-note" : undefined}>
          <legend>AI judge</legend>
          <div className={styles.chips}>
            <label className={styles.chip}>
              <input type="checkbox" checked={settings.aiJudge} disabled={!judgeAvailable} onChange={(e) => { set("aiJudge", e.target.checked); }} />
              Judge listens and rules
            </label>
            <label className={styles.chip}>
              <input type="checkbox" checked={settings.voice} disabled={!judgeUsable} onChange={(e) => { set("voice", e.target.checked); }} />
              Judge speaks
            </label>
          </div>
          <div className={styles.pair}>
            <div className={styles.field}>
              <label htmlFor="judge-lang">Judge speaks in</label>
              <select id="judge-lang" value={settings.judgeLang} disabled={!judgeUsable} onChange={(e) => { set("judgeLang", e.target.value as Lang); }}>
                {LANGS.map((l) => (
                  <option key={l} value={l} lang={l === "pt" ? "pt-BR" : l}>
                    {LANG_NAME[l]}
                  </option>
                ))}
              </select>
            </div>
          </div>
          {(!judgeAvailable || micProblem) && (
            <p id="judge-note" className={styles.note}>
              {!judgeAvailable ? "The judge is off: start the server with an OpenAI API key to turn it on." : micProblem}
            </p>
          )}
        </fieldset>

        <fieldset className={styles.group}>
          <legend>Word decks</legend>
          <div className={styles.chips}>
            {LANGS.map((l) => (
              <label key={l} className={styles.chip} lang={l === "pt" ? "pt-BR" : l}>
                <input
                  type="checkbox"
                  checked={settings.langs.includes(l)}
                  onChange={(e) => { set("langs", e.target.checked ? [...settings.langs, l] : settings.langs.filter((x) => x !== l)); }}
                />
                {LANG_NAME[l]}
              </label>
            ))}
          </div>
        </fieldset>

        <div className={styles.pair}>
          <div className={styles.field}>
            <label htmlFor="seconds">Time per card</label>
            <select id="seconds" value={settings.secs} onChange={(e) => { set("secs", +e.target.value); }}>
              {SECONDS.map((s) => (
                <option key={s} value={s}>
                  {s === 60 ? "1 minute" : s === 120 ? "2 minutes" : `${s} seconds`}
                </option>
              ))}
            </select>
          </div>
          <div className={styles.field}>
            <label htmlFor="target">Play to</label>
            <select id="target" value={settings.target} onChange={(e) => { set("target", +e.target.value); }}>
              {TARGETS.map((t) => (
                <option key={t} value={t}>
                  {t ? `${t} points` : "No limit"}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className={styles.field}>
          <label htmlFor="custom">Your own words</label>
          <textarea id="custom" className={styles.textarea} placeholder="One per line or separated by commas" aria-describedby="custom-help" value={settings.custom} onChange={(e) => { set("custom", e.target.value); }} />
          {customList.length > 0 && (
            <ul className={styles.mine} role="list" aria-label="Your words and their points" aria-busy={rating}>
              {customList.map((w) => {
                const known = settings.customPoints[w.toLowerCase()];
                const value = known ?? (rating ? null : customValue(settings, w));
                return (
                  <li key={w}>
                    <button type="button" className={styles.wordChip} data-points={value ?? undefined} aria-describedby="custom-help" onClick={() => { onCyclePoints(w); }}>
                      <span>{w}</span>
                      <b>
                        {value ?? <span aria-hidden="true">…</span>}
                        <span className="visually-hidden">{value ? ` ${value === 1 ? "point" : "points"}` : " rating"}</span>
                      </b>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
          <p id="custom-help" className={styles.note}>
            Shuffled in with the decks you picked.{" "}
            {judgeAvailable ? "The judge sets each word's points; select a word to change them." : "Select a word to change its points: 1 easy, 2 medium, 3 hard."} Untick every deck to play with only your words.
          </p>
        </div>

        <fieldset className={styles.group}>
          <legend>Sound</legend>
          <div className={styles.chips}>
            <label className={styles.chip}>
              <input type="checkbox" checked={settings.sound} onChange={(e) => { set("sound", e.target.checked); }} />
              Sound effects
            </label>
          </div>
          <div className={styles.volume}>
            <label htmlFor="volume">Volume</label>
            <input
              id="volume"
              type="range"
              min={0}
              max={1}
              step={0.05}
              value={settings.volume}
              disabled={!settings.sound}
              aria-valuetext={`${Math.round(settings.volume * 100)} percent`}
              onChange={(e) => { set("volume", +e.target.value); }}
            />
            <Button variant="ghost" disabled={!settings.sound} onClick={onTestSound}>
              Test
            </Button>
          </div>
        </fieldset>
      </form>
    </section>
  );
}
