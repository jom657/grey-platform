import { redirect } from "next/navigation";
import { auth } from "@/lib/auth";
import prisma from "@/lib/prisma";
import { getAgencyScope } from "@/lib/agencies/scope";
import { ensureFreshIssues } from "@/lib/platform-health/reconcile";
import { readHealth } from "@/lib/platform-health/read";
import { onboardingSummary } from "@/lib/platform-health/onboarding";
import { NeedsAttention } from "@/components/health/NeedsAttention";
import { OnboardingSummary } from "@/components/health/OnboardingSummary";
import { AgenciesHealthTable } from "@/components/health/AgenciesHealthTable";

export const dynamic = "force-dynamic";

export default async function HealthPage() {
  const session = await auth();
  if (!session?.user?.id) redirect("/login");
  const user = await prisma.user.findUnique({ where: { id: session.user.id }, select: { role: true } });
  const role = user?.role;
  if (role !== "ADMIN" && role !== "MANAGER" && role !== "MEMBER") redirect("/");

  const agencyId = await getAgencyScope();
  await ensureFreshIssues();
  const [health, onboarding] = await Promise.all([readHealth({ agencyId, role }), onboardingSummary({ agencyId })]);

  return (
    <div className="mx-auto max-w-[1200px] space-y-8 p-4 sm:p-6 lg:p-8">
      <div>
        <h1 className="text-2xl font-semibold text-foreground">Platform health</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Logins, analytics, automations and client email across {agencyId ? "this agency" : "every agency"}.
        </p>
      </div>
      <NeedsAttention groups={health.needsAttention} total={health.openCount} notSetUp={health.agencies.filter((a) => !a.setUp).length} />
      <OnboardingSummary rows={onboarding} />
      <AgenciesHealthTable agencies={health.agencies} />
    </div>
  );
}
