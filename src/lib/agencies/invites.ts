// Agency invites: a one-time link that adds a person to an agency's team.
// Email is off until launch, so the team (or the agency) copies the link and
// sends it themselves. The link lasts 7 days, works once, can be cancelled, and
// a resend cancels the old one. Only the token's sha256 is stored, so the URL is
// shown once, at creation. Opening /join/<token> never uses it (findOpenInvite);
// clicking Join signs in through the "agency-invite" provider, which claims it
// (claimAgencyInvite) and activates the user.
// The invited person is an AGENCY user, inactive until they join: the agency's
// OWNER when it has none yet (active, or invited with an open link), else STAFF.
// setAgencyOwner hands ownership to someone else. OWNER and STAFF have the same
// rights; the owner is who Health's "Owner invited" step looks for. Platform-only model (not tenantDb):
// callers pass the agency id from portalAuth() / requireAdminOrManager().
import { randomBytes } from "crypto";
import prisma from "@/lib/prisma";
import { hashSignInToken } from "./sign-in-links";

export const INVITE_TTL_MS = 7 * 24 * 60 * 60 * 1000;

export type InviteResult = { ok: true; url: string; userId: string } | { ok: false; error: string };
export type Result = { ok: true } | { ok: false; error: string };

const USED_ELSEWHERE = "This address is already used on the platform.";
const ALREADY_MEMBER = "Already on your team.";
const NOT_FOUND = "Person not found.";
const LAST_PERSON = "You can't remove the last person on this team.";
const NOT_ON_TEAM = "Invite them again first.";
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const TRY_AGAIN = "Please try again.";
const SERIALIZABLE = { isolationLevel: "Serializable" } as const;

type Tx = Pick<typeof prisma, "user" | "agencyInvite">;

/** A serialization failure (two writers at once) is a friendly retry, never a raw error. */
function isSerializationFailure(e: unknown): boolean {
  return (e as { code?: string })?.code === "P2034";
}

export function inviteUrl(token: string): string {
  return `${(process.env.NEXT_PUBLIC_APP_URL ?? "").replace(/\/+$/, "")}/join/${token}`;
}

const openWhere = (now: number) => ({ usedAt: null, cancelledAt: null, expiresAt: { gt: new Date(now) } });

/** True when the agency has an owner who is active or invited with an open link. */
async function agencyHasOwner(tx: Tx, agencyId: string, now: number): Promise<boolean> {
  const owners = await tx.user.findMany({
    where: { agencyId, role: "AGENCY", agencyRole: "OWNER" },
    select: { id: true, isActive: true },
  });
  if (owners.some((o) => o.isActive)) return true;
  if (owners.length === 0) return false;
  const open = await tx.agencyInvite.count({ where: { userId: { in: owners.map((o) => o.id) }, ...openWhere(now) } });
  return open > 0;
}

/** Cancels the user's open invites and stores a new one. Returns the link (shown once). */
async function issueInvite(tx: Tx, agencyId: string, userId: string, createdById: string, now: number): Promise<string> {
  const token = randomBytes(24).toString("base64url");
  await tx.agencyInvite.updateMany({
    where: { userId, usedAt: null, cancelledAt: null },
    data: { cancelledAt: new Date(now) },
  });
  await tx.agencyInvite.create({
    data: {
      agencyId,
      userId,
      tokenHash: hashSignInToken(token),
      createdById,
      expiresAt: new Date(now + INVITE_TTL_MS),
    },
  });
  return inviteUrl(token);
}

/**
 * Invites a person to the agency's team. A new address gets an inactive user,
 * OWNER when the agency has no owner yet, else STAFF; this agency's removed user is reused (active again only once they
 * join). Refuses an address any other user holds (team, client, another agency)
 * and an active member of this agency.
 */
