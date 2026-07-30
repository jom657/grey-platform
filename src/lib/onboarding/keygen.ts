// Generate a stable, immutable key from a human label, unique within `taken`.
// Keys are created once and never edited in the builder — renames change only
// the label, so answers/plans/provisioning (which reference the key) never break.
export function slugKey(label: string, taken: Set<string>): string {
  const base =
    label
      .toLowerCase()
      .trim()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "") || "item";
  if (!taken.has(base)) return base;
  let n = 2;
  while (taken.has(`${base}-${n}`)) n++;
  return `${base}-${n}`;
}
