import type { Prisma } from "@prisma/client";
import prisma from "@/lib/prisma";
import {
  RUN_NOW_TOOL_FEATURE,
  runNowPermission,
  type RunNowTool,
  agencyHasFeature,
} from "@/lib/agencies/constants";
import type { PortalContext } from "@/lib/auth";

/**
 * What an agency gets. These rules are the real limit: the sidebar only hides
 * things to match, and nothing here reads the switcher except the scope
 * helpers at the bottom, which only decide what a person sees. Every agency,
 * the house agency (Magnet) included, has exactly its stored `features`.
 */

// Lives in the client-safe constants file so client components can use it
// without pulling Prisma into the browser bundle.
export { agencyHasFeature };

/** The agency's stored feature keys (empty for an unknown agency). */
export async function agencyFeatures(agencyId: string): Promise<string[]> {
  const agency = await prisma.agency.findUnique({ where: { id: agencyId }, select: { features: true } });
  return agency?.features ?? [];
}

/** Run now for an agency: the tool must be on and the team must have switched Run now on. */
export function agencyMayRunNow(agency: { kind: string; features: string[] }, tool: RunNowTool): boolean {
  return agencyHasFeature(agency, RUN_NOW_TOOL_FEATURE[tool]) && agency.features.includes(runNowPermission(tool));
}

/** Portal Run now: the team always may; an agency viewer only with the switch on. */
export async function portalMayRunNow(me: PortalContext, tool: RunNowTool): Promise<boolean> {
  if (me.viewer === "team") return true;
  const agency = await prisma.agency.findUnique({
    where: { id: me.agencyId },
    select: { kind: true, features: true },
  });
  return !!agency && agencyMayRunNow(agency, tool);
}

/** Clients who may use this feature: those whose agency has it stored. */
export function featureClientWhere(feature: string): Prisma.ClientAccountWhereInput {
  return { agency: { features: { has: feature } } };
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
  if (!agency) return null;
  return agency.features;
}

/**
 * True when the switcher is on a white-label agency, so company-only pages
 * (Billing, Settings, project management) stay shut. Not about features: the
 * house agency is our own company, so its view keeps those pages.
 */
export async function scopeIsWhiteLabel(scope: string | null): Promise<boolean> {
  if (!scope) return false;
  const agency = await prisma.agency.findUnique({ where: { id: scope }, select: { kind: true } });
  return !!agency && agency.kind !== "HOUSE";
}

export async function scopeAllowsFeature(scope: string | null, feature: string): Promise<boolean> {
  const features = await scopedFeatures(scope);
  return features === null || features.includes(feature);
}
