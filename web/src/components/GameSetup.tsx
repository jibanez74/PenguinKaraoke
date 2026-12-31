import { PLAYERS, playerName, type Settings } from "../game";
import { JUDGE_LANGS, TARGETS, TIMES } from "../rules";
import { Button } from "./Button";
import { CustomWords } from "./CustomWords";
import { DeckChoice } from "./DeckChoice";
import { Chip, DeckChips, Group, SelectField } from "./Form";
import formStyles from "./Form.module.css";
import styles from "./GameSetup.module.css";
import { Icon } from "./Icon";
import pageStyles from "./Page.module.css";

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

export function GameSetup({ settings, set, judgeAvailable, judgeUsable, micProblem, customList, onAddWords, onCyclePoints, onRemoveWord, onTestSound }: Props) {
  const rename = (i: number, value: string) => {
    const names = [...settings.names] as [string, string];
    names[i] = value;
    set("names", names);
  };

  return (
    <section className={styles.setup} aria-labelledby="setup-title">
      <h2 id="setup-title" className={pageStyles.h2}>
        <Icon name="sliders" size="s" />
        Game setup
      </h2>
      <div className={styles.form}>
        <Group title="Players" icon="players">
          <div className={formStyles.pair}>
            {[0, 1].map((i) => (
              <div key={i} className={formStyles.field}>
                <label htmlFor={`player-${i}`}>Player {i + 1}</label>
                <input id={`player-${i}`} className={formStyles.input} type="text" maxLength={20} autoComplete="off" value={settings.names[i]} onChange={(e) => { rename(i, e.target.value); }} />
              </div>
            ))}
          </div>
        </Group>

        <Group title="AI judge" icon="judge" describedBy={!judgeAvailable || micProblem ? "judge-note" : undefined}>
          <div className={formStyles.chips}>
            <Chip label="Judge listens and rules" checked={settings.aiJudge} disabled={!judgeAvailable} onChange={(on) => { set("aiJudge", on); }} />
            <Chip label="Judge speaks" checked={settings.voice} disabled={!judgeUsable} onChange={(on) => { set("voice", on); }} />
          </div>
          <div className={formStyles.pair}>
            <SelectField id="judge-lang" label="Judge speaks in" value={settings.judgeLang} options={JUDGE_LANGS} disabled={!judgeUsable} onChange={(lang) => { set("judgeLang", lang); }} />
          </div>
          {(!judgeAvailable || micProblem) && (
            <p id="judge-note" className={pageStyles.note}>
              {!judgeAvailable ? "The judge is off: start the server with an OpenAI API key to turn it on." : micProblem}
            </p>
          )}
        </Group>

        <Group title="Word decks" icon="cards">
          <DeckChips langs={settings.langs} onToggle={(l, on) => { set("langs", on ? [...settings.langs, l] : settings.langs.filter((x) => x !== l)); }} />
          <p className={pageStyles.note}>Everyone gets these, unless a player picks their own languages for their turns:</p>
          <div className={formStyles.pair}>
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
        </Group>

        <div className={formStyles.pair}>
          <SelectField id="seconds" label="Time per card" icon="timer" value={settings.secs} options={TIMES} onChange={(secs) => { set("secs", secs); }} />
          <SelectField id="target" label="Play to" icon="trophy" value={settings.target} options={TARGETS} onChange={(target) => { set("target", target); }} />
        </div>

        <CustomWords
          words={customList}
          points={settings.customPoints}
          judgeAvailable={judgeAvailable}
          onAdd={onAddWords}
          onCyclePoints={onCyclePoints}
          onRemove={onRemoveWord}
        />

        <Group title="Sound" icon="note">
          <div className={formStyles.chips}>
            <Chip label="Sound effects" checked={settings.sound} onChange={(on) => { set("sound", on); }} />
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
        </Group>
      </div>
    </section>
  );
}
