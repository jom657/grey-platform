import Link from "next/link";
import { redirect } from "next/navigation";
import { Gauge } from "lucide-react";
import { auth } from "@/lib/auth";
import prisma from "@/lib/prisma";
import { usageMonth } from "@/lib/agency-agents/usage";
import { platformUsageReport } from "@/lib/ai-usage/report";
import { formatCost, formatTokens } from "@/lib/ai-usage/format";
import { UsageTable } from "@/components/ai-usage/UsageTables";

export const dynamic = "force-dynamic";

// The team's view of every Claude call: this or last UTC month, by agency, by source, and the
// heaviest calls. ADMIN and MANAGER only; a MEMBER goes back to the dashboard like other admin pages.
export default async function AiUsagePage({ searchParams }: { searchParams: Promise<{ month?: string; agency?: string }> }) {
  const session = await auth();
  if (!session?.user?.id) redirect("/login");
  const user = await prisma.user.findUnique({ where: { id: session.user.id }, select: { role: true } });
  if (user?.role !== "ADMIN" && user?.role !== "MANAGER") redirect("/dashboard");

  const sp = await searchParams;
  const now = new Date();
  const thisMonth = usageMonth(now);
  const lastMonth = usageMonth(new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1)));
  const month = sp.month === lastMonth ? lastMonth : thisMonth;
  const agency = sp.agency || undefined;
  const report = await platformUsageReport(month, agency);

  const query = (m: string, a?: string) => `/admin/ai-usage?month=${m}${a ? `&agency=${encodeURIComponent(a)}` : ""}`;
  const monthBtn = (m: string, label: string) => (
    <Link
      href={query(m, agency)}
      className={`rounded-lg px-3 py-1.5 text-sm font-medium ring-1 ring-inset ${
        m === month ? "bg-primary/12 text-primary ring-primary/25" : "text-muted-foreground ring-border hover:text-foreground"
      }`}
    >
      {label}
    </Link>
  );
  const filtered = agency ? report.byAgency.find((r) => r.agencyId === agency)?.name ?? "this agency" : null;

  return (
    <div className="mx-auto w-full max-w-6xl space-y-6 p-4 sm:p-6 lg:p-8">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3.5">
          <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-primary/12 text-primary ring-1 ring-inset ring-primary/20">
            <Gauge className="h-5 w-5" aria-hidden />
          </div>
          <div className="min-w-0">
            <h1 className="text-2xl font-bold tracking-tight text-foreground">AI usage</h1>
            <p className="mt-1 text-sm text-muted-foreground">Tokens and the dollar estimate for every Claude call, UTC months.</p>
          </div>
        </div>
        <div className="flex gap-2">
          {monthBtn(thisMonth, "This month")}
          {monthBtn(lastMonth, "Last month")}
        </div>
      </div>

      {agency && (
        <p className="text-sm text-muted-foreground">
          Showing {filtered}.{" "}
          <Link href={query(month)} className="font-medium text-primary hover:underline">
            Show all agencies
          </Link>
        </p>
      )}

      <section className="rounded-2xl border border-border bg-card p-5">
        <p className="text-sm tabular-nums text-muted-foreground">
          <span className="font-medium text-foreground">{report.totals.calls}</span> calls ·{" "}
          <span className="font-medium text-foreground">{formatTokens(report.totals.tokens)}</span> tokens ·{" "}
          {formatTokens(report.totals.cacheReads)} cache reads · {formatCost(report.totals.costUsd)}
        </p>
        <div className="mt-4 grid gap-4 xl:grid-cols-2">
          <UsageTable
            title="By agency"
            firstColumn="Agency"
            showCost
            showCacheReads
            rows={report.byAgency.map((r) => ({
              key: r.agencyId ?? "platform",
              label: r.name,
              href: r.agencyId ? query(month, r.agencyId) : undefined,
              ...r,
            }))}
          />
          <UsageTable
            title="By source"
            firstColumn="Source"
            showCost
            showCacheReads
            rows={report.bySource.map((r) => ({ key: r.source, label: r.source, ...r }))}
          />
        </div>
      </section>

      <section className="rounded-2xl border border-border bg-card p-5">
        <UsageTable
          title="Heaviest 20 calls"
          firstColumn="Call"
          showCost
          showCacheReads
          empty="No calls this month."
          rows={report.heaviest.map((r) => ({
            key: r.id,
            label: `${r.agencyName} · ${r.source}${r.agentKey ? ` · ${r.agentKey}` : ""}`,
            detail: `${r.clientName ?? "Agency-wide"} · ${r.createdAt.slice(0, 16).replace("T", " ")} UTC`,
            ...r,
          }))}
        />
        <p className="mt-2 text-xs text-muted-foreground">Ranked by dollar estimate.</p>
      </section>
    </div>
  );
}