export async function createAgencyInvite(
  agencyId: string,
  input: { email: string; name: string },
  createdById: string,
  now = Date.now(),
): Promise<InviteResult> {
  const email = String(input.email ?? "").trim().toLowerCase();
  const name = String(input.name ?? "").trim().slice(0, 120);
  if (!EMAIL_RE.test(email) || email.length > 254) return { ok: false, error: "Enter a valid email address." };
  if (!name) return { ok: false, error: "Enter their name." };
  try {
    return await prisma.$transaction(async (tx) => {
      const existing = await tx.user.findFirst({
        where: { email: { equals: email, mode: "insensitive" } },
        select: { id: true, role: true, agencyId: true, isActive: true },
      });
      let userId: string;
      const agencyRole = (await agencyHasOwner(tx, agencyId, now)) ? "STAFF" : "OWNER";
      if (existing) {
        if (existing.role !== "AGENCY" || existing.agencyId !== agencyId) return { ok: false, error: USED_ELSEWHERE } as const;
        if (existing.isActive) return { ok: false, error: ALREADY_MEMBER } as const;
        userId = existing.id;
        // A re-invite carries the name just entered (and ownership, when the agency has no owner).
        await tx.user.update({
          where: { id: existing.id },
          data: agencyRole === "OWNER" ? { name, agencyRole } : { name },
        });
      } else {
        const created = await tx.user.create({
          data: { email, name, role: "AGENCY", agencyId, agencyRole, isActive: false },
          select: { id: true },
        });
        userId = created.id;
      }
      const url = await issueInvite(tx, agencyId, userId, createdById, now);
      return { ok: true, url, userId } as const;
    }, SERIALIZABLE);
  } catch (e) {
    // Someone took the address at the same moment (unique email).
    if ((e as { code?: string }).code === "P2002") return { ok: false, error: USED_ELSEWHERE };
    if (isSerializationFailure(e)) return { ok: false, error: TRY_AGAIN };
    throw e;
  }
}

/** A new link for an invited (or removed) person of this agency; the old link stops working. */
export async function resendAgencyInvite(
  agencyId: string,
  userId: string,
  createdById: string,
  now = Date.now(),
): Promise<InviteResult> {
  try {
    // Serializable: two resends at once can't both leave an open link.
    return await prisma.$transaction(async (tx) => {
      const user = await tx.user.findUnique({
        where: { id: userId },
        select: { id: true, role: true, agencyId: true, isActive: true },
      });
      if (!user || user.role !== "AGENCY" || user.agencyId !== agencyId) return { ok: false, error: NOT_FOUND } as const;
      if (user.isActive) return { ok: false, error: ALREADY_MEMBER } as const;
      const url = await issueInvite(tx, agencyId, user.id, createdById, now);
      return { ok: true, url, userId: user.id } as const;
    }, SERIALIZABLE);
  } catch (e) {
    if (isSerializationFailure(e)) return { ok: false, error: TRY_AGAIN };
    throw e;
  }
}

/** Stops an open invite of this agency. Another agency's invite id changes nothing. */
export async function cancelAgencyInvite(agencyId: string, inviteId: string): Promise<Result> {
  const { count } = await prisma.agencyInvite.updateMany({
    where: { id: inviteId, agencyId, usedAt: null, cancelledAt: null },
    data: { cancelledAt: new Date() },
  });
  return count === 1 ? { ok: true } : { ok: false, error: "This invite is no longer active." };
}

/** Thrown inside claimAgencyInvite's transaction so a failed activation rolls the claim back. */
class InviteActivationFailed extends Error {}

/**
 * Uses the invite up and activates its user, in one transaction. The claim is a
 * single conditional update (open + unexpired), so of two racing clicks only
 * one wins. Null for an unknown, used, cancelled or expired token. If the user
 * can't be activated the transaction is rolled back, so the invite stays usable.
 */
