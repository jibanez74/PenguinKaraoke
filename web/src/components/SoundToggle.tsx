import { settingsStore } from "../game";
import { usePersistentState } from "../store";
import { Icon } from "./Icon";
import styles from "./SoundToggle.module.css";

/** Sound effects and the judge's voice, on or off, for this device. */
export function SoundToggle() {
  const [settings, setSettings] = usePersistentState(settingsStore);
  const on = settings.sound;
  return (
    <button
      type="button"
      className={styles.toggle}
      aria-pressed={on}
      onClick={() => {
        setSettings((s) => ({ ...s, sound: !s.sound, voice: !s.sound }));
      }}
    >
      <Icon name={on ? "speaker" : "cross"} />
      Sound
    </button>
  );
}
