import { decksLabel, type Lang } from "../words";
import { Icon } from "./Icon";
import styles from "./DeckChoice.module.css";

const ORDER: Lang[] = ["en", "es", "pt"];
const COMBOS: Lang[][] = [["en"], ["es"], ["pt"], ["en", "es"], ["en", "pt"], ["es", "pt"], ["en", "es", "pt"]];

const key = (langs: readonly Lang[]) =>
  ORDER.filter((l) => langs.includes(l)).join(",");

interface Props {
  id: string;
  label: string;
  /** The player's own decks, or null to use the shared ones. */
  value: readonly Lang[] | null;
  shared: readonly Lang[];
  sharedName: string;
  onChange: (langs: Lang[] | null) => void;
}

export function DeckChoice({ id, label, value, shared, sharedName, onChange }: Props) {
  return (
    <div className={styles.choice}>
      <label htmlFor={id}>
        <Icon name="globe" size="s" /> {label}
      </label>
      <select
        id={id}
        value={value?.length ? key(value) : "shared"}
        onChange={(e) => {
          const v = e.target.value;
          onChange(v === "shared" ? null : (v.split(",") as Lang[]));
        }}
      >
        <option value="shared">
          {sharedName} ({decksLabel(shared)})
        </option>
        {COMBOS.map((c) => (
          <option key={key(c)} value={key(c)}>
            {decksLabel(c)}
          </option>
        ))}
      </select>
    </div>
  );
}