export async function claimAgencyInvite(token: string, now = Date.now()): Promise<{ userId: string; agencyId: string } | null> {
  if (typeof token !== "string" || !token) return null;
  const tokenHash = hashSignInToken(token);
  try {
    return await prisma.$transaction(async (tx) => {
      const { count } = await tx.agencyInvite.updateMany({
        where: { tokenHash, ...openWhere(now) },
        data: { usedAt: new Date(now) },
      });
      if (count !== 1) return null;
      const invite = await tx.agencyInvite.findUnique({ where: { tokenHash }, select: { userId: true, agencyId: true } });
      if (!invite) throw new InviteActivationFailed();
      // Only the invite's own agency user is activated (never a team or client user).
      const activated = await tx.user.updateMany({
        where: { id: invite.userId, role: "AGENCY", agencyId: invite.agencyId },
        data: { isActive: true },
      });
      if (activated.count !== 1) throw new InviteActivationFailed();
      return { userId: invite.userId, agencyId: invite.agencyId };
    });
  } catch (e) {
    if (e instanceof InviteActivationFailed) return null;
    throw e;
  }
}

/** The agency's brand name for the join page while the invite is open. Never claims. */
export async function findOpenInvite(token: string, now = Date.now()): Promise<{ agencyName: string } | null> {
  if (typeof token !== "string" || !token) return null;
  const invite = await prisma.agencyInvite.findUnique({
    where: { tokenHash: hashSignInToken(token) },
    select: { agencyId: true, usedAt: true, cancelledAt: true, expiresAt: true },
  });
  if (!invite || invite.usedAt || invite.cancelledAt || invite.expiresAt.getTime() <= now) return null;
  const agency = await prisma.agency.findUnique({ where: { id: invite.agencyId }, select: { brandName: true } });
  const agencyName = agency?.brandName?.trim();
  return agencyName ? { agencyName } : null;
}

/**
 * Takes a person off the agency's team: inactive (agencyAuth() refuses them at
 * once) and their open invites cancelled. The last active person can't be
 * removed, whoever asks. actorUserId: who asked (kept for callers' audit; a
 * person may remove themselves unless they are the last).
 */
export async function removeAgencyUser(agencyId: string, userId: string, actorUserId: string): Promise<Result> {
  void actorUserId;
  try {
    return await prisma.$transaction(
      async (tx) => {
        const user = await tx.user.findUnique({
          where: { id: userId },
          select: { id: true, role: true, agencyId: true, isActive: true, agencyRole: true },
        });
        if (!user || user.role !== "AGENCY" || user.agencyId !== agencyId) return { ok: false, error: NOT_FOUND } as const;
        if (user.isActive) {
          const active = await tx.user.count({ where: { agencyId, role: "AGENCY", isActive: true } });
          if (active <= 1) return { ok: false, error: LAST_PERSON } as const;
          await tx.user.update({ where: { id: user.id }, data: { isActive: false } });
        }
        // A removed owner is no longer the owner: Health asks for a new one and the next invite becomes it.
        if (user.agencyRole === "OWNER") await tx.user.update({ where: { id: user.id }, data: { agencyRole: "STAFF" } });
        await tx.agencyInvite.updateMany({
          where: { userId: user.id, usedAt: null, cancelledAt: null },
          data: { cancelledAt: new Date() },
        });
        return { ok: true } as const;
      },
      // Two people removing each other at once can't both pass the last-person check.
      SERIALIZABLE,
      );
  } catch (e) {
    if (isSerializationFailure(e)) return { ok: false, error: TRY_AGAIN };
    throw e;
  }
}

/**
 * Makes this agency's person the owner and everyone else STAFF (one owner per
 * agency). The person must be on the team: active, or invited with an open link.
 */
export async function setAgencyOwner(agencyId: string, userId: string, now = Date.now()): Promise<Result> {
  try {
    return await prisma.$transaction(async (tx) => {
      const user = await tx.user.findUnique({
        where: { id: userId },
        select: { id: true, role: true, agencyId: true, isActive: true },
      });
      if (!user || user.role !== "AGENCY" || user.agencyId !== agencyId) return { ok: false, error: NOT_FOUND } as const;
      if (!user.isActive) {
        const open = await tx.agencyInvite.count({ where: { userId: user.id, ...openWhere(now) } });
        if (open === 0) return { ok: false, error: NOT_ON_TEAM } as const;
      }
      await tx.user.updateMany({
        where: { agencyId, role: "AGENCY", agencyRole: "OWNER" },
        data: { agencyRole: "STAFF" },
      });
      await tx.user.update({ where: { id: user.id }, data: { agencyRole: "OWNER" } });
      return { ok: true } as const;
    }, SERIALIZABLE);
  } catch (e) {
    if (isSerializationFailure(e)) return { ok: false, error: TRY_AGAIN };
    throw e;
  }
}

