// Pure helpers shared by the board components and the portal (no React, no server actions).

/**
 * The text to save for a title or name the server showed through sanitizeHouseName: only what the
 * user actually typed. Untouched, blank or unchanged from the last saved value gives null (send nothing),
 * so a scrubbed title is never written back.
 */
export function editedText(input: { value: string; saved: string; edited: boolean }): string | null {
  const { value, saved, edited } = input;
  if (!edited || !value.trim() || value === saved) return null;
  return value;
}

/** The ids with `id` moved one place left or right; null when it can't move that way. */
export function moveId(ids: string[], id: string, dir: "left" | "right"): string[] | null {
  const i = ids.indexOf(id);
  const j = dir === "left" ? i - 1 : i + 1;
  if (i < 0 || j < 0 || j >= ids.length) return null;
  const next = [...ids];
  [next[i], next[j]] = [next[j], next[i]];
  return next;
}

/** Column colour presets (data colours, so hex is fine). The first is the `Column.color` default. */
export const COLUMN_SWATCHES: readonly { name: string; value: string }[] = [
  { name: "Indigo", value: "#6366f1" },
  { name: "Purple", value: "#a855f7" },
  { name: "Pink", value: "#ec4899" },
  { name: "Red", value: "#ef4444" },
  { name: "Orange", value: "#f59e0b" },
  { name: "Green", value: "#22c55e" },
  { name: "Teal", value: "#14b8a6" },
  { name: "Sky", value: "#0ea5e9" },
];

/** True when two `#rrggbb` colours are the same (case-insensitive). */
export function sameColor(a: string | null | undefined, b: string): boolean {
  return !!a && a.toLowerCase() === b.toLowerCase();
}
