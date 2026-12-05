// Data for the Report tab on the client pages (portal and team): the last 6 complete months with their
// report state, the chosen month's row and its preview. Reads go through tenantDb (store.ts).
import { lastMonths } from "@/lib/reports/months";
import { baseReport, loadReportContext, type ClientReport } from "@/lib/reports/report-core";
import { listMonthlyReports, readyDraftClientIds, type MonthlyReportRow } from "./store";
import { publishedToReport } from "./to-report";

export const REPORT_TAB_MONTHS = 6;

export type ReportMonthState = "none" | "draft" | "published" | "sent";
export type ReportTabData = {
  month: string;
  months: { month: string; state: ReportMonthState; at: string | null }[];
  row: MonthlyReportRow | null;
  preview: ClientReport | null;
  defaultPeriod: { start: string; end: string };
};

/** The month whose report is due now: last complete month. */
export const reportMonthFor = (now: Date = new Date()) => lastMonths(now)[0];

function wholeMonth(month: string): { start: string; end: string } {
  const y = Number(month.slice(0, 4));
  const m = Number(month.slice(5, 7));
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return { start: `${month}-01`, end: `${month}-${String(last).padStart(2, "0")}` };
}

function stateOf(r: MonthlyReportRow | undefined): { state: ReportMonthState; at: string | null } {
  if (!r) return { state: "none", at: null };
  if (r.status === "DRAFT") return { state: "draft", at: null };
  if (r.sentAt) return { state: "sent", at: r.sentAt };
  return { state: "published", at: r.publishedAt };
}

/** `monthParam` outside the last 6 complete months (or junk) opens last month. */
export async function loadReportTab(
  agencyId: string,
  clientAccountId: string,
  monthParam: string | undefined,
  now: Date = new Date(),
): Promise<ReportTabData> {
  const list = lastMonths(now).slice(0, REPORT_TAB_MONTHS);
  const month = typeof monthParam === "string" && list.includes(monthParam) ? monthParam : list[0];
  const rows = await listMonthlyReports(agencyId, clientAccountId, list);
  const byMonth = new Map(rows.map((r) => [r.month, r]));
  const row = byMonth.get(month) ?? null;
  const preview = row ? publishedToReport(baseReport(await loadReportContext(agencyId, clientAccountId), month, now), row) : null;
  return {
    month,
    months: list.map((m) => ({ month: m, ...stateOf(byMonth.get(m)) })),
    row,
    preview,
    defaultPeriod: wholeMonth(month),
  };
}

/** Last month's report is a draft waiting to be published (tab badge "Draft ready"). A failed read is false: the badge never breaks the page. */
export async function reportReadyFor(agencyId: string, clientAccountId: string, now: Date = new Date()): Promise<boolean> {
  try {
    return (await readyDraftClientIds(agencyId, [clientAccountId], reportMonthFor(now))).has(clientAccountId);
  } catch {
    return false;
  }
}