export type AgencyUserRow = {
  id: string;
  name: string | null;
  email: string;
  status: "ACTIVE" | "INVITED" | "REMOVED";
  lastSignInAt: Date | null;
  /** Ever signed in or accepted an invite. A REMOVED row that never joined is an expired invite. */
  everJoined: boolean;
  /** The open invite's id (for Cancel), else null. */
  openInviteId: string | null;
  /** The agency's owner (agencyRole OWNER). */
  owner: boolean;
};

/** The agency's own AGENCY user (any status), else null. For ownership checks in portal actions. */
export async function findAgencyUser(
  agencyId: string,
  userId: string,
): Promise<{ id: string; name: string | null; email: string; isActive: boolean } | null> {
  if (!userId) return null;
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { id: true, name: true, email: true, isActive: true, role: true, agencyId: true },
  });
  if (!user || user.role !== "AGENCY" || user.agencyId !== agencyId) return null;
  return { id: user.id, name: user.name, email: user.email, isActive: user.isActive };
}

/** True when the invite belongs to this agency. */
export async function agencyOwnsInvite(agencyId: string, inviteId: string): Promise<boolean> {
  if (!inviteId) return false;
  const invite = await prisma.agencyInvite.findUnique({ where: { id: inviteId }, select: { agencyId: true } });
  return invite?.agencyId === agencyId;
}

/**
 * The agency's people. ACTIVE = active user; INVITED = inactive with an open
 * invite; REMOVED = inactive without one. lastSignInAt = the newer of their
 * last used email code and their used invite.
 */
export async function listAgencyUsers(agencyId: string, now = Date.now()): Promise<AgencyUserRow[]> {
  const users = await prisma.user.findMany({
    where: { agencyId, role: "AGENCY" },
    select: { id: true, name: true, email: true, isActive: true, agencyRole: true },
    orderBy: { createdAt: "asc" },
  });
  if (users.length === 0) return [];
  const ids = users.map((u) => u.id);
  const emails = users.map((u) => u.email.toLowerCase());
  const [invites, codes] = await Promise.all([
    prisma.agencyInvite.findMany({
      where: { agencyId, userId: { in: ids } },
      select: { id: true, userId: true, usedAt: true, cancelledAt: true, expiresAt: true },
    }),
    prisma.emailVerificationCode.findMany({
      where: { email: { in: emails }, consumedAt: { not: null } },
      select: { email: true, consumedAt: true },
    }),
  ]);
  const open = new Map<string, string>();
  const last = new Map<string, number>();
  const bump = (key: string, at: Date | null) => {
    if (at && at.getTime() > (last.get(key) ?? 0)) last.set(key, at.getTime());
  };
  for (const i of invites) {
    if (!i.usedAt && !i.cancelledAt && i.expiresAt.getTime() > now) open.set(i.userId, i.id);
    bump(`u:${i.userId}`, i.usedAt);
  }
  for (const c of codes) bump(`e:${c.email.toLowerCase()}`, c.consumedAt);
  return users.map((u) => {
    const at = Math.max(last.get(`u:${u.id}`) ?? 0, last.get(`e:${u.email.toLowerCase()}`) ?? 0);
    return {
      id: u.id,
      name: u.name,
      email: u.email,
      status: u.isActive ? "ACTIVE" : open.has(u.id) ? "INVITED" : "REMOVED",
      lastSignInAt: at ? new Date(at) : null,
      everJoined: at > 0,
      openInviteId: open.get(u.id) ?? null,
      owner: u.agencyRole === "OWNER",
    };
  });
}
