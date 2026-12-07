import type { Prisma } from "@prisma/client";
import prisma from "@/lib/prisma";
import { NO_HOUSE_EXEMPTION } from "@/lib/agencies/constants";

/**
 * What an agency gets. These rules are the real limit: the sidebar only hides
 * things to match, and nothing here reads the switcher except the two scope
 * helpers at the bottom, which only decide what a person sees.
 */

export function agencyHasFeature(
  agency: { kind: string; features: string[] },
  feature: string,
): boolean {
  return (agency.kind === "HOUSE" && !NO_HOUSE_EXEMPTION.includes(feature)) || agency.features.includes(feature);
}

/** Clients who may use this feature: all house clients, and agencies that have it. */
export function featureClientWhere(feature: string): Prisma.ClientAccountWhereInput {
  // Paid features: the house agency needs the stored key too.
  if (NO_HOUSE_EXEMPTION.includes(feature)) return { agency: { features: { has: feature } } };
  return { OR: [{ agency: { kind: "HOUSE" } }, { agency: { features: { has: feature } } }] };
}

export async function clientHasFeature(clientAccountId: string, feature: string): Promise<boolean> {
  const client = await prisma.clientAccount.findUnique({
    where: { id: clientAccountId },
    select: { agency: { select: { kind: true, features: true } } },
  });
  return !!client && agencyHasFeature(client.agency, feature);
}

/**
 * For agent tools that take a clientAccountId (blog, photo, SEO fix MCP tools):
 * why this client can't use the tool, or null when it can. Any one of
 * `features` is enough, so a manual tool and its automation both count.
 */
export async function featureBlockFor(
  clientAccountId: string,
  features: string[],
  label: string,
): Promise<string | null> {
  const client = await prisma.clientAccount.findUnique({
    where: { id: clientAccountId },
    select: { agency: { select: { kind: true, name: true, features: true } } },
  });
  if (!client) return "Client not found";
  if (features.some((f) => agencyHasFeature(client.agency, f))) return null;
  return `${client.agency.name} doesn't have ${label} turned on, so this can't run for its clients. An admin can turn it on in Settings → Agencies.`;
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
  // No-exemption features need the stored key even on the house agency.
  if (NO_HOUSE_EXEMPTION.includes(feature)) {
    if (!scope) return true; // all-agencies view: per-client checks decide
    const agency = await prisma.agency.findUnique({ where: { id: scope }, select: { features: true } });
    return !!agency && agency.features.includes(feature);
  }
  const features = await scopedFeatures(scope);
  return features === null || features.includes(feature);
}
