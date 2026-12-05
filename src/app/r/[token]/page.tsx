import { cache } from "react";
import type { Metadata } from "next";
import { ClientReportView } from "@/components/client-report/ClientReportView";
import { pickView, reportLink } from "@/components/client-report/views";
import { NotActive } from "@/components/client-report/NotActive";
import { getClientReport, getLiveClientReport, lastMonths, pickMonth, type ClientReport } from "@/lib/reports/client-report";
import { resolveReportLink } from "@/lib/reports/links";
import { loadReportAnalytics } from "@/lib/reports/live-analytics";

// Public client report (no login). The token is a secret: it's never logged, and an unknown, revoked
// or expired link all answer the same neutral page. No platform brand anywhere (title, description,
// icon). The proxy adds `Cache-Control: private, no-store` and `X-Robots-Tag` for /r/.

export const dynamic = "force-dynamic";

type Props = { params: Promise<{ token: string }>; searchParams: Promise<{ month?: string | string[]; view?: string | string[]; source?: string | string[]; window?: string | string[]; print?: string | string[] }> };

// Neutral blank icon, so the browser doesn't show the platform's. (src/app/favicon.ico is added by
// Next's file convention and can't be overridden per route; see the task report.)
const NEUTRAL_ICON = "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 32 32'%3E%3Crect width='32' height='32' rx='7' fill='%23334155'/%3E%3C/svg%3E";

// Cached per request: generateMetadata and the page share one link lookup and one report read.
const resolveLink = cache(async (token: string): Promise<{ agencyId: string; clientAccountId: string } | null> => {
  try {
    return await resolveReportLink(token);
  } catch (err) {
    // Never log the token; a failed lookup looks like an inactive link.
    console.error("[client-report] link lookup failed", err instanceof Error ? err.message : "error");
    return null;
  }
});

const loadReport = cache(async (token: string, month: string | undefined): Promise<ClientReport | null> => {
  try {
    const link = await resolveLink(token);
    if (!link) return null;
    // No month, or month=now: this month so far; a past month: that month's report.
    if (month === undefined || month === "now") return await getLiveClientReport(link.agencyId, link.clientAccountId);
    return await getClientReport(link.agencyId, link.clientAccountId, pickMonth(month, lastMonths()));
  } catch (err) {
    // Never log the token; a failed read looks like an inactive link.
    console.error("[client-report] load failed", err instanceof Error ? err.message : "error");
    return null;
  }
});

async function load({ params, searchParams }: Props) {
  const { token } = await params;
  const { month } = await searchParams;
  return loadReport(token, typeof month === "string" ? month : undefined);
}

export async function generateMetadata(props: Props): Promise<Metadata> {
  const report = await load(props);
  const base = { robots: { index: false, follow: false }, description: "Monthly results" };
  if (!report) return { ...base, title: "Report", icons: { icon: NEUTRAL_ICON } };
  return {
    ...base,
    title: `${report.client.name} · ${report.agency.brandName}`,
    icons: { icon: report.agency.logoUrl ?? NEUTRAL_ICON },
  };
}

export default async function ReportPage(props: Props) {
  const { token } = await props.params;
  const sp = await props.searchParams;
  const link = await resolveLink(token);
  if (!link) return <NotActive />;
  const view = pickView(sp.view);
  // The report and (for the Analytics view and the PDF) the live analytics load together; the
  // analytics never throw (a failed read is "No data yet").
  const [report, analytics] = await Promise.all([
    loadReport(token, typeof sp.month === "string" ? sp.month : undefined),
    loadReportAnalytics(link.agencyId, link.clientAccountId, view, sp),
  ]);
  if (!report) return <NotActive />;
  return <ClientReportView report={report} view={view} linkFor={reportLink} analytics={analytics} print={sp.print === "1" && view === "all"} />;
}
