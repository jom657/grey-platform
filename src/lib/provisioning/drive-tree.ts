// The platform builds each client's Drive folder tree itself (drive.file: it can
// only see folders it created, so copying hand-made templates no longer works).
//
// Whose Drive: the agency's Drive login from the one resolver, `agencyDrive`
// (its own GOOGLE_DRIVE connection where allowed, else the grey account; none or
// broken → refused). Under that login:
//   <PLATFORM_NAME> Clients/  → <Agency>/  → <Client>/  → layout (drive-layout.ts)
// Ids are stored so nothing is created twice: the grey root in
// SystemSettings.platformDriveRootId (PLATFORM_DRIVE_ROOT_ID wins when visible),
// the agency folder in Agency.driveFolderId, the client folder in
// Project.googleDriveFolderId + ClientAccount.clientDrive. Stored ids are reused
// only while the login can see them; children are found by name, so a re-run
// fills gaps and never duplicates.
//
// Creating folders is a Drive write and follows OUTBOUND_MODE like every Drive
// write. Sharing (view-only by link, never searchable, plus the agency owner)
// is a permission change, not a message: it isn't gated and never makes Google
// send a notification email.
import type { drive_v3 } from "googleapis";
import prisma from "@/lib/prisma";
import { agencyDrive, DriveAccountError, type DriveAccount } from "@/lib/platform/client-drive";
import { outboundAllowed } from "@/lib/platform/outbound";
import { getPlatformBrand } from "@/lib/platform/brand";
import { DRIVE_NOT_VISIBLE_MESSAGE, driveCanSee, extractFolderIdFromUrl, isDriveNotVisibleError } from "@/lib/google-drive";
import { driveFolderName, layoutForServices, platformRootFolderName, type DriveFolderSpec } from "./drive-layout";
import { withKeyedLock } from "./lock";

export type DriveTreeResult =
  | {
      ok: true;
      folderId: string;
      url: string;
      account: DriveAccount;
      /** Folders created by this run (0 on a re-run that found everything). */
      created: number;
      /** True when an unseen folder link was replaced by the platform's own. */
      relinked: boolean;
      warnings: string[];
    }
  | {
      ok: false;
      reason: "not_found" | "no_client" | "outbound_off" | "no_drive" | "not_visible" | "error";
      error: string;
      folderId?: string;
    };

export function driveFolderUrl(folderId: string): string {
  return `https://drive.google.com/drive/folders/${folderId}`;
}

/** The client folder id a project or client already points at, if any. */
function existingFolderId(projectFolder: string | null | undefined, clientDrive: string | null | undefined): string | null {
  return projectFolder || (clientDrive ? extractFolderIdFromUrl(clientDrive) : null);
}

/** The target string OUTBOUND_MODE checks Drive work against (test mode allowlist). */
function driveTarget(): string {
  return process.env.PLATFORM_DRIVE_ROOT_ID?.trim() || "root";
}

/** Find-or-create folders by name with one Drive login, counting what it creates. */
class Run {
  created = 0;
  constructor(readonly drive: drive_v3.Drive) {}

  async child(parentId: string, name: string): Promise<string> {
    const found = await this.find(parentId, name);
    if (found) return found;
    const res = await this.drive.files.create({
      requestBody: { name, mimeType: "application/vnd.google-apps.folder", parents: [parentId] },
      fields: "id",
      supportsAllDrives: true,
    });
    if (!res.data.id) throw new Error(`Drive did not create the folder "${name}"`);
    this.created += 1;
    return res.data.id;
  }

