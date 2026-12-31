import type { ReactNode } from "react";
import { LANG_NAME, LANG_TAG, LANGS, type Lang } from "../words";
import styles from "./Form.module.css";
import { Icon, type IconName } from "./Icon";

interface GroupProps {
  title: string;
  icon: IconName;
  describedBy?: string | undefined;
  children: ReactNode;
}

export function Group({ title, icon, describedBy, children }: GroupProps) {
  return (
    <fieldset className={styles.group} aria-describedby={describedBy}>
      <legend>
        <Icon name={icon} size="s" /> {title}
      </legend>
      {children}
    </fieldset>
  );
}

interface ChipProps {
  label: string;
  lang?: string;
  checked: boolean;
  disabled?: boolean;
  onChange: (checked: boolean) => void;
}

export function Chip({ label, lang, checked, disabled, onChange }: ChipProps) {
  return (
    <label className={styles.chip} lang={lang}>
      <input type="checkbox" checked={checked} disabled={disabled} onChange={(e) => { onChange(e.target.checked); }} />
      {label}
    </label>
  );
}

/** Which word decks to play with. */
export function DeckChips({ langs, onToggle }: { langs: readonly Lang[]; onToggle: (lang: Lang, on: boolean) => void }) {
  return (
    <div className={styles.chips}>
      {LANGS.map((l) => (
        <Chip key={l} label={LANG_NAME[l]} lang={LANG_TAG[l]} checked={langs.includes(l)} onChange={(on) => { onToggle(l, on); }} />
      ))}
    </div>
  );
}

interface SelectProps<T extends string | number> {
  id: string;
  label: string;
  icon?: IconName;
  value: T;
  options: readonly { value: T; label: string; lang?: string }[];
  disabled?: boolean;
  onChange: (value: T) => void;
}

export function SelectField<T extends string | number>({ id, label, icon, value, options, disabled, onChange }: SelectProps<T>) {
  return (
    <div className={styles.field}>
      <label htmlFor={id}>
        {icon && <Icon name={icon} size="s" />} {label}
      </label>
      <select
        id={id}
        className={styles.input}
        value={value}
        disabled={disabled}
        onChange={(e) => {
          const picked = options[e.target.selectedIndex];
          if (picked) onChange(picked.value);
        }}
      >
        {options.map((o) => (
          <option key={o.value} value={o.value} lang={o.lang}>
            {o.label}
          </option>
        ))}
      </select>
    </div>
  );
}
