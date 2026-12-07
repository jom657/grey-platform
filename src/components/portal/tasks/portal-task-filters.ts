// Task list filters in the URL. A plain module (no "use client") so server pages can import it.
export type TaskFilters = { client?: string; sp?: string; assignee?: string; due?: "overdue" | "week" | "none"; done: boolean };
type Params = Record<string, string | string[] | undefined>;

function first(v: string | string[] | undefined): string | undefined {
  const s = Array.isArray(v) ? v[0] : v;
  return typeof s === "string" && s ? s : undefined;
}

/** URL search params to filters; anything invalid counts as unset. */
export function parseTaskFilters(params: Params): TaskFilters {
  const due = first(params.due);
  const client = first(params.client);
  return {
    client,
    // A sub-project only means something inside one client.
    sp: client ? first(params.sp) : undefined,
    assignee: first(params.assignee),
    due: due === "overdue" || due === "week" || due === "none" ? due : undefined,
    done: first(params.done) === "1",
  };
}

export function filtersToQuery(f: TaskFilters): string {
  const q = new URLSearchParams();
  if (f.client) q.set("client", f.client);
  if (f.client && f.sp) q.set("sp", f.sp);
  if (f.assignee) q.set("assignee", f.assignee);
  if (f.due) q.set("due", f.due);
  if (f.done) q.set("done", "1");
  const s = q.toString();
  return s ? `?${s}` : "";
}
