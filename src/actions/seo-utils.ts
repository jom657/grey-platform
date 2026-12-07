"use server";

import { revalidatePath } from "next/cache";
import type { SeoUtilsLinkStatus } from "@prisma/client";
import prisma from "@/lib/prisma";
import { HOUSE_AGENCY_ID } from "@/lib/agencies/constants";
import { rejectIfClient } from "@/lib/role-guards";
import { importSeoUtilsGrids } from "@/lib/seo-utils/import";
import { mapLocationsForClient, type MapLocation } from "@/lib/seo-utils/grid-summary";
import { requireProjectAnalyticsAccess } from "@/lib/project-analytics/access";

/**
 * Tools → SEO Utils: link each SEO Utils report to the house client it belongs
 * to. Only CONFIRMED links show data anywhere. Every team role may change links;
 * every change is logged in SeoUtilsLinkChange. CLIENT never.
 */

const PATH = "/tools/seo-utils";

export type SeoUtilsLinkRow = {
  id: string;
  sourceKey: string;
  label: string;
  keywordCount: number;
  status: SeoUtilsLinkStatus;
  suggestedReason: string | null;
  client: { id: string; name: string } | null;
  lastRunAt: string | null;
};

export type SeoUtilsLinksData = {
  links: SeoUtilsLinkRow[];
  clients: { id: string; name: string }[];
  lastImportAt: string | null;
  lastError: string | null;
};

const houseActive = { status: "ACTIVE" as const, agencyId: HOUSE_AGENCY_ID };

export async function listSeoUtilsLinks(kind: "GRID"): Promise<SeoUtilsLinksData> {
  const g = await rejectIfClient();
  if (!g.ok) throw new Error(g.error);

  const [links, clients, runs, sync] = await Promise.all([
    prisma.seoUtilsLink.findMany({ where: { kind }, orderBy: { label: "asc" } }),
    prisma.clientAccount.findMany({ where: houseActive, select: { id: true, businessName: true }, orderBy: { businessName: "asc" } }),
    prisma.mapGridRun.groupBy({ by: ["reportId"], where: { source: "SEO_UTILS" }, _max: { ranAt: true } }),
    prisma.seoUtilsSync.findUnique({ where: { kind: "grid" } }),
  ]);
  const names = new Map(clients.map((c) => [c.id, c.businessName]));
  const lastRun = new Map(runs.map((r) => [String(r.reportId), r._max.ranAt]));

  return {
    links: links.map((l) => ({
      id: l.id,
      sourceKey: l.sourceKey,
      label: l.label,
      keywordCount: l.keywordCount,
      status: l.status,
      suggestedReason: l.suggestedReason,
      // A link to a client that is no longer an active house client shows as unlinked.
      client: l.clientAccountId && names.has(l.clientAccountId) ? { id: l.clientAccountId, name: names.get(l.clientAccountId)! } : null,
      lastRunAt: lastRun.get(l.sourceKey)?.toISOString() ?? null,
    })),
    clients: clients.map((c) => ({ id: c.id, name: c.businessName })),
    lastImportAt: sync?.lastSuccessAt?.toISOString() ?? null,
    lastError: sync?.lastError ?? null,
  };
}

export async function setSeoUtilsLink(
  linkId: string,
  input: { clientAccountId: string | null; status: "CONFIRMED" | "IGNORED" | "SUGGESTED" }
): Promise<{ ok: true } | { ok: false; error: string }> {
  const g = await rejectIfClient();
  if (!g.ok) return { ok: false, error: g.error };

  const link = await prisma.seoUtilsLink.findUnique({ where: { id: linkId } });
  if (!link) return { ok: false, error: "That report isn't in the list anymore" };
  if (!["CONFIRMED", "IGNORED", "SUGGESTED"].includes(input.status)) return { ok: false, error: "Unknown status" };
  if (input.status === "CONFIRMED" && !input.clientAccountId) return { ok: false, error: "Pick a client first" };

  if (input.clientAccountId) {
    const client = await prisma.clientAccount.findUnique({
      where: { id: input.clientAccountId },
      select: { id: true, status: true, agencyId: true },
    });
    if (!client) return { ok: false, error: "Client not found" };
    if (client.agencyId !== HOUSE_AGENCY_ID) return { ok: false, error: "Only Magnet clients can be linked" };
    if (client.status !== "ACTIVE") return { ok: false, error: "That client isn't active" };
  }

  await prisma.$transaction([
    prisma.seoUtilsLink.update({
      where: { id: linkId },
      data: { clientAccountId: input.clientAccountId, status: input.status, updatedById: g.userId },
    }),
    prisma.seoUtilsLinkChange.create({
      data: {
        linkId,
        userId: g.userId,
        fromClientId: link.clientAccountId,
        toClientId: input.clientAccountId,
        fromStatus: link.status,
        toStatus: input.status,
      },
    }),
  ]);
  revalidatePath(PATH);
  return { ok: true };
}

export async function syncSeoUtilsNow(): Promise<{ ok: true; runs: number; newLinks: number } | { ok: false; error: string }> {
  const g = await rejectIfClient();
  if (!g.ok) return { ok: false, error: g.error };
  const r = await importSeoUtilsGrids();
  if (r.skipped === "not-configured") return { ok: false, error: "The SEO Utils bridge isn't set up yet" };
  if (r.skipped === "running") return { ok: false, error: "A sync is already running. Try again in a few minutes." };
  revalidatePath(PATH);
  return { ok: true, runs: r.runs, newLinks: r.newLinks };
}

export type ProjectMapRankings = { state: "none" } | { state: "ready"; locations: MapLocation[]; lastImportAt: string | null };

/**
 * Project → Analytics "Map rankings" card. Same access as the rest of the tab
 * (team, project members, the project's CLIENT users). Clients get no
 * competitor names. White-label clients and unlinked reports show nothing.
 */
export async function getProjectMapRankings(projectId: string): Promise<ProjectMapRankings> {
  const access = await requireProjectAnalyticsAccess(projectId);
  if (!access.clientAccountId) return { state: "none" };
  const locations = await mapLocationsForClient(access.clientAccountId, { includeCompetitors: !access.isClient });
  if (locations.length === 0) return { state: "none" };
  const sync = await prisma.seoUtilsSync.findUnique({ where: { kind: "grid" } });
  return { state: "ready", locations, lastImportAt: sync?.lastSuccessAt?.toISOString() ?? null };
}
