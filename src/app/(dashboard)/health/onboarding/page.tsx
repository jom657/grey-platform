import { redirect } from "next/navigation";
import { auth } from "@/lib/auth";
import prisma from "@/lib/prisma";
import { getAgencyScope } from "@/lib/agencies/scope";
import { agencyChecklists, onboardingMatrix } from "@/lib/platform-health/onboarding";
import { OnboardingMatrix } from "@/components/health/OnboardingMatrix";

export const dynamic = "force-dynamic";

export default async function OnboardingPage() {
  const session = await auth();
  if (!session?.user?.id) redirect("/login");
  const user = await prisma.user.findUnique({ where: { id: session.user.id }, select: { role: true } });
  const role = user?.role;
  if (role !== "ADMIN" && role !== "MANAGER" && role !== "MEMBER") redirect("/");

  const scope = { agencyId: await getAgencyScope() };
  const [matrix, checklists] = await Promise.all([onboardingMatrix(scope), agencyChecklists(scope)]);
  const checklistById = new Map(checklists.map((c) => [c.agencyId, c.items]));
  const agencies = matrix.map((a) => ({ ...a, checklist: checklistById.get(a.agencyId) ?? [] }));

  return (
    <div className="mx-auto max-w-[1440px] space-y-6 p-4 sm:p-6 lg:p-8">
      <div>
        <h1 className="text-2xl font-semibold text-foreground">Onboarding</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Every active client against the services it needs. Required: Business Profile, Search Console, GA4, website and Drive.
          Google Ads and LSA count only when used.
        </p>
      </div>
      <OnboardingMatrix agencies={agencies} canEdit={role === "ADMIN" || role === "MANAGER"} />
    </div>
  );
}
