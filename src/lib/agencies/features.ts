import type { Prisma } from "@prisma/client";
import prisma from "@/lib/prisma";

/**
 * What an agency gets. These rules are the real limit: the sidebar only hides
 * things to match, and nothing here reads the switcher except the two scope
 * helpers at the bottom, which only decide what a person sees.
 */

export function agencyHasFeature(
  agency: { kind: string; features: string[] },
  feature: string,
): boolean {
  return agency.kind === "HOUSE" || agency.features.includes(feature);
}

/** Clients who may use this feature: all house clients, and agencies that have it. */
export function featureClientWhere(feature: string): Prisma.ClientAccountWhereInput {
  return { OR: [{ agency: { kind: "HOUSE" } }, { agency: { features: { has: feature } } }] };
}

export async function clientHasFeature(clientAccountId: string, feature: string): Promise<boolean> {
  const client = await prisma.clientAccount.findUnique({
    where: { id: clientAccountId },
    select: { agency: { select: { kind: true, features: true } } },
  });
  return !!client && agencyHasFeature(client.agency, feature);
}

/** What to show for the switcher's choice. Null means no limit. */
export async function scopedFeatures(scope: string | null): Promise<string[] | null> {
  if (!scope) return null;
  const agency = await prisma.agency.findUnique({
    where: { id: scope },
    select: { kind: true, features: true },
  });
  if (!agency || agency.kind === "HOUSE") return null;
  return agency.features;
}

/** True when the switcher is on a white-label agency, so company-only pages stay shut. */
export async function scopeIsWhiteLabel(scope: string | null): Promise<boolean> {
  return (await scopedFeatures(scope)) !== null;
}

export async function scopeAllowsFeature(scope: string | null, feature: string): Promise<boolean> {
  const features = await scopedFeatures(scope);
  return features === null || features.includes(feature);
}
