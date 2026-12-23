import { listAgencies } from "@/actions/agencies";
import { getPlatformAccount } from "@/actions/platform-connections";
import { AgenciesList } from "@/components/admin/agencies/AgenciesList";
import { PlatformAccountCard } from "@/components/admin/agencies/PlatformAccountCard";
import { PlatformGbpAccountCard } from "@/components/admin/agencies/PlatformGbpAccountCard";
import { AgentsLaunchCard } from "@/components/admin/agencies/AgentsLaunchCard";
import { TeamAgentKeysCard } from "@/components/admin/agencies/TeamAgentKeysCard";
import { listTeamKeys } from "@/lib/team-mcp/keys";
import { IntakeCommonFieldsCard, type CommonFieldRow } from "@/components/admin/agencies/IntakeCommonFieldsCard";
import { ALWAYS_REQUIRED, DEFAULT_COMMON_FIELDS, commonCandidates } from "@/lib/intake/basic-form";
import { loadIntakeCatalog } from "@/lib/intake/catalog";
import { agentsLaunched } from "@/lib/agency-agents/launch";
import { auth } from "@/lib/auth";
import prisma from "@/lib/prisma";
import { agencyChecklists, onboardingMatrix } from "@/lib/platform-health/onboarding";
import type { AgencyOnboardingData } from "@/components/health/AgencyOnboarding";

// Candidates ticked by the stored list (the default list while none is stored), in the stored
// order; unticked ones follow in catalog order.
async function loadCommonRows(): Promise<CommonFieldRow[]> {
  const [catalog, settings] = await Promise.all([
    loadIntakeCatalog(),
    prisma.systemSettings.findUnique({ where: { id: "singleton" }, select: { intakeCommonFields: true } }),
  ]);
  const candidates = commonCandidates(catalog);
  const byKey = new Map(candidates.map((f) => [f.key, f]));
  const stored = settings?.intakeCommonFields?.length ? settings.intakeCommonFields : [...DEFAULT_COMMON_FIELDS];
  const locked = new Set<string>(ALWAYS_REQUIRED);
  const ticked = [...new Set([...ALWAYS_REQUIRED, ...stored])].filter((k) => byKey.has(k));
  const tickedSet = new Set(ticked);
  const rest = candidates.filter((f) => !tickedSet.has(f.key)).map((f) => f.key);
  return [...ticked, ...rest].map((key) => ({
    key,
    label: byKey.get(key)!.label,
    locked: locked.has(key),
    checked: tickedSet.has(key),
  }));
}

export default async function AgenciesPage({ searchParams }: { searchParams: Promise<{ platform?: string; open?: string }> }) {
  const [agencies, session, { platform, open }] = await Promise.all([listAgencies(), auth(), searchParams]);
  const user = session?.user?.id
    ? await prisma.user.findUnique({ where: { id: session.user.id }, select: { role: true } })
    : null;
  // The platform account is ADMIN only; the rest of the agency page is for the whole team.
  const isAdmin = user?.role === "ADMIN";
  const account = isAdmin ? await getPlatformAccount() : null;
  // The AI agents launch switch is ADMIN only (setAgentsLaunched checks the role again).
  const launched = isAdmin ? await agentsLaunched() : false;
  const teamKeys = isAdmin ? await listTeamKeys() : null;
  // Onboarding for every agency, shown when its row is expanded (was /health/onboarding).
  const [matrix, checklists] = await Promise.all([onboardingMatrix({ agencyId: null }), agencyChecklists({ agencyId: null })]);
  const checklistById = new Map(checklists.map((c) => [c.agencyId, c.items]));
  const onboarding: Record<string, AgencyOnboardingData> = Object.fromEntries(
    matrix.map((a) => [a.agencyId, { ...a, checklist: checklistById.get(a.agencyId) ?? [] }]),
  );
  const canEditOnboarding = user?.role === "ADMIN" || user?.role === "MANAGER";
  const commonRows = canEditOnboarding ? await loadCommonRows() : null;
  return (
    <div className="mx-auto max-w-[1440px] space-y-6 p-4 sm:p-6 lg:p-8">
      <AgenciesList agencies={agencies} onboarding={onboarding} canEditOnboarding={canEditOnboarding} initialOpen={open ?? null} />
      {isAdmin && <AgentsLaunchCard launched={launched} />}
      {teamKeys && <TeamAgentKeysCard keys={teamKeys} agencies={agencies.map((a) => ({ id: a.id, name: a.name }))} />}
      {commonRows && <IntakeCommonFieldsCard rows={commonRows} />}
      {account && <PlatformAccountCard account={account} result={platform?.startsWith("gbp_") ? null : (platform ?? null)} />}
      {account && <PlatformGbpAccountCard gbp={account.gbp} result={platform?.startsWith("gbp_") ? platform : null} />}
    </div>
  );
}
