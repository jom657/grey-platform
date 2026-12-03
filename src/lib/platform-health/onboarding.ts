// Onboarding matrix (operator console Task 5): every active client against the
// services it should have connected. Read-only, set-based: a fixed number of
// queries whatever the number of agencies or clients. HighLevel and CallRail
// are out of scope. BROKEN comes from open LOGIN_BROKEN problems (reconcile).
import prisma from "@/lib/prisma";
import { agencyHasFeature } from "@/lib/agencies/features";
import { ensureFreshIssues } from "./reconcile";

export type CellState = "CONNECTED" | "MISSING" | "BROKEN" | "NOT_USED" | "NOT_APPLICABLE";
export const ONBOARDING_SERVICES = ["GOOGLE_GBP", "GOOGLE_GSC", "GOOGLE_GA", "WEBSITE", "DRIVE", "GOOGLE_ADS", "LSA"] as const;
export type OnboardingService = (typeof ONBOARDING_SERVICES)[number];
export const REQUIRED_SERVICES: OnboardingService[] = ["GOOGLE_GBP", "GOOGLE_GSC", "GOOGLE_GA", "WEBSITE", "DRIVE"];
export type Cells = Record<OnboardingService, CellState>;

export type OnboardingAgency = {
  agencyId: string;
  agencyName: string;
  clients: Array<{ id: string; name: string; cells: Cells; complete: boolean }>;
};

const GOOGLE_CELLS = ["GOOGLE_GBP", "GOOGLE_GSC", "GOOGLE_GA", "GOOGLE_ADS"] as const;
const LOGIN_CLIENT_PREFIX = "login:ClientConnection:";
const digits = (s: string) => s.replace(/\D/g, "");

export async function onboardingMatrix(scope: { agencyId: string | null }): Promise<OnboardingAgency[]> {
  await ensureFreshIssues();

  const [agencies, clients, issues] = await Promise.all([
    prisma.agency.findMany({
      where: scope.agencyId ? { id: scope.agencyId } : {},
      select: { id: true, name: true, kind: true, features: true },
      orderBy: { name: "asc" },
    }),
    prisma.clientAccount.findMany({
      where: { status: "ACTIVE", ...(scope.agencyId ? { agencyId: scope.agencyId } : {}) },
      select: {
        id: true,
        businessName: true,
        agencyId: true,
        website: true,
        clientDrive: true,
        lsaCustomerId: true,
        unusedServices: true,
        dataSources: {
          select: { service: true, ids: { where: { active: true, releasedAt: null }, select: { externalId: true } } },
        },
      },
      orderBy: { businessName: "asc" },
    }),
    prisma.platformIssue.findMany({
      where: { resolvedAt: null, kind: "LOGIN_BROKEN", clientAccountId: { not: null }, subjectKey: { startsWith: LOGIN_CLIENT_PREFIX } },
      select: { subjectKey: true, clientAccountId: true },
    }),
  ]);

  // client id -> services whose own login is broken
  const broken = new Map<string, Set<string>>();
  const connIds = issues.map((i) => i.subjectKey.slice(LOGIN_CLIENT_PREFIX.length));
  if (connIds.length) {
    const conns = await prisma.clientConnection.findMany({
      where: { id: { in: connIds } },
      select: { id: true, service: true, clientAccountId: true },
    });
    for (const c of conns) {
      const set = broken.get(c.clientAccountId) ?? new Set<string>();
      set.add(c.service);
      broken.set(c.clientAccountId, set);
    }
  }

  const byAgency = new Map<string, OnboardingAgency>(
    agencies.map((a) => [a.id, { agencyId: a.id, agencyName: a.name, clients: [] }]),
  );
  const agencyById = new Map(agencies.map((a) => [a.id, a]));

  for (const c of clients) {
    const bucket = byAgency.get(c.agencyId);
    const agency = agencyById.get(c.agencyId);
    if (!bucket || !agency) continue;

    const idsFor = (service: string) => c.dataSources.find((d) => d.service === service)?.ids ?? [];
    const cells = {} as Cells;
    for (const s of GOOGLE_CELLS) {
      cells[s] = idsFor(s).length === 0 ? "MISSING" : broken.get(c.id)?.has(s) ? "BROKEN" : "CONNECTED";
    }
    cells.WEBSITE = c.website?.trim() ? "CONNECTED" : "MISSING";
    cells.DRIVE = c.clientDrive?.trim() ? "CONNECTED" : "MISSING";
    if (c.unusedServices.includes("GOOGLE_ADS")) cells.GOOGLE_ADS = "NOT_USED";

    if (!agencyHasFeature(agency, "tool:lsa")) cells.LSA = "NOT_APPLICABLE";
    else if (c.unusedServices.includes("LSA")) cells.LSA = "NOT_USED";
    else {
      const listed = new Set((c.lsaCustomerId ?? "").split(/[,\s]+/).map(digits).filter(Boolean));
      cells.LSA = idsFor("GOOGLE_ADS").some((i) => listed.has(digits(i.externalId))) ? "CONNECTED" : "MISSING";
    }

    bucket.clients.push({
      id: c.id,
      name: c.businessName,
      cells,
      complete: REQUIRED_SERVICES.every((s) => cells[s] === "CONNECTED"),
    });
  }
  return agencies.map((a) => byAgency.get(a.id)!);
}

