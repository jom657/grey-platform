import { redirect } from "next/navigation";
import { Users } from "lucide-react";
import { portalAuth } from "@/lib/auth";
import { getAgencyBoard } from "@/lib/agency-workspace/board";
import { ClientBoard, parseBoardTab } from "@/components/agency-workspace/ClientBoard";
import { getPortalAnalyticsHome, parsePortalWindow } from "@/lib/portal/analytics";
import { PortalAnalyticsUnavailable, PortalKpiStrip } from "@/components/portal/PortalKpiStrip";
import { PortalWindowToggle } from "@/components/portal/PortalWindowToggle";

export default async function PortalHome({ searchParams }: { searchParams?: Promise<{ window?: string; tab?: string }> } = {}) {
  const me = await portalAuth();
  if (!me) redirect("/client-login");
  const sp = await searchParams;
  const window = parsePortalWindow(sp?.window);
  const [board, analytics] = await Promise.all([getAgencyBoard(me.agencyId), getPortalAnalyticsHome(me.agencyId, window)]);
  const clientCount = board.rows.length;

  return (
    <div className="mx-auto w-full max-w-6xl px-4 py-8 sm:px-6">
      <div className="flex items-center gap-3">
        <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-primary/12 text-primary ring-1 ring-inset ring-primary/20 sm:h-11 sm:w-11">
          <Users className="h-5 w-5" />
        </div>
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-foreground">Clients</h1>
          <p className="text-sm text-muted-foreground">
            {clientCount === 1 ? "1 client" : `${clientCount} clients`}
          </p>
        </div>
      </div>

      {analytics?.state === "ready" && clientCount > 0 && (
        <section className="analytics-stage mt-6 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-sm text-muted-foreground">{analytics.windowLabel} · all active clients</p>
            <PortalWindowToggle window={window} />
          </div>
          <PortalKpiStrip kpis={analytics.kpis} />
        </section>
      )}
      {analytics?.state === "unavailable" && clientCount > 0 && (
        <section className="mt-6">
          <PortalAnalyticsUnavailable />
        </section>
      )}

      <div className="mt-6">
        <ClientBoard board={board} host="portal" agencyId={me.agencyId} tab={parseBoardTab(sp?.tab)} />
      </div>
    </div>
  );
}
