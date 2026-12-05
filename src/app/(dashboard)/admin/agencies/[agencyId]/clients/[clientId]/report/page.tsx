import { notFound } from "next/navigation";
import { requireAdminOrManager } from "@/lib/agents/auth";
import { prisma } from "@/lib/prisma";
import { ClientReportView } from "@/components/client-report/ClientReportView";
import { pickView, reportLink } from "@/components/client-report/views";
import { ReportPreviewBar } from "@/components/agency-workspace/ReportPreviewBar";
import { getClientReport, getLiveClientReport, lastMonths, pickMonth } from "@/lib/reports/client-report";

export const dynamic = "force-dynamic";

// "See what the client sees" for the team: the agency id in the URL must own the client.
export default async function TeamReportPreview({
  params,
  searchParams,
}: {
  params: Promise<{ agencyId: string; clientId: string }>;
  searchParams: Promise<{ month?: string | string[]; view?: string | string[]; print?: string | string[] }>;
}) {
  await requireAdminOrManager();
  const { agencyId, clientId } = await params;
  const client = await prisma.clientAccount.findFirst({ where: { id: clientId, agencyId }, select: { id: true, businessName: true } });
  if (!client) notFound();
  const sp = await searchParams;
  const month = typeof sp.month === "string" ? sp.month : undefined;
  let report = null;
  try {
    report =
      month === undefined || month === "now"
        ? await getLiveClientReport(agencyId, client.id)
        : await getClientReport(agencyId, client.id, pickMonth(month, lastMonths()));
  } catch (err) {
    console.error("[client-report] preview load failed", err instanceof Error ? err.message : "error");
  }
  const base = `/admin/agencies/${agencyId}/clients/${client.id}`;
  const view = pickView(sp.view);
  return (
    <>
      <ReportPreviewBar clientName={client.businessName} backHref={base} />
      {report ? (
        <ClientReportView embedded report={report} view={view} linkFor={(p) => `${base}/report${reportLink(p)}`} print={sp.print === "1" && view === "all"} />
      ) : (
        <p className="px-6 py-10 text-center text-sm text-muted-foreground">The report could not be loaded. Try again in a moment.</p>
      )}
    </>
  );
}
