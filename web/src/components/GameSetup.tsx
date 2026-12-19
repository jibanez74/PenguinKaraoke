import { PLAYERS, playerName, type Settings } from "../game";
import { LANG_NAME, type Lang } from "../words";
import { Button } from "./Button";
import { CustomWords } from "./CustomWords";
import { DeckChoice } from "./DeckChoice";
import { Icon } from "./Icon";
import styles from "./GameSetup.module.css";

interface Props {
  settings: Settings;
  set: <K extends keyof Settings>(key: K, value: Settings[K]) => void;
  judgeAvailable: boolean;
  judgeUsable: boolean;
  micProblem: string;
  customList: string[];
  onAddWords: (words: string[]) => Promise<void>;
  onCyclePoints: (word: string) => void;
  onRemoveWord: (word: string) => void;
  onTestSound: () => void;
}

const LANGS: Lang[] = ["en", "es", "pt"];
const SECONDS = [30, 45, 60, 90, 120];
const TARGETS = [10, 15, 20, 30, 0];

export function GameSetup({ settings, set, judgeAvailable, judgeUsable, micProblem, customList, onAddWords, onCyclePoints, onRemoveWord, onTestSound }: Props) {
  const rename = (i: number, value: string) => {
    const names = [...settings.names] as [string, string];
    names[i] = value;
    set("names", names);
  };

  return (
    <section className={styles.setup} aria-labelledby="setup-title">
      <h2 id="setup-title" className={styles.title}>
        <Icon name="sliders" size="s" />
        Game setup
      </h2>
      <div className={styles.form}>
        <fieldset className={styles.group}>
          <legend>
            <Icon name="players" size="s" /> Players
          </legend>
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
          <legend>
            <Icon name="judge" size="s" /> AI judge
          </legend>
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
          <legend>
            <Icon name="cards" size="s" /> Word decks
          </legend>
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
          <p className={styles.note}>Everyone gets these, unless a player picks their own languages for their turns:</p>
          <div className={styles.pair}>
            {PLAYERS.map((p) => (
              <DeckChoice
                key={p}
                id={`player-decks-${String(p)}`}
                label={`${playerName(settings, p)}'s turns`}
                value={settings.playerLangs[p]}
                shared={settings.langs}
                sharedName="Same as above"
                onChange={(langs) => {
                  const next: Settings["playerLangs"] = [...settings.playerLangs];
                  next[p] = langs;
                  set("playerLangs", next);
                }}
              />
            ))}
          </div>
        </fieldset>

        <div className={styles.pair}>
          <div className={styles.field}>
            <label htmlFor="seconds">
              <Icon name="timer" size="s" /> Time per card
            </label>
            <select id="seconds" value={settings.secs} onChange={(e) => { set("secs", +e.target.value); }}>
              {SECONDS.map((s) => (
                <option key={s} value={s}>
                  {s === 60 ? "1 minute" : s === 120 ? "2 minutes" : `${s} seconds`}
                </option>
              ))}
            </select>
          </div>
          <div className={styles.field}>
            <label htmlFor="target">
              <Icon name="trophy" size="s" /> Play to
            </label>
            <select id="target" value={settings.target} onChange={(e) => { set("target", +e.target.value); }}>
              {TARGETS.map((t) => (
                <option key={t} value={t}>
                  {t ? `${t} points` : "No limit"}
                </option>
              ))}
            </select>
          </div>
        </div>

        <CustomWords
          words={customList}
          points={settings.customPoints}
          judgeAvailable={judgeAvailable}
          onAdd={onAddWords}
          onCyclePoints={onCyclePoints}
          onRemove={onRemoveWord}
        />

        <fieldset className={styles.group}>
          <legend>
            <Icon name="note" size="s" /> Sound
          </legend>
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
            <Button variant="ghost" icon="play" disabled={!settings.sound} onClick={onTestSound}>
              Test
            </Button>
          </div>
        </fieldset>
      </div>
    </section>
  );
}
