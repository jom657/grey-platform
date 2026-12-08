import { redirect } from "next/navigation";
import { portalAuth } from "@/lib/auth";
import { getAnalyticsOverview, listAnalyticsClientsForPicker } from "@/actions/analytics";
import { AnalyticsOverviewView } from "@/components/analytics/AnalyticsOverviewView";
import { PortalAnalyticsUnavailable } from "@/components/portal/PortalKpiStrip";
import { loadPortalStoreClients } from "@/lib/portal/analytics";
import type { AnalyticsWindow } from "@/lib/analytics/types";

function coerceWindow(v: string | undefined): AnalyticsWindow {
  return v === "7d" || v === "30d" || v === "mtd" ? v : "30d";
}

/** A ClientAccount id from the URL (cuid-like), else null. */
function coerceClientId(v: string | undefined): string | null {
  return v && /^[A-Za-z0-9_-]{1,64}$/.test(v) ? v : null;
}

// The agency's analytics: the team's client-level page, on the agency's own
// clients only (tenant login). An agency (or a team viewer in its portal) only ever reaches
// its own clients; the actions resolve the agency from portalAuth again.
export default async function PortalAnalyticsPage({
  searchParams,
}: {
  searchParams: Promise<{ window?: string; clientId?: string }>;
}) {
  const me = await portalAuth();
  if (!me) redirect("/client-login");

  // null = tool:analytics is off for this agency or the store isn't configured here.
  if ((await loadPortalStoreClients(me.agencyId, { activeOnly: true })) === null) {
    return (
      <div className="mx-auto w-full max-w-5xl px-4 py-8 sm:px-6">
        <PortalAnalyticsUnavailable />
      </div>
    );
  }

  const sp = await searchParams;
  const requested = coerceClientId(sp.clientId);
  const clientOptions = await listAnalyticsClientsForPicker();
  // A client that isn't this agency's opens the overview instead.
  const initialClientId = requested != null && clientOptions.some((o) => o.id === requested) ? requested : null;
  const initial = await getAnalyticsOverview(coerceWindow(sp.window), undefined, initialClientId);

  return (
    <div className="mx-auto w-full max-w-[1400px] p-4 sm:p-6 lg:p-8 space-y-6 sm:space-y-8">
      <AnalyticsOverviewView
        // A team viewer gets the team's panels and links (their actions resolve teamAgency).
        viewer={me.viewer === "team" ? "team" : "agency"}
        // The live LSA panel reads getLsaKpis (active ADMIN/MANAGER): not for a read-only MEMBER.
        liveLsa={me.viewer === "team" && me.canWrite}
        initial={initial}
        initialClientId={initialClientId}
        clientOptions={clientOptions}
      />
    </div>
  );
}
