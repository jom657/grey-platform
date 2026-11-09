import { redirect } from "next/navigation";
import { auth } from "@/lib/auth";
import prisma from "@/lib/prisma";
import {
  getAnalyticsOverview,
  listMagnetClientsForPicker,
} from "@/actions/analytics";
import { AnalyticsOverviewView } from "@/components/analytics/AnalyticsOverviewView";
import { getAgencyScope, magnetClientFilter } from "@/lib/agencies/scope";
import type { AnalyticsWindow } from "@/lib/magnet/types";

interface AnalyticsPageProps {
  searchParams: Promise<{ window?: string; clientId?: string }>;
}

function coerceWindow(v: string | undefined): AnalyticsWindow {
  return v === "7d" || v === "30d" || v === "mtd" ? v : "30d";
}

function coerceClientId(v: string | undefined): number | null {
  if (!v) return null;
  const n = Number(v);
  return Number.isInteger(n) && n > 0 ? n : null;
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
  // server-side scoped to their own magnet client. Other roles are sent
  // back to the dashboard home.
  if (role !== "ADMIN" && role !== "MANAGER" && role !== "CLIENT") {
    redirect("/dashboard");
  }

  // Resolve the CLIENT user's allowed magnet client IDs server-side so we
  // can lock the filter chip and seed the initial clientId. Admin/manager
  // honor whatever `?clientId=` the URL carried (or null for portfolio).
  let allowedClientIds: number[] | null = null;
  if (role === "CLIENT") {
    const projects = await prisma.project.findMany({
      where: { clientUsers: { some: { id: session.user.id } } },
      select: { magnetClientId: true },
    });
    allowedClientIds = Array.from(
      new Set(
        projects
          .map((p) => p.magnetClientId)
          .filter((id): id is number => id != null)
      )
    );
    if (allowedClientIds.length === 0) {
      // CLIENT with no linked magnet client — there's nothing to show.
      redirect("/dashboard");
    }
  }

  const sp = await searchParams;
  const requestedClientId = coerceClientId(sp.clientId);
  const agencyScope = await getAgencyScope();
  const inAgency = await magnetClientFilter(agencyScope);
  const initialClientId =
    allowedClientIds != null
      ? requestedClientId != null && allowedClientIds.includes(requestedClientId)
        ? requestedClientId
        : allowedClientIds[0]
      : // A link to another agency's client opens this agency's overview instead.
        requestedClientId != null && inAgency && !inAgency(requestedClientId)
        ? null
        : requestedClientId;

  const [initial, clientOptions] = await Promise.all([
    getAnalyticsOverview(coerceWindow(sp.window), undefined, initialClientId),
    listMagnetClientsForPicker(),
  ]);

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
