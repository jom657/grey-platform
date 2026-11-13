import { cookies } from "next/headers";
import type { Prisma } from "@prisma/client";
import prisma from "@/lib/prisma";
import { AGENCY_SCOPE_COOKIE, HOUSE_AGENCY_ID } from "./constants";

/**
 * Which agency the signed-in team member is looking at; null = all agencies.
 *
 * This only changes what a person sees. It's not access control (every team
 * member can see every agency) and nothing that runs on its own may use it:
 * outside a request it's always null.
 */
export async function getAgencyScope(): Promise<string | null> {
  let value: string | undefined;
  try {
    value = (await cookies()).get(AGENCY_SCOPE_COOKIE)?.value;
  } catch (err) {
    if ((err as { digest?: string }).digest === "DYNAMIC_SERVER_USAGE") throw err;
    return null;
  }
  if (!value) return null;

  // Imported here so code that only needs the filters doesn't load next-auth.
  const { auth } = await import("@/lib/auth");
  const session = await auth();
  if (!session?.user?.id) return null;
  const user = await prisma.user.findUnique({
    where: { id: session.user.id },
    select: { role: true },
  });
  if (!user || user.role === "CLIENT") return null;

  const agency = await prisma.agency.findUnique({ where: { id: value }, select: { id: true } });
  return agency?.id ?? null;
}

export function clientScopeWhere(scope: string | null): Prisma.ClientAccountWhereInput {
  return scope ? { agencyId: scope } : {};
}

/** Internal projects have no client, so they count as the house agency's. */
export function projectScopeWhere(scope: string | null): Prisma.ProjectWhereInput {
  if (!scope) return {};
  if (scope === HOUSE_AGENCY_ID) {
    return { OR: [{ clientAccount: { agencyId: scope } }, { clientAccountId: null }] };
  }
  return { clientAccount: { agencyId: scope } };
}

/** For records that point at a client, spread into their where. */
export function viaClientScope(scope: string | null): { clientAccount?: { agencyId: string } } {
  return scope ? { clientAccount: { agencyId: scope } } : {};
}

/** The agency's client ids; null means all agencies, so don't filter. */
export async function scopedClientIds(scope: string | null): Promise<Set<string> | null> {
  if (!scope) return null;
  const rows = await prisma.clientAccount.findMany({
    where: { agencyId: scope },
    select: { id: true },
  });
  return new Set(rows.map((r) => r.id));
}

/**
 * Which analytics clients the switcher's view covers; null means all agencies.
 * Magnet also keeps analytics clients with no client account, since only a
 * client account can put one under a white-label agency.
 */
export async function magnetClientFilter(scope: string | null): Promise<((id: number) => boolean) | null> {
  if (!scope) return null;
  const isHouse = scope === HOUSE_AGENCY_ID;
  const rows = await prisma.clientAccount.findMany({
    where: {
      agencyId: isHouse ? { not: HOUSE_AGENCY_ID } : scope,
      magnetClientId: { not: null },
    },
    select: { magnetClientId: true },
  });
  const ids = new Set(rows.map((r) => r.magnetClientId));
  return (id) => ids.has(id) !== isHouse;
}

/** The agency's linked analytics clients; null means all agencies, so don't filter. */
export async function scopedMagnetClientIds(scope: string | null): Promise<Set<number> | null> {
  if (!scope) return null;
  const rows = await prisma.clientAccount.findMany({
    where: { agencyId: scope, magnetClientId: { not: null } },
    select: { magnetClientId: true },
  });
  return new Set(rows.flatMap((r) => (r.magnetClientId == null ? [] : [r.magnetClientId])));
}
