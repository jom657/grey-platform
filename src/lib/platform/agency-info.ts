import prisma from "@/lib/prisma";
import { ANALYTICS_FEATURE } from "@/lib/analytics-store/feature";

// Small platform-side reads the portal needs for models tenantDb refuses
// (Agency, LsaAutomationConfig). Each returns only the fields named here.

/** The agency's stored feature keys (the house agency too: no implicit features). */
export async function getAgencyFeatures(agencyId: string): Promise<string[]> {
  const agency = await prisma.agency.findUnique({ where: { id: agencyId }, select: { features: true } });
  return agency?.features ?? [];
}

/**
 * The agency's analytics store key and whether tool:analytics is on. Same
 * gate as the team reader (loadStoreClients): the feature key, no HOUSE exception.
 */
export async function getAgencyAnalytics(agencyId: string): Promise<{ analyticsKey: number; enabled: boolean } | null> {
  const agency = await prisma.agency.findUnique({ where: { id: agencyId }, select: { analyticsKey: true, features: true } });
  if (!agency) return null;
  return { analyticsKey: agency.analyticsKey, enabled: agency.features.includes(ANALYTICS_FEATURE) };
}

/**
 * Whether LSA auto-reply is on for any of a client's LSA customer ids
 * (comma-separated, as stored on ClientAccount). Call only after the client
 * was found through tenantDb. Reads `enabled` and nothing else.
 */
export async function lsaEnabledFor(lsaCustomerIds: string | null): Promise<boolean | null> {
  const ids = (lsaCustomerIds ?? "").split(",").map((s) => s.replace(/\D/g, "")).filter(Boolean);
  if (ids.length === 0) return null;
  const rows = await prisma.lsaAutomationConfig.findMany({ where: { lsaCustomerId: { in: ids } }, select: { enabled: true } });
  if (rows.length === 0) return null;
  return rows.some((r) => r.enabled);
}
