// The client report questions' shape and the published-report filter. Pure, no database:
// the report editor (a client component) reaches applyShown through to-report.ts, so this
// file must never import a reader (questions.ts loads pg and would break the browser build).
import type { ChannelTotals } from "@/lib/analytics-store/read";
import type { HeadlineKey } from "@/lib/reports/report-core";

export type Channel = ChannelTotals["channel"];
export type Compared = { value: number; prev: number | null; lastYear: number | null };
export type ReportQuestions = {
  customers: { leads: Compared | null; byChannel: { channel: Channel; n: number }[]; calls: Compared | null; latest: { name: string; at: string }[] } | null;
  value: { byChannel: { channel: Channel; costPerLead: number; prev: number | null }[] } | null;
  found: {
    pageOne: { value: number; prev: number } | null;
    rating: { average: number; total: number; newInPeriod: number } | null;
    traffic: { searchClicks: { value: number; prev: number | null } | null; visits: { value: number; prev: number | null } | null } | null;
  } | null;
};

/** Leaves out the lines whose headline item the agency unticked on a published report. */
export function applyShown(q: ReportQuestions | null | undefined, hidden: Set<HeadlineKey>): ReportQuestions | null {
  if (!q) return null;
  let customers = q.customers;
  if (customers && (hidden.has("leads") || hidden.has("calls"))) {
    const c = { ...customers, ...(hidden.has("leads") ? { leads: null, byChannel: [] } : {}), ...(hidden.has("calls") ? { calls: null } : {}) };
    customers = c.leads || c.calls || c.latest.length ? c : null;
  }
  let found = q.found;
  if (found?.traffic && (hidden.has("gscClicks") || hidden.has("sessions"))) {
    const t = { searchClicks: hidden.has("gscClicks") ? null : found.traffic.searchClicks, visits: hidden.has("sessions") ? null : found.traffic.visits };
    const traffic = t.searchClicks || t.visits ? t : null;
    found = found.pageOne || found.rating || traffic ? { ...found, traffic } : null;
  }
  return customers || q.value || found ? { customers, value: q.value, found } : null;
}
