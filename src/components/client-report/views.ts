export type ReportView = "overview" | "analytics" | "work" | "all";
/** The Analytics view's source tabs (the agency's one-client tabs a client may see). */
export type ClientSource = "overview" | "gsc" | "ga" | "gbp" | "google" | "fb" | "lsa" | "calls" | "ghl" | "map";
/** The Analytics view's period: last 7 days, last 30 days, this month so far. */
export type ClientWindow = "7d" | "30d" | "mtd";
export type LinkParams = { month?: string; view?: ReportView; source?: ClientSource; window?: ClientWindow };
export type LinkFor = (p: LinkParams) => string;

const VIEWS: readonly string[] = ["overview", "analytics", "work", "all"];
const WINDOWS: readonly string[] = ["7d", "30d", "mtd"];

/** Anything that isn't a known view (including arrays and junk) is the overview. */
export function pickView(v: unknown): ReportView {
  return typeof v === "string" && VIEWS.includes(v) ? (v as ReportView) : "overview";
}

/** A source the client has (one of `available`), else the overview. */
export function pickSource(v: unknown, available: ClientSource[]): ClientSource {
  return typeof v === "string" && (available as string[]).includes(v) ? (v as ClientSource) : "overview";
}

/** 7d, 30d or mtd; anything else is 30 days. */
export function pickWindow(v: unknown): ClientWindow {
  return typeof v === "string" && WINDOWS.includes(v) ? (v as ClientWindow) : "30d";
}

/**
 * Builds a report link that keeps `extra` (e.g. client). `month` is written whenever given ("now" included:
 * with no month the link opens the default, the latest published report). Omits the other defaults:
 * overview, source overview, window 30d.
 */
export function reportLink(p: LinkParams, extra: Record<string, string> = {}): string {
  const q = new URLSearchParams(extra);
  if (p.month) q.set("month", p.month);
  if (p.view && p.view !== "overview") q.set("view", p.view);
  if (p.source && p.source !== "overview") q.set("source", p.source);
  if (p.window && p.window !== "30d") q.set("window", p.window);
  return `?${q.toString()}`;
}
