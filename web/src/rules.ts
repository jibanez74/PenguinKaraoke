// The rules a game can have, the same in rooms (internal/rooms/settings.go) and on one device.
import { plural, ptsLabel, secsLabel } from "./format";
import { LANG_NAME, LANG_TAG, LANGS } from "./words";

export const timeLabel = (secs: number) => (secs % 60 === 0 ? plural(secs / 60, "minute") : secsLabel(secs));
export const targetLabel = (target: number) => (target ? ptsLabel(target) : "No limit");

const options = (values: number[], label: (n: number) => string) => values.map((value) => ({ value, label: label(value) }));

/** Seconds per card. */
export const TIMES = options([30, 45, 60, 90, 120], timeLabel);
/** Points to win; 0 is no limit. */
export const TARGETS = options([10, 15, 20, 30, 0], targetLabel);
/** Languages the judge speaks. */
export const JUDGE_LANGS = LANGS.map((value) => ({ value, label: LANG_NAME[value], lang: LANG_TAG[value] }));