  private async find(parentId: string, name: string): Promise<string | null> {
    const escaped = name.replace(/\\/g, "\\\\").replace(/'/g, "\\'");
    const res = await this.drive.files.list({
      q: `'${parentId}' in parents and name = '${escaped}' and mimeType = 'application/vnd.google-apps.folder' and trashed = false`,
      fields: "files(id)",
      pageSize: 1,
      supportsAllDrives: true,
      includeItemsFromAllDrives: true,
    });
    return res.data.files?.[0]?.id ?? null;
  }

  async layout(parentId: string, specs: DriveFolderSpec[]): Promise<void> {
    for (const spec of specs) {
      const id = await this.child(parentId, spec.name);
      if (spec.children?.length) await this.layout(id, spec.children);
    }
  }
}

/** The platform root in this Drive login. Grey: env (visible) → stored setting (visible) → find/create and store. */
async function ensureRoot(run: Run, account: DriveAccount): Promise<string> {
  // One at a time, so two agencies' first folders can't both create a root.
  return withKeyedLock("drive-tree:root", () => ensureRootInner(run, account));
}

async function ensureRootInner(run: Run, account: DriveAccount): Promise<string> {
  const name = platformRootFolderName(getPlatformBrand().name);
  if (account === "platform") {
    const env = process.env.PLATFORM_DRIVE_ROOT_ID?.trim();
    if (env) {
      if (await driveCanSee(run.drive, env)) return env;
      console.warn(`[drive-tree] PLATFORM_DRIVE_ROOT_ID ${env} can't be seen (drive.file); using the platform's own root`);
    }
    const settings = await prisma.systemSettings.findUnique({ where: { id: "singleton" }, select: { platformDriveRootId: true } });
    const stored = settings?.platformDriveRootId;
    if (stored && (await driveCanSee(run.drive, stored))) return stored;
    const id = await run.child("root", name);
    await prisma.systemSettings.upsert({
      where: { id: "singleton" },
      create: { id: "singleton", platformDriveRootId: id },
      update: { platformDriveRootId: id },
    });
    return id;
  }
  // The agency's own Drive: found by name under My Drive (only the platform's own folders are visible).
  return run.child("root", name);
}

/** The agency's folder under the root: Agency.driveFolderId when visible, else found/created and stored. */
async function ensureAgencyFolder(run: Run, account: DriveAccount, agencyId: string): Promise<string> {
  const agency = await prisma.agency.findUnique({ where: { id: agencyId }, select: { id: true, name: true, driveFolderId: true } });
  if (!agency) throw new Error("Agency not found");
  if (agency.driveFolderId && (await driveCanSee(run.drive, agency.driveFolderId))) return agency.driveFolderId;
  const root = await ensureRoot(run, account);
  const id = await run.child(root, driveFolderName(agency.name));
  if (id !== agency.driveFolderId) await prisma.agency.update({ where: { id: agencyId }, data: { driveFolderId: id } });
  return id;
}

/**
 * Share a client folder view-only with anyone who has the link (never
 * searchable) and with each email as a reader. No notification emails. Not
 * gated by OUTBOUND_MODE (a permission change, not a message). Returns warnings;
 * never throws.
 */
export async function shareClientFolder(drive: drive_v3.Drive, folderId: string, readerEmails: string[]): Promise<string[]> {
  const warnings: string[] = [];
  const grants: drive_v3.Schema$Permission[] = [
    { role: "reader", type: "anyone", allowFileDiscovery: false },
    ...[...new Set(readerEmails.map((e) => e.trim().toLowerCase()).filter(Boolean))].map(
      (emailAddress): drive_v3.Schema$Permission => ({ role: "reader", type: "user", emailAddress }),
    ),
  ];
  for (const requestBody of grants) {
    try {
      await drive.permissions.create({ fileId: folderId, sendNotificationEmail: false, supportsAllDrives: true, requestBody });
    } catch (err) {
      const who = requestBody.type === "anyone" ? "anyone with the link" : requestBody.emailAddress;
      const msg = `Sharing with ${who} failed: ${(err as Error).message}`;
      console.warn(`[drive-tree] ${msg}`);
      warnings.push(msg);
    }
  }
  return warnings;
}

async function agencyOwnerEmail(agencyId: string): Promise<string | null> {
  const owner = await prisma.user.findFirst({
    where: { agencyId, agencyRole: "OWNER", isActive: true },
    select: { email: true },
    orderBy: { createdAt: "asc" },
  });
  return owner?.email ?? null;
}

async function resolveDrive(agencyId: string): Promise<{ drive: drive_v3.Drive; account: DriveAccount } | DriveTreeResult> {
  // Before the token: fetching one is itself a Google call, which safe mode must not make.
  if (!outboundAllowed("drive", driveTarget())) {
    return { ok: false, reason: "outbound_off", error: "Drive is off (OUTBOUND_MODE)" };
  }
  try {
    const cd = await agencyDrive(agencyId);
    return { drive: cd.drive, account: cd.account };
  } catch (err) {
    if (err instanceof DriveAccountError) return { ok: false, reason: "no_drive", error: err.message };
    throw err;
  }
}

/**
 * Create (once) a client's folder tree and link it. Idempotent: a re-run
 * reuses every stored or same-named folder. An existing link the login can't
 * see is kept and reported (`not_visible`) unless `relink` is set, which builds
 * the platform's own folder and repoints the project and client to it.
 */
export async function ensureClientDriveTreeForClient(
  clientAccountId: string,
  opts?: { relink?: boolean },
): Promise<DriveTreeResult> {
  const client = await prisma.clientAccount.findUnique({
    where: { id: clientAccountId },
    select: {
      id: true,
      businessName: true,
      agencyId: true,
      clientDrive: true,
      clientServices: { select: { code: true, packageKey: true } },
      project: { select: { id: true, googleDriveFolderId: true } },
    },
  });
  if (!client) return { ok: false, reason: "not_found", error: "Client not found" };

  const resolved = await resolveDrive(client.agencyId);
  if ("ok" in resolved) return resolved;
  // Serialized per agency (in-process, single instance like provisioning's lock):
  // bulk client creation can't race the find-then-create of the agency folder
  // or of one client's folders.
  return withKeyedLock(`drive-tree:agency:${client.agencyId}`, () => buildClientTree(client, resolved, opts));
}

async function buildClientTree(
  client: {
    id: string;
    businessName: string;
    agencyId: string;
    clientDrive: string | null;
    clientServices: { code: unknown; packageKey: string | null }[];
    project: { id: string; googleDriveFolderId: string | null } | null;
  },
  resolved: { drive: drive_v3.Drive; account: DriveAccount },
  opts?: { relink?: boolean },
): Promise<DriveTreeResult> {
  const run = new Run(resolved.drive);
  try {
    const current = existingFolderId(client.project?.googleDriveFolderId, client.clientDrive);
    let folderId: string | null = null;
    let relinked = false;
    if (current) {
      if (await driveCanSee(run.drive, current)) folderId = current;
      else if (!opts?.relink) return { ok: false, reason: "not_visible", error: DRIVE_NOT_VISIBLE_MESSAGE, folderId: current };
      else relinked = true;
    }
    const isNew = !folderId;
    if (!folderId) {
      const agencyFolder = await ensureAgencyFolder(run, resolved.account, client.agencyId);
      folderId = await run.child(agencyFolder, driveFolderName(client.businessName));
    }

    // Link it (only what's missing or being replaced).
    const url = driveFolderUrl(folderId);
    if (client.project && client.project.googleDriveFolderId !== folderId) {
      await prisma.project.update({ where: { id: client.project.id }, data: { googleDriveFolderId: folderId } });
    }
    const clientDriveId = client.clientDrive ? extractFolderIdFromUrl(client.clientDrive) : null;
    if (!client.clientDrive?.trim() || relinked || (isNew && clientDriveId !== folderId)) {
      await prisma.clientAccount.update({ where: { id: client.id }, data: { clientDrive: url } });
    }

    await run.layout(folderId, layoutForServices(client.clientServices.map((s) => ({ code: String(s.code), packageKey: s.packageKey }))));

    const owner = await agencyOwnerEmail(client.agencyId);
    const warnings = await shareClientFolder(run.drive, folderId, owner ? [owner] : []);
    return { ok: true, folderId, url, account: resolved.account, created: run.created, relinked, warnings };
  } catch (err) {
    if (isDriveNotVisibleError(err)) return { ok: false, reason: "not_visible", error: DRIVE_NOT_VISIBLE_MESSAGE };
    console.error("[drive-tree] client folder failed:", (err as Error).message);
    return { ok: false, reason: "error", error: (err as Error).message || "Drive folder setup failed" };
  }
}

/** ensureClientDriveTreeForClient for a project's client. Client-less projects have no client folder. */
export async function ensureClientDriveTree(projectId: string, opts?: { relink?: boolean }): Promise<DriveTreeResult> {
  const project = await prisma.project.findUnique({ where: { id: projectId }, select: { id: true, clientAccountId: true } });
  if (!project) return { ok: false, reason: "not_found", error: "Project not found" };
  if (!project.clientAccountId) return { ok: false, reason: "no_client", error: "This project has no client, so it has no client folder" };
  return ensureClientDriveTreeForClient(project.clientAccountId, opts);
}

/** The agency's own folder (root → agency), or null when Drive is off, refused or fails. */
export async function ensureAgencyDriveFolder(agencyId: string): Promise<string | null> {
  const resolved = await resolveDrive(agencyId);
  if ("ok" in resolved) {
    console.warn(`[drive-tree] agency folder skipped: ${resolved.ok ? "" : resolved.error}`);
    return null;
  }
  try {
    return await withKeyedLock(`drive-tree:agency:${agencyId}`, () => ensureAgencyFolder(new Run(resolved.drive), resolved.account, agencyId));
  } catch (err) {
    console.error("[drive-tree] agency folder failed:", (err as Error).message);
    return null;
  }
}

export type ProjectDriveStatus =
  | { state: "none"; canCreate: boolean }
  | { state: "visible"; folderId: string; url: string }
  | { state: "not_visible"; folderId: string; url: string; message: string; canCreate: boolean }
  | { state: "unknown"; folderId: string | null; url: string | null; message: string; canCreate: boolean };

/** Whether the project's Drive folder can be seen by its agency's Drive login (for the project panel). */
export async function projectDriveStatus(projectId: string): Promise<ProjectDriveStatus> {
  const project = await prisma.project.findUnique({
    where: { id: projectId },
    select: { agencyId: true, clientAccountId: true, googleDriveFolderId: true },
  });
  if (!project) return { state: "none", canCreate: false };
  const canCreate = !!project.clientAccountId;
  const folderId = project.googleDriveFolderId;
  if (!folderId) return { state: "none", canCreate };
  const url = driveFolderUrl(folderId);
  const resolved = await resolveDrive(project.agencyId);
  if ("ok" in resolved) return { state: "unknown", folderId, url, message: resolved.ok ? "" : resolved.error, canCreate };
  try {
    return (await driveCanSee(resolved.drive, folderId))
      ? { state: "visible", folderId, url }
      : { state: "not_visible", folderId, url, message: DRIVE_NOT_VISIBLE_MESSAGE, canCreate };
  } catch (err) {
    return { state: "unknown", folderId, url, message: (err as Error).message || "Couldn't check the folder", canCreate };
  }
}
