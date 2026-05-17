import { redirect } from "next/navigation";
import { auth } from "@/lib/auth";
import prisma from "@/lib/prisma";
import {
  getAnalyticsOverview,
  listMagnetClientsForPicker,
} from "@/actions/analytics";
import { AnalyticsOverviewView } from "@/components/analytics/AnalyticsOverviewView";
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
  if (user?.role !== "ADMIN" && user?.role !== "MANAGER") {
    redirect("/dashboard");
  }

  const sp = await searchParams;
  const initialClientId = coerceClientId(sp.clientId);
  const [initial, clientOptions] = await Promise.all([
    getAnalyticsOverview(coerceWindow(sp.window), undefined, initialClientId),
    listMagnetClientsForPicker(),
  ]);

  // The dashboard layout's <main> already carries the `app-canvas` class —
  // every page inside the dashboard gets the lifted-glass theme by default.
  return (
    <div className="mx-auto w-full max-w-[1400px] p-4 sm:p-6 lg:p-8 space-y-6 sm:space-y-8">
      <AnalyticsOverviewView
        initial={initial}
        initialClientId={initialClientId}
        clientOptions={clientOptions}
      />
    </div>
  );
}
