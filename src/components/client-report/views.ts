export type ReportView = "overview" | "analytics" | "work" | "all";
export type LinkFor = (p: { month?: string; view?: ReportView }) => string;

const VIEWS: readonly string[] = ["overview", "analytics", "work", "all"];

/** Anything that isn't a known view (including arrays and junk) is the overview. */
export function pickView(v: unknown): ReportView {
  return typeof v === "string" && VIEWS.includes(v) ? (v as ReportView) : "overview";
}

/** Builds a report link that keeps `extra` (e.g. client) and omits the defaults: overview, and month=now. */
export function reportLink(p: { month?: string; view?: ReportView }, extra: Record<string, string> = {}): string {
  const q = new URLSearchParams(extra);
  if (p.month && p.month !== "now") q.set("month", p.month);
  if (p.view && p.view !== "overview") q.set("view", p.view);
  return `?${q.toString()}`;
}
