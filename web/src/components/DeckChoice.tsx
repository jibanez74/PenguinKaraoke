import { decksLabel, LANGS, type Lang } from "../words";
import { SelectField } from "./Form";

const COMBOS: Lang[][] = [["en"], ["es"], ["pt"], ["en", "es"], ["en", "pt"], ["es", "pt"], ["en", "es", "pt"]];

const key = (langs: readonly Lang[]) =>
  LANGS.filter((l) => langs.includes(l)).join(",");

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
    <SelectField
      id={id}
      label={label}
      icon="globe"
      value={value?.length ? key(value) : "shared"}
      options={[{ value: "shared", label: `${sharedName} (${decksLabel(shared)})` }, ...COMBOS.map((c) => ({ value: key(c), label: decksLabel(c) }))]}
      onChange={(v) => { onChange(v === "shared" ? null : (v.split(",") as Lang[])); }}
    />
  );
}
