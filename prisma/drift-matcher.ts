import type { RawObject } from "./raw-objects";

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** True when `stmt` only drops a registered raw-SQL object (so it is not drift). */
export function isAllowedRawDrop(stmt: string, objects: readonly RawObject[]): boolean {
  return objects.some((o) => {
    const kind = o.kind === "index" ? "INDEX" : o.kind === "trigger" ? "TRIGGER" : "FUNCTION";
    const re = new RegExp(
      String.raw`^DROP\s+${kind}\b(\s+IF\s+EXISTS)?\s+"?${escapeRegExp(o.name)}"?(\s|\(|;|$)`,
      "i",
    );
    return re.test(stmt.trim());
  });
}
