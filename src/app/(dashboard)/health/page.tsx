import { redirect } from "next/navigation";
import { auth } from "@/lib/auth";
import prisma from "@/lib/prisma";
import { getAgencyScope } from "@/lib/agencies/scope";
import { ensureFreshIssues } from "@/lib/platform-health/reconcile";
import { readHealth } from "@/lib/platform-health/read";
import { onboardingSummary } from "@/lib/platform-health/onboarding";
import { agencySetupSteps } from "@/lib/platform-health/agency-steps";
import { agencySetup, categoryCounts, parseCategory, problemsByAgency } from "@/lib/platform-health/view";
import { HealthProblems } from "@/components/health/HealthProblems";
import { HealthSetup } from "@/components/health/HealthSetup";

export const dynamic = "force-dynamic";

// The Health page (redesign 2026-12-09): what broke first (each with what to do,
// filter by ?kind=), then each agency's setup still to finish. Each panel
// scrolls on its own, so the page stays short at 100 agencies.
export default async function HealthPage({ searchParams }: { searchParams?: Promise<{ kind?: string }> } = {}) {
  const session = await auth();
  if (!session?.user?.id) redirect("/login");
  const user = await prisma.user.findUnique({ where: { id: session.user.id }, select: { role: true } });
  const role = user?.role;
  if (role !== "ADMIN" && role !== "MANAGER" && role !== "MEMBER") redirect("/");

  const category = parseCategory((await searchParams)?.kind);
  const agencyId = await getAgencyScope();
  await ensureFreshIssues();
  // Collapsed rows only: one grouped count plus a fixed set of batched queries for
  // every agency's own steps. Each row's client grid loads when it's opened.
  const [health, onboarding, steps] = await Promise.all([
    readHealth({ agencyId, role }),
    onboardingSummary({ agencyId }),
    agencySetupSteps({ agencyId }),
  ]);
  const setup = agencySetup(health.agencies, onboarding, steps);

  return (
    <div className="mx-auto max-w-[1200px] space-y-6 p-4 sm:p-6 lg:p-8">
      <div>
        <h1 className="text-2xl font-semibold text-foreground">Platform health</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          {"What's broken and what's left to set up, across "}{agencyId ? "this agency" : "every agency"}.
        </p>
      </div>
      <HealthProblems
        groups={problemsByAgency(health.needsAttention, category)}
        counts={categoryCounts(health.needsAttention)}
        total={health.openCount}
        category={category}
        notSetUp={setup.empty.length}
      />
      <HealthSetup todo={setup.todo} done={setup.done} empty={setup.empty} />
    </div>
  );
}
