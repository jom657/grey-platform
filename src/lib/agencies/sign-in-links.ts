// Sign-in links: the team sends one so someone signs in to Google themselves,
// without a platform login. Two kinds, one model (AgencySignInLink):
// - agency link: one agency + one service (GBP, Ads); the grant is the agency's
//   AgencyConnection.
// - per-client link (B4, clientAccountId set): one client + one service (GBP,
//   Ads, GA, Search Console); the grant is the client's own ClientConnection in
//   B2's shape ({ refreshToken, accountEmail? }), read by resolveClientLogin.
// Either works once, lasts 7 days and can be cancelled, and never replaces a
// working login (a BROKEN or reconnect-needed one is fine). Only the token's
// hash is stored. Every Google sign-in is on the platform OAuth client.
import { createHash, randomBytes } from "crypto";
import prisma from "@/lib/prisma";
import { encryptKey } from "@/lib/agents/security/crypto";
import { AgencyConnectionError } from "./connections";
import { ClientLoginError, pickLogin } from "@/lib/platform/client-login";
import { isClientGoogleService, type ClientGoogleService } from "./constants";
import { googleReconnectNeeded, oauthClientFor, type AgencyGoogleService } from "./google-oauth";

export const SIGN_IN_LINK_TTL_MS = 7 * 24 * 60 * 60 * 1000;
/**
 * An agency link for the reporting login (AgencyGoogleLogin: GA, Search Console and
 * the other read scopes in one grant). Not an AgencyConnection service: the callback
 * saves it with saveReportingLogin. It adds a login (one per address), so it never
 * needs a "won't replace a working login" check.
 */
export const REPORTING_LINK_SERVICE = "REPORTING" as const;
/** Marks an OAuth state that came from a link rather than a signed-in team member. */
export const LINK_USER_PREFIX = "link:";

export const hashSignInToken = (token: string) => createHash("sha256").update(token).digest("hex");

export function signInLinkUrl(token: string): string {
  return `${(process.env.NEXT_PUBLIC_APP_URL ?? "").replace(/\/+$/, "")}/connect/google/${token}`;
}

/** A new agency link; any open agency link for the same agency and service stops working. */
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
      where: { agencyId: input.agencyId, clientAccountId: null, service: input.service, usedAt: null, cancelledAt: null },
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

/** A new reporting link for an agency; any open reporting link for that agency stops working. */
export async function createReportingSignInLink(input: {
  agencyId: string;
  createdById: string;
  now?: number;
}): Promise<{ token: string; expiresAt: Date }> {
  const now = input.now ?? Date.now();
  const token = randomBytes(24).toString("base64url");
  const expiresAt = new Date(now + SIGN_IN_LINK_TTL_MS);
  await prisma.$transaction([
    prisma.agencySignInLink.updateMany({
      where: { agencyId: input.agencyId, clientAccountId: null, service: REPORTING_LINK_SERVICE, usedAt: null, cancelledAt: null },
      data: { cancelledAt: new Date(now) },
    }),
    prisma.agencySignInLink.create({
      data: {
        agencyId: input.agencyId,
        service: REPORTING_LINK_SERVICE,
        tokenHash: hashSignInToken(token),
        createdById: input.createdById,
        expiresAt,
      },
    }),
  ]);
  return { token, expiresAt };
}

export type OpenSignInLink =
  | {
      kind: "agency";
      id: string;
      agencyId: string;
      service: "GOOGLE_GBP" | "GOOGLE_ADS" | typeof REPORTING_LINK_SERVICE;
      managerCustomerId: string | null;
      agencyName: string;
      clientAccountId: null;
      clientName: null;
    }
  | {
      kind: "client";
      id: string;
      agencyId: string;
      service: ClientGoogleService;
      managerCustomerId: null;
      agencyName: string;
      clientAccountId: string;
      clientName: string;
    };

const LINK_INCLUDE = {
  agency: { select: { name: true, kind: true } },
  clientAccount: { select: { businessName: true } },
} as const;

const isOpen = (l: { usedAt: Date | null; cancelledAt: Date | null; expiresAt: Date }, now: number) =>
  !l.usedAt && !l.cancelledAt && l.expiresAt.getTime() > now;

