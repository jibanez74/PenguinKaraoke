/** "1 point", "3 points". */
export const plural = (n: number, word: string) => `${String(n)} ${n === 1 ? word : `${word}s`}`;
export const ptsLabel = (n: number) => plural(n, "point");
export const secsLabel = (n: number) => plural(n, "second");

/** What to tell the player: the error's own message, or `fallback` when it has none. */
export const errorText = (e: unknown, fallback = "Something went wrong") => (e instanceof Error ? e.message : fallback);
