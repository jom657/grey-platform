// Which Google Drive a client's files go through. HOUSE-agency clients (and work
// with no client) use Magnet's env Drive; every other agency's clients use the
// platform grey account's Drive (agencies have no Drive login of their own).
// No grey account → refused. The env Drive is never the fallback for agency work.
import type { drive_v3 } from "googleapis";
import prisma from "@/lib/prisma";
import { getDriveAccessToken, getDriveClient } from "@/lib/google-drive";
import { getPlatformDriveClient, getPlatformGoogleToken } from "@/lib/platform/google";
import { outboundAllowed } from "@/lib/platform/outbound";

/** Whose files: a client, a project (via its client), or null for house/internal work. */
export type DriveOwner = { clientAccountId: string | null } | { projectId: string } | null;

export type DriveAccount = "house" | "platform";

export type ClientDrive = {
  account: DriveAccount;
  drive: drive_v3.Drive;
  /** Bearer token for raw Drive fetches (thumbnails, streams, resumable uploads). */
  accessToken(): Promise<string>;
};

/** No Drive for this owner: not configured, grey account missing, or blocked by OUTBOUND_MODE. */
export class DriveAccountError extends Error {
  constructor(
    message: string,
    readonly account: DriveAccount,
  ) {
    super(message);
    this.name = "DriveAccountError";
  }
}

/** "house" for HOUSE-agency clients and owner-less work; "platform" for every other agency. */
export async function driveAccountFor(owner: DriveOwner): Promise<DriveAccount> {
  if (!owner) return "house";
  let kind: string | undefined;
  if ("projectId" in owner) {
    const p = await prisma.project.findUnique({
      where: { id: owner.projectId },
      select: { clientAccount: { select: { agency: { select: { kind: true } } } } },
    });
    if (!p) throw new Error("Project not found");
    // A project with no client is internal work: the house agency's.
    kind = p.clientAccount?.agency.kind ?? "HOUSE";
  } else {
    if (!owner.clientAccountId) return "house";
    const c = await prisma.clientAccount.findUnique({
      where: { id: owner.clientAccountId },
      select: { agency: { select: { kind: true } } },
    });
    if (!c) throw new Error("Client not found");
    kind = c.agency.kind;
  }
  return kind === "HOUSE" ? "house" : "platform";
}

/**
 * The Drive for this owner. `target` is the folder or file the call is about,
 * checked against OUTBOUND_MODE before any grey token is fetched (fetching one
 * is itself a Google call and can mark the grey account broken).
 */
export async function getClientDrive(owner: DriveOwner, target: string): Promise<ClientDrive> {
  const account = await driveAccountFor(owner);
  if (account === "house") {
    const drive = getDriveClient();
    if (!drive) throw new DriveAccountError("Google Drive is not configured", "house");
    return {
      account,
      drive,
      accessToken: async () => {
        const t = await getDriveAccessToken();
        if (!t) throw new DriveAccountError("Google Drive is not configured", "house");
        return t;
      },
    };
  }
  if (!outboundAllowed("drive", target)) {
    throw new DriveAccountError("Drive is off for agency clients (OUTBOUND_MODE)", "platform");
  }
  const drive = await getPlatformDriveClient();
  if (!drive) throw new DriveAccountError("The platform Google account isn't connected, so agency Drive work is off", "platform");
  return { account, drive, accessToken: () => getPlatformGoogleToken() };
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