export async function onboardingSummary(
  scope: { agencyId: string | null },
): Promise<Array<{ agencyId: string; agencyName: string; complete: number; total: number }>> {
  const rows = await onboardingMatrix(scope);
  return rows.map((a) => ({
    agencyId: a.agencyId,
    agencyName: a.agencyName,
    complete: a.clients.filter((c) => c.complete).length,
    total: a.clients.length,
  }));
}

export type AgencyChecklistItem = { key: "brand" | "replyTo" | "owner" | "logins" | "analytics"; label: string; ok: boolean; detail: string };

/** Agency-level setup checklist for the top of the onboarding page (spec §5.3). */
export async function agencyChecklists(
  scope: { agencyId: string | null },
): Promise<Array<{ agencyId: string; agencyName: string; items: AgencyChecklistItem[] }>> {
  const where = scope.agencyId ? { id: scope.agencyId } : {};
  const [agencies, owners, conns] = await Promise.all([
    prisma.agency.findMany({
      where,
      select: { id: true, name: true, kind: true, brandName: true, logoUrl: true, replyToEmail: true, features: true },
      orderBy: { name: "asc" },
    }),
    prisma.user.findMany({
      where: { agencyRole: "OWNER", agencyId: scope.agencyId ?? { not: null } },
      select: { agencyId: true },
    }),
    prisma.agencyConnection.findMany({
      where: { service: { startsWith: "GOOGLE_" }, status: { not: "BROKEN" }, ...(scope.agencyId ? { agencyId: scope.agencyId } : {}) },
      select: { agencyId: true },
    }),
  ]);
  const hasOwner = new Set(owners.map((o) => o.agencyId));
  const hasLogin = new Set(conns.map((c) => c.agencyId));
  return agencies.map((a) => ({
    agencyId: a.id,
    agencyName: a.name,
    items: [
      { key: "brand", label: "Brand", ok: !!a.brandName.trim() && !!a.logoUrl, detail: a.logoUrl ? "Name and logo set" : "No logo yet" },
      { key: "replyTo", label: "Reply-to", ok: !!a.replyToEmail?.trim(), detail: a.replyToEmail?.trim() || "Not set" },
      { key: "owner", label: "Owner invited", ok: hasOwner.has(a.id), detail: hasOwner.has(a.id) ? "Owner has an account" : "No owner yet" },
      { key: "logins", label: "Logins", ok: true, detail: hasLogin.has(a.id) ? "Own Google login" : "Grey fallback" },
      { key: "analytics", label: "Analytics", ok: agencyHasFeature(a, "tool:analytics"), detail: agencyHasFeature(a, "tool:analytics") ? "On" : "Off" },
    ],
  }));
}
