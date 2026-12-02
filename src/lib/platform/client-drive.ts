// Which Google Drive a client's files go through (Task B0): the owning agency's own
// Drive login (AgencyConnection GOOGLE_DRIVE) → the platform grey account's Drive →
// refused. A BROKEN own login is refused; it never drops to grey. Work with no
// client belongs to the house agency. There is no server-setting Drive. Only the
// house agency can connect its own Drive for now (agencyMayConnect): white-label
// client folders are created in the grey Drive, so white-label Drive work stays
// there.
import { google, type drive_v3 } from "googleapis";
import prisma from "@/lib/prisma";
import { AgencyConnectionError } from "@/lib/agencies/connections";
import { HOUSE_AGENCY_ID, agencyMayConnect } from "@/lib/agencies/constants";
import { resolveAgencyGoogle, type AgencyGoogleLogin } from "@/lib/agencies/google";
import { googleClientFor } from "@/lib/agencies/google-oauth";
import { PlatformConnectionError, getPlatformConnection } from "@/lib/platform/connections";
import { getPlatformGoogleToken } from "@/lib/platform/google";
import { outboundAllowed } from "@/lib/platform/outbound";

/** Whose files: a client, a project (via its own agency), or null for house/internal work. */
export type DriveOwner = { clientAccountId: string | null } | { projectId: string } | null;

/** Which login the Drive runs on: the agency's own, or the platform grey account. */
export type DriveAccount = "agency" | "platform";

export type ClientDrive = {
  account: DriveAccount;
  drive: drive_v3.Drive;
  /** The Google address behind it (folders must be shared with it); null when unknown. */
  accountEmail: string | null;
  /** Bearer token for raw Drive fetches (thumbnails, streams, resumable uploads). */
  accessToken(): Promise<string>;
};

/** No Drive for this owner: no login (own or grey), a broken own login, or blocked by OUTBOUND_MODE. */
export class DriveAccountError extends Error {
  constructor(
    message: string,
    readonly account: DriveAccount | null,
  ) {
    super(message);
    this.name = "DriveAccountError";
  }
}

/** The agency whose Drive serves this owner. Owner-less work, and a client-less id, is the house agency's. */
export async function driveAgencyFor(owner: DriveOwner): Promise<string> {
  if (!owner) return HOUSE_AGENCY_ID;
  if ("projectId" in owner) {
    const p = await prisma.project.findUnique({ where: { id: owner.projectId }, select: { agencyId: true } });
    if (!p) throw new Error("Project not found");
    // The project's own agency: a client-less project keeps the agency it belongs to.
    return p.agencyId;
  }
  if (!owner.clientAccountId) return HOUSE_AGENCY_ID;
  const c = await prisma.clientAccount.findUnique({ where: { id: owner.clientAccountId }, select: { agencyId: true } });
  if (!c) throw new Error("Client not found");
  return c.agencyId;
}

/** True when the owner is the house agency's (Magnet's results folder layout, not a login choice). */
export async function isHouseOwner(owner: DriveOwner): Promise<boolean> {
  const agencyId = await driveAgencyFor(owner);
  if (agencyId === HOUSE_AGENCY_ID) return true;
  const a = await prisma.agency.findUnique({ where: { id: agencyId }, select: { kind: true } });
  return a?.kind === "HOUSE";
}

/** The grey account as a Drive login (white-label agencies' client folders live there). */
async function greyDriveLogin(): Promise<AgencyGoogleLogin> {
  const accessToken = await getPlatformGoogleToken();
  const conn = await getPlatformConnection("GOOGLE");
  return { kind: "GREY", accessToken, accountEmail: conn?.accountEmail ?? null };
}

/**
 * The Drive login for an agency: the house agency resolves own → grey; a
 * white-label agency always uses the grey Drive, where its client folders are
 * created, even if an own Drive row exists (it can't connect one: agencyMayConnect).
 */
async function driveLoginFor(agencyId: string): Promise<AgencyGoogleLogin> {
  const agency =
    agencyId === HOUSE_AGENCY_ID
      ? { kind: "HOUSE" }
      : await prisma.agency.findUnique({ where: { id: agencyId }, select: { kind: true } });
  if (!agency) throw new DriveAccountError("Agency not found", null);
  return agencyMayConnect(agency.kind, "GOOGLE_DRIVE") ? resolveAgencyGoogle(agencyId, "GOOGLE_DRIVE") : greyDriveLogin();
}

/** An agency's Drive (house: own → grey; white label: grey), without the OUTBOUND_MODE check. Callers check it. */
export async function agencyDrive(agencyId: string): Promise<ClientDrive> {
  let login;
  try {
    login = await driveLoginFor(agencyId);
  } catch (err) {
    if (err instanceof AgencyConnectionError) {
      throw new DriveAccountError("This agency's Drive login is broken or missing, so Drive work is off", "agency");
    }
    if (err instanceof PlatformConnectionError) {
      throw new DriveAccountError("No Drive login: connect the agency's Drive or the platform Google account", "platform");
    }
    throw err;
  }
  const client = googleClientFor("GOOGLE_DRIVE");
  if (!client) throw new DriveAccountError("Google sign-in isn't set up (PLATFORM_GOOGLE_CLIENT_ID)", null);
  const account: DriveAccount = login.kind === "AGENCY" ? "agency" : "platform";
  const auth = new google.auth.OAuth2(client.id, client.secret);
  auth.setCredentials({ access_token: login.accessToken });
  return {
    account,
    drive: google.drive({ version: "v3", auth }),
    accountEmail: login.accountEmail,
    accessToken: async () => (await driveLoginFor(agencyId)).accessToken,
  };
}

/**
 * The Drive for this owner. `target` is the folder or file the call is about,
 * checked against OUTBOUND_MODE before any token is fetched (fetching one is
 * itself a Google call and can mark a login broken).
 */
export async function getClientDrive(owner: DriveOwner, target: string): Promise<ClientDrive> {
  const agencyId = await driveAgencyFor(owner);
  if (!outboundAllowed("drive", target)) {
    throw new DriveAccountError("Drive is off (OUTBOUND_MODE)", null);
  }
  return agencyDrive(agencyId);
}

/** Best-effort variant: null (logged) instead of throwing when there's no Drive for this owner. */
export async function clientDriveOrNull(owner: DriveOwner, target: string, label: string): Promise<ClientDrive | null> {
  try {
    return await getClientDrive(owner, target);
  } catch (err) {
    if (!(err instanceof DriveAccountError)) throw err;
    console.warn(`[${label}] ${err.message}`);
    return null;
  }
}