/** The link behind a token while it still works. */
export async function findOpenSignInLink(token: string, now = Date.now()): Promise<OpenSignInLink | null> {
  if (!token) return null;
  const link = await prisma.agencySignInLink.findUnique({
    where: { tokenHash: hashSignInToken(token) },
    include: LINK_INCLUDE,
  });
  return link ? toOpen(link, now) : null;
}

export async function findOpenSignInLinkById(id: string, now = Date.now()): Promise<OpenSignInLink | null> {
  const link = await prisma.agencySignInLink.findUnique({
    where: { id },
    include: LINK_INCLUDE,
  });
  return link ? toOpen(link, now) : null;
}

function toOpen(
  link: {
    id: string;
    agencyId: string;
    clientAccountId?: string | null;
    service: string;
    managerCustomerId: string | null;
    usedAt: Date | null;
    cancelledAt: Date | null;
    expiresAt: Date;
    agency: { name: string; kind: string };
    clientAccount?: { businessName: string } | null;
  },
  now: number,
): OpenSignInLink | null {
  if (!isOpen(link, now)) return null;
  if (link.clientAccountId) {
    if (!isClientGoogleService(link.service) || !link.clientAccount) return null;
    return {
      kind: "client",
      id: link.id,
      agencyId: link.agencyId,
      service: link.service,
      managerCustomerId: null,
      agencyName: link.agency.name,
      clientAccountId: link.clientAccountId,
      clientName: link.clientAccount.businessName,
    };
  }
  if (link.service !== "GOOGLE_GBP" && link.service !== "GOOGLE_ADS" && link.service !== REPORTING_LINK_SERVICE) {
    return null;
  }
  return {
    kind: "agency",
    id: link.id,
    agencyId: link.agencyId,
    service: link.service,
    managerCustomerId: link.managerCustomerId,
    agencyName: link.agency.name,
    clientAccountId: null,
    clientName: null,
  };
}

/** CONNECTED on the platform client. A BROKEN or reconnect-needed login isn't working. */
const working = (service: string, c: { status: string; oauthClientId: string | null } | null) =>
  c?.status === "CONNECTED" && !googleReconnectNeeded(service, c.oauthClientId);

/** A working login exists, so a link can't replace it (a broken or reconnect-needed one can be). */
export async function hasWorkingConnection(agencyId: string, service: AgencyGoogleService): Promise<boolean> {
  const c = await prisma.agencyConnection.findUnique({
    where: { agencyId_service: { agencyId, service } },
    select: { status: true, oauthClientId: true },
  });
  return working(service, c);
}

/** The client's own login is working, so a per-client link can't replace it. */
export async function hasWorkingClientConnection(clientAccountId: string, service: ClientGoogleService): Promise<boolean> {
  const c = await prisma.clientConnection.findUnique({
    where: { clientAccountId_service: { clientAccountId, service } },
    select: { status: true, oauthClientId: true },
  });
  return working(service, c);
}

export type ClientLinkResult = { ok: true; token: string; expiresAt: Date } | { ok: false; error: string };

/**
 * A per-client link. The link's agency is always the client's own (read here,
 * never passed in). actorAgencyId: set when an agency user asks; it may only
 * make links for its own clients. Any open link for the same client and service
 * stops working.
 */
export async function createClientSignInLink(input: {
  clientAccountId: string;
  service: ClientGoogleService;
  createdById: string;
  actorAgencyId?: string;
  now?: number;
}): Promise<ClientLinkResult> {
  if (!isClientGoogleService(input.service)) {
    return { ok: false, error: "Client sign-in links work for GBP, Google Ads, Analytics and Search Console only" };
  }
  if (!oauthClientFor(input.service)) return { ok: false, error: "Google sign-in isn't set up in this environment" };
  const client = await prisma.clientAccount.findUnique({
    where: { id: input.clientAccountId },
    select: { id: true, agencyId: true },
  });
  if (!client || (input.actorAgencyId !== undefined && client.agencyId !== input.actorAgencyId)) {
    return { ok: false, error: "Client not found" };
  }
  if (await hasWorkingClientConnection(client.id, input.service)) {
    return { ok: false, error: "The client's own login is already connected. Disconnect it first." };
  }
  const now = input.now ?? Date.now();
  const token = randomBytes(24).toString("base64url");
  const expiresAt = new Date(now + SIGN_IN_LINK_TTL_MS);
  await prisma.$transaction([
    prisma.agencySignInLink.updateMany({
      where: { clientAccountId: client.id, service: input.service, usedAt: null, cancelledAt: null },
      data: { cancelledAt: new Date(now) },
    }),
    prisma.agencySignInLink.create({
      data: {
        agencyId: client.agencyId,
        clientAccountId: client.id,
        service: input.service,
        tokenHash: hashSignInToken(token),
        createdById: input.createdById,
        expiresAt,
      },
    }),
  ]);
  return { ok: true, token, expiresAt };
}

