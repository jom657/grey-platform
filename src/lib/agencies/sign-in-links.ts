// Sign-in links: the team sends one to an agency so the agency signs in to Google
// itself, without a MagnetOS login. A link is for one agency and one service,
// works once, lasts 7 days and can be cancelled. It never replaces a working
// login: the team disconnects first. Only the token's hash is stored.
import { createHash, randomBytes } from "crypto";
import prisma from "@/lib/prisma";
import { getPlatformConnection } from "@/lib/platform/connections";
import type { AgencyGoogleService } from "./google-oauth";

export const SIGN_IN_LINK_TTL_MS = 7 * 24 * 60 * 60 * 1000;
/** Marks an OAuth state that came from a link rather than a signed-in team member. */
export const LINK_USER_PREFIX = "link:";

export const hashSignInToken = (token: string) => createHash("sha256").update(token).digest("hex");

export function signInLinkUrl(token: string): string {
  return `${(process.env.NEXT_PUBLIC_APP_URL ?? "").replace(/\/+$/, "")}/connect/google/${token}`;
}

/** A new link; any open link for the same agency and service stops working. */
export async function createSignInLink(input: {
  agencyId: string;
  service: AgencyGoogleService;
  managerCustomerId?: string | null;
  createdById: string;
  now?: number;
}): Promise<{ token: string; expiresAt: Date }> {
  const now = input.now ?? Date.now();
  const token = randomBytes(24).toString("base64url");
  const expiresAt = new Date(now + SIGN_IN_LINK_TTL_MS);
  await prisma.$transaction([
    prisma.agencySignInLink.updateMany({
      where: { agencyId: input.agencyId, service: input.service, usedAt: null, cancelledAt: null },
      data: { cancelledAt: new Date(now) },
    }),
    prisma.agencySignInLink.create({
      data: {
        agencyId: input.agencyId,
        service: input.service,
        managerCustomerId: input.managerCustomerId || null,
        tokenHash: hashSignInToken(token),
        createdById: input.createdById,
        expiresAt,
      },
    }),
  ]);
  return { token, expiresAt };
}

export type OpenSignInLink = {
  id: string;
  agencyId: string;
  service: AgencyGoogleService;
  managerCustomerId: string | null;
  agencyName: string;
};

const isOpen = (l: { usedAt: Date | null; cancelledAt: Date | null; expiresAt: Date }, now: number) =>
  !l.usedAt && !l.cancelledAt && l.expiresAt.getTime() > now;

/** The link behind a token while it still works, for a white-label agency only. */
export async function findOpenSignInLink(token: string, now = Date.now()): Promise<OpenSignInLink | null> {
  if (!token) return null;
  const link = await prisma.agencySignInLink.findUnique({
    where: { tokenHash: hashSignInToken(token) },
    include: { agency: { select: { name: true, kind: true } } },
  });
  return link ? toOpen(link, now) : null;
}

export async function findOpenSignInLinkById(id: string, now = Date.now()): Promise<OpenSignInLink | null> {
  const link = await prisma.agencySignInLink.findUnique({
    where: { id },
    include: { agency: { select: { name: true, kind: true } } },
  });
  return link ? toOpen(link, now) : null;
}

function toOpen(
  link: {
    id: string;
    agencyId: string;
    service: string;
    managerCustomerId: string | null;
    usedAt: Date | null;
    cancelledAt: Date | null;
    expiresAt: Date;
    agency: { name: string; kind: string };
  },
  now: number,
): OpenSignInLink | null {
  if (!isOpen(link, now) || link.agency.kind !== "WHITE_LABEL") return null;
  if (link.service !== "GOOGLE_GBP" && link.service !== "GOOGLE_ADS") return null;
  return {
    id: link.id,
    agencyId: link.agencyId,
    service: link.service,
    managerCustomerId: link.managerCustomerId,
    agencyName: link.agency.name,
  };
}

/** A working login exists, so a link can't replace it (a broken one can be). */
export async function hasWorkingConnection(agencyId: string, service: AgencyGoogleService): Promise<boolean> {
  const c = await prisma.agencyConnection.findUnique({
    where: { agencyId_service: { agencyId, service } },
    select: { status: true },
  });
  return c?.status === "CONNECTED";
}

/**
 * Whether this agency's Google work for a service has a working login: its own
 * CONNECTED one, or (GBP only, and only with no own row at all) the platform grey
 * account. For display; hasWorkingConnection stays own-only so an agency on the
 * grey account can still connect its own login through a link.
 */
export async function hasWorkingGoogle(agencyId: string, service: AgencyGoogleService): Promise<boolean> {
  const own = await prisma.agencyConnection.findUnique({
    where: { agencyId_service: { agencyId, service } },
    select: { status: true },
  });
  if (own) return own.status === "CONNECTED";
  if (service !== "GOOGLE_GBP") return false;
  return !!(await getPlatformConnection("GOOGLE"));
}

/** Uses the link up. False when someone else got there first. */
export async function claimSignInLink(id: string, now = Date.now()): Promise<boolean> {
  const { count } = await prisma.agencySignInLink.updateMany({
    where: { id, usedAt: null, cancelledAt: null, expiresAt: { gt: new Date(now) } },
    data: { usedAt: new Date(now) },
  });
  return count === 1;
}

export async function cancelSignInLink(id: string, agencyId: string): Promise<void> {
  await prisma.agencySignInLink.updateMany({
    where: { id, agencyId, usedAt: null, cancelledAt: null },
    data: { cancelledAt: new Date() },
  });
}

/** Open links for the agency page. */
export async function listOpenSignInLinks(agencyId: string, now = Date.now()) {
  return prisma.agencySignInLink.findMany({
    where: { agencyId, usedAt: null, cancelledAt: null, expiresAt: { gt: new Date(now) } },
    orderBy: { createdAt: "desc" },
    select: { id: true, service: true, expiresAt: true, createdAt: true },
  });
}

/** When each service was last connected through a link, for the agency page. */
export async function lastLinkSignIns(agencyId: string) {
  const rows = await prisma.agencySignInLink.findMany({
    where: { agencyId, usedAt: { not: null } },
    orderBy: { usedAt: "desc" },
    select: { service: true, usedAt: true },
  });
  const out: Record<string, Date> = {};
  for (const r of rows) if (r.usedAt && !out[r.service]) out[r.service] = r.usedAt;
  return out;
}
