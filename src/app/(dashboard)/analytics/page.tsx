import { redirect } from "next/navigation";
import { auth } from "@/lib/auth";
import prisma from "@/lib/prisma";
import {
  getAgencySummary,
  getAnalyticsOverview,
  listAnalyticsClientsForPicker,
} from "@/actions/analytics";
import { AgencySummaryView } from "@/components/analytics/AgencySummaryView";
import { AnalyticsOverviewView } from "@/components/analytics/AnalyticsOverviewView";
import { getAgencyScope } from "@/lib/agencies/scope";
import type { AnalyticsWindow } from "@/lib/analytics/types";

interface AnalyticsPageProps {
  searchParams: Promise<{ window?: string; clientId?: string }>;
}

function coerceWindow(v: string | undefined): AnalyticsWindow {
  return v === "7d" || v === "30d" || v === "mtd" ? v : "30d";
}

/** A ClientAccount id from the URL (cuid-like), else null. */
function coerceClientId(v: string | undefined): string | null {
  return v && /^[A-Za-z0-9_-]{1,64}$/.test(v) ? v : null;
}

export default async function AnalyticsPage({ searchParams }: AnalyticsPageProps) {
  const session = await auth();
  if (!session?.user?.id) redirect("/login");

  const user = await prisma.user.findUnique({
    where: { id: session.user.id },
    select: { role: true },
  });
  const role = user?.role ?? "";
  // ADMIN / MANAGER → full portfolio; CLIENT → same dashboard chrome but
  // server-side scoped to their own clients. Other roles go back home.
  if (role !== "ADMIN" && role !== "MANAGER" && role !== "CLIENT") {
    redirect("/dashboard");
  }

  const sp = await searchParams;
  const requestedClientId = coerceClientId(sp.clientId);
  const agencyScope = await getAgencyScope();

  // All agencies (no agency picked): the per-agency summary. An agency's own
  // clients are in its agency view (Jom, 2026-12-05).
  if (role !== "CLIENT" && agencyScope == null) {
    return <AgencySummaryView summary={await getAgencySummary("30d")} />;
  }
  // Only clients with analytics on (tool:analytics) and, for the team, in the
  // switcher's agency. The actions apply the same rules again.
  const clientOptions = await listAnalyticsClientsForPicker();
  const visible = new Set(clientOptions.map((o) => o.id));

  // CLIENT users: lock the chip to their own clients.
  let allowedClientIds: string[] | null = null;
  if (role === "CLIENT") {
    allowedClientIds = clientOptions.map((o) => o.id);
    if (allowedClientIds.length === 0) redirect("/dashboard");
  }

  const initialClientId =
    allowedClientIds != null
      ? requestedClientId != null && allowedClientIds.includes(requestedClientId)
        ? requestedClientId
        : allowedClientIds[0]
      : // A link to a client outside this view opens the overview instead.
        requestedClientId != null && visible.has(requestedClientId)
        ? requestedClientId
        : null;

  const initial = await getAnalyticsOverview(coerceWindow(sp.window), undefined, initialClientId);

  // The dashboard layout's <main> already carries the `app-canvas` class —
  // every page inside the dashboard gets the lifted-glass theme by default.
  return (
    <div className="mx-auto w-full max-w-[1400px] p-4 sm:p-6 lg:p-8 space-y-6 sm:space-y-8">
      <AnalyticsOverviewView
        // The view keeps its data in state, so switching agency has to remount it.
        key={agencyScope ?? "all"}
        initial={initial}
        initialClientId={initialClientId}
        clientOptions={clientOptions}
        /* When set, the filter chip is locked: only these IDs are
           selectable and the "Show all clients" option is hidden. Null
           for admin/manager (full freedom). */
        lockedClientIds={allowedClientIds}
      />
    </div>
  );
}
