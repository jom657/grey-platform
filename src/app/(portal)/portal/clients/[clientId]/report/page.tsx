import { notFound, redirect } from "next/navigation";
import { portalAuth } from "@/lib/auth";
import { getPortalClient } from "@/lib/portal/clients";
import { ClientReportView } from "@/components/client-report/ClientReportView";
import { pickView, reportLink } from "@/components/client-report/views";
import { ReportPreviewBar } from "@/components/agency-workspace/ReportPreviewBar";
import { loadClientLinkReport, type ClientReport } from "@/lib/reports/client-report";
import { loadReportAnalytics } from "@/lib/reports/live-analytics";

export const dynamic = "force-dynamic";

// "See what the client sees": the client report (same months as the link) inside the portal, for the agency's own clients.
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
  const view = pickView(sp.view);
  // Same months as the client's link; the report and the live analytics load together.
  const [report, analytics] = await Promise.all([
    loadClientLinkReport(me.agencyId, clientId, month).catch((err): ClientReport | null => {
      console.error("[client-report] preview load failed", err instanceof Error ? err.message : "error");
      return null;
    }),
    loadReportAnalytics(me.agencyId, clientId, view, sp),
  ]);
  const base = `/portal/clients/${clientId}`;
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
