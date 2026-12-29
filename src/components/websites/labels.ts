// Small texts of the Websites screens. No React, so Jest tests them directly.

/** A file's date. Without a time zone: the reader's own. */
export const savedOn = (iso: string, timeZone?: string) =>
  new Date(iso).toLocaleDateString("en-US", { timeZone, month: "short", day: "numeric", year: "numeric" });

/** The lines of a reply about files that weren't saved. pickFiles (run-shared.ts) writes them after the status lines. */
export const notSavedLines = (statusLines: string[]) => statusLines.filter((l) => l.startsWith("File not saved: "));

export const clientsFound = (count: number) =>
  count === 0 ? "No active clients found" : count === 1 ? "1 client found" : `${count} clients found`;
