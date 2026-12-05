import { notFound, redirect } from "next/navigation";
import { portalAuth } from "@/lib/auth";
import { getPortalClient } from "@/lib/portal/clients";
import { ClientReportView } from "@/components/client-report/ClientReportView";
import { pickView, reportLink } from "@/components/client-report/views";
import { ReportPreviewBar } from "@/components/agency-workspace/ReportPreviewBar";
import { getClientReport, getLiveClientReport, lastMonths, pickMonth } from "@/lib/reports/client-report";
import { loadReportAnalytics } from "@/lib/reports/live-analytics";

export const dynamic = "force-dynamic";

// "See what the client sees": the live client report inside the portal, for the agency's own clients.
export default async function PortalReportPreview({
  params,
  searchParams,
}: {
  params: Promise<{ clientId: string }>;
  searchParams: Promise<{ month?: string | string[]; view?: string | string[]; source?: string | string[]; window?: string | string[] }>;
}) {
  const me = await portalAuth();
  if (!me) redirect("/client-login");
  const { clientId } = await params;
  const client = await getPortalClient(me.agencyId, clientId);
  if (!client) notFound();
  const sp = await searchParams;
  const month = typeof sp.month === "string" ? sp.month : undefined;
  let report = null;
  try {
    report =
      month === undefined || month === "now"
        ? await getLiveClientReport(me.agencyId, clientId)
        : await getClientReport(me.agencyId, clientId, pickMonth(month, lastMonths()));
  } catch (err) {
    console.error("[client-report] preview load failed", err instanceof Error ? err.message : "error");
  }
  const base = `/portal/clients/${clientId}`;
  const view = pickView(sp.view);
  const analytics = report ? await loadReportAnalytics(me.agencyId, clientId, view, sp) : undefined;
  return (
    <>
      <ReportPreviewBar clientName={client.businessName} backHref={base} />
      {report ? (
        <ClientReportView embedded report={report} view={view} analytics={analytics} linkFor={(p) => `${base}/report${reportLink(p)}`} />
      ) : (
        <p className="px-6 py-10 text-center text-sm text-muted-foreground">The report could not be loaded. Try again in a moment.</p>
      )}
    </>
  );
}