/**
 * Stores a per-client grant in ClientConnection (B2's secrets shape). Never
 * overwrites a working login: the write itself only touches a row that isn't
 * CONNECTED on the platform client, and a concurrent create loses on the unique
 * key. Returns false when a working login was already there.
 */
export async function saveClientGrant(
  clientAccountId: string,
  service: ClientGoogleService,
  grant: { refreshToken: string; email: string | null; oauthClientId: string },
): Promise<boolean> {
  const secrets: Record<string, string> = { refreshToken: grant.refreshToken };
  if (grant.email) secrets.accountEmail = grant.email;
  const data = {
    secretsEnc: encryptKey(JSON.stringify(secrets)),
    status: "CONNECTED",
    lastError: null,
    accountEmail: grant.email,
    oauthClientId: grant.oauthClientId,
  };
  const existing = await prisma.clientConnection.findUnique({
    where: { clientAccountId_service: { clientAccountId, service } },
    select: { id: true, status: true, oauthClientId: true },
  });
  if (existing) {
    if (working(service, existing)) return false;
    const platformId = oauthClientFor(service)?.id ?? "";
    const { count } = await prisma.clientConnection.updateMany({
      where: {
        clientAccountId,
        service,
        // Only a row that isn't working: not CONNECTED, or not on the service's OAuth client.
        OR: [{ status: { not: "CONNECTED" } }, { oauthClientId: null }, { oauthClientId: { not: platformId } }],
      },
      data,
    });
    return count === 1;
  }
  try {
    await prisma.clientConnection.create({ data: { clientAccountId, service, ...data } });
    return true;
  } catch (e) {
    if ((e as { code?: string }).code === "P2002") return false;
    throw e;
  }
}

/**
 * Whether this agency's Google work for a service has a working login: the
 * resolver's own walk without a client (pickLogin: own login → grey, a BROKEN or
 * reconnect-needed own login stops it, grey Ads needs the grey Ads manager). For
 * display; hasWorkingConnection stays own-only so an agency on the grey account
 * can still connect its own login through a link.
 */
export async function hasWorkingGoogle(agencyId: string, service: AgencyGoogleService): Promise<boolean> {
  try {
    await pickLogin({ agencyId, service });
    return true;
  } catch (err) {
    if (err instanceof ClientLoginError || err instanceof AgencyConnectionError) return false;
    throw err;
  }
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
    where: { id, agencyId, clientAccountId: null, usedAt: null, cancelledAt: null },
    data: { cancelledAt: new Date() },
  });
}

export async function cancelClientSignInLink(id: string, clientAccountId: string): Promise<void> {
  await prisma.agencySignInLink.updateMany({
    where: { id, clientAccountId, usedAt: null, cancelledAt: null },
    data: { cancelledAt: new Date() },
  });
}

/** Open agency links for the agency page (per-client links belong to the client's page). */
export async function listOpenSignInLinks(agencyId: string, now = Date.now()) {
  return prisma.agencySignInLink.findMany({
    where: { agencyId, clientAccountId: null, usedAt: null, cancelledAt: null, expiresAt: { gt: new Date(now) } },
    orderBy: { createdAt: "desc" },
    select: { id: true, service: true, expiresAt: true, createdAt: true },
  });
}

/** When each service was last connected through an agency link, for the agency page. */
export async function lastLinkSignIns(agencyId: string) {
  const rows = await prisma.agencySignInLink.findMany({
    where: { agencyId, clientAccountId: null, usedAt: { not: null } },
    orderBy: { usedAt: "desc" },
    select: { service: true, usedAt: true },
  });
  const out: Record<string, Date> = {};
  for (const r of rows) if (r.usedAt && !out[r.service]) out[r.service] = r.usedAt;
  return out;
}
