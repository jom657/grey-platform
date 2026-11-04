// `?tab=` on the project page. Old links (notifications, Discord) used tab=blog
// before the tab was renamed to Content; they still open it.
const RENAMED: Record<string, string> = { blog: "content" };

export function resolveTabParam<T extends string>(raw: string | null, valid: readonly T[], fallback: T): T {
  const name = raw ? (RENAMED[raw] ?? raw) : null;
  return name && (valid as readonly string[]).includes(name) ? (name as T) : fallback;
}
