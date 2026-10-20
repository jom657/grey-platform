// Client Drive search for the video editor: when a project has a client, the
// sidecar agent may browse that client's Drive folder during a run (list, search,
// preview, pick). Only that folder's subtree, only photos / videos / audio, and the
// same source caps as hand-picked files. A picked file becomes a VideoSource
// (pickedByAgent) and downloads through the normal sources route (EXIF dropped).
import type { drive_v3 } from "googleapis";
import prisma from "@/lib/prisma";
import { getDriveClient } from "@/lib/google-drive";
import { kindOf, limits, type SourceKind } from "@/lib/video-editor/sources";

export const DRIVE_CALL_CAP = 300; // list + search + preview + pick calls per run
const FOLDER = "application/vnd.google-apps.folder";
const MAX_DEPTH = 20;
const SEARCH_LIMIT = 50;

export class ClientDriveError extends Error {
  constructor(
    message: string,
    readonly status = 400
  ) {
    super(message);
  }
}

export type DriveNode = { id: string; name: string; mimeType: string; size?: string | null; modifiedTime?: string | null; parents?: string[] | null };
export type DriveApi = {
  get(id: string): Promise<DriveNode>;
  children(folderId: string): Promise<DriveNode[]>;
  search(q: string): Promise<DriveNode[]>;
};
export type ClientMediaFile = { id: string; name: string; kind: SourceKind; mimeType: string; sizeBytes: number; modifiedTime: string | null; folder?: string };

// Parent lookups repeat a lot (every search hit walks up to the root); folders don't move mid-run.
const parentCache = new Map<string, string[]>();
async function parentsOf(api: DriveApi, id: string): Promise<string[] | null> {
  const hit = parentCache.get(id);
  if (hit) return hit;
  try {
    const parents = (await api.get(id)).parents ?? [];
    if (parentCache.size > 5000) parentCache.clear();
    parentCache.set(id, parents);
    return parents;
  } catch {
    return null;
  }
}

/** True when `id` is the root or sits anywhere under it. */
export async function isInside(api: DriveApi, rootId: string, id: string): Promise<boolean> {
  let frontier = [id];
  const seen = new Set<string>();
  for (let depth = 0; depth <= MAX_DEPTH && frontier.length; depth++) {
    const next: string[] = [];
    for (const cur of frontier) {
      if (cur === rootId) return true;
      if (seen.has(cur)) continue;
      seen.add(cur);
      next.push(...((await parentsOf(api, cur)) ?? []));
    }
    frontier = next;
  }
  return false;
}

const toMedia = (n: DriveNode, folder?: string): ClientMediaFile | null => {
  const kind = kindOf(n.mimeType);
  if (!kind) return null;
  return { id: n.id, name: n.name, kind, mimeType: n.mimeType, sizeBytes: Number(n.size ?? 0), modifiedTime: n.modifiedTime ?? null, ...(folder !== undefined ? { folder } : {}) };
};
const byName = (a: { name: string }, b: { name: string }) => a.name.localeCompare(b.name, undefined, { numeric: true });

/** A folder's subfolders and media. With no folder: the client's Media folder, else the root. */
export async function listClientFolder(api: DriveApi, rootId: string, folderId: string | null) {
  let id = folderId;
  if (!id) {
    const kids = await api.children(rootId);
    const media = kids.find((k) => k.mimeType === FOLDER && /^media(\s|$)/i.test(k.name.trim()));
    id = media?.id ?? rootId;
  } else if (!(await isInside(api, rootId, id))) throw new ClientDriveError("That folder is outside the client's Drive", 403);
  const meta = await api.get(id);
  if (meta.mimeType !== FOLDER) throw new ClientDriveError("Not a folder");
  const kids = await api.children(id);
  return {
    folder: { id: meta.id, name: meta.name },
    folders: kids.filter((k) => k.mimeType === FOLDER).map((k) => ({ id: k.id, name: k.name })).sort(byName),
    files: kids.map((k) => toMedia(k)).filter((f): f is ClientMediaFile => !!f).sort(byName),
  };
}

/** Media whose name contains the query, anywhere in the client's Drive (≤ 50). */
export async function searchClientDrive(api: DriveApi, rootId: string, query: string): Promise<ClientMediaFile[]> {
  const q = query.replace(/['"\\]/g, "").replace(/\s+/g, " ").trim().slice(0, 60);
  if (q.length < 2) throw new ClientDriveError("Search needs at least 2 characters");
  const hits = await api.search(
    `name contains '${q}' and trashed = false and (mimeType contains 'image/' or mimeType contains 'video/' or mimeType contains 'audio/')`
  );
  const out: ClientMediaFile[] = [];
  for (const h of hits) {
    if (out.length >= SEARCH_LIMIT) break;
    const parent = h.parents?.[0];
    if (!parent || !(await isInside(api, rootId, parent))) continue;
    const media = toMedia(h, parent === rootId ? "" : (await api.get(parent).catch(() => null))?.name ?? "");
    if (media) out.push(media);
  }
  return out;
}

/** A client file the agent will use: checked, capped, saved as a project source. */
export async function pickClientFile(api: DriveApi, opts: { projectId: string; rootId: string; fileId: string }) {
  const existing = await prisma.videoSource.findFirst({ where: { projectId: opts.projectId, driveFileId: opts.fileId } });
  if (existing?.included) return { driveFileId: existing.driveFileId, name: existing.name, kind: existing.kind as SourceKind, folder: existing.folder };

  const meta = await api.get(opts.fileId).catch(() => null);
  if (!meta) throw new ClientDriveError("File not found", 404);
  const kind = kindOf(meta.mimeType);
  if (!kind) throw new ClientDriveError("Only photos, videos and audio can be used");
  if (!(await isInside(api, opts.rootId, opts.fileId))) throw new ClientDriveError("That file is outside the client's Drive", 403);

  const size = Number(meta.size ?? 0);
  const { maxFiles, maxTotal, maxFile } = limits();
  const current = await prisma.videoSource.findMany({ where: { projectId: opts.projectId, included: true }, select: { sizeBytes: true } });
  if (size > maxFile) throw new ClientDriveError(`Over the ${Math.round(maxFile / 1024 ** 3)} GB per-file limit`);
  if (current.length >= maxFiles) throw new ClientDriveError(`The project is at the ${maxFiles}-file limit`);
  const total = current.reduce((n, s) => n + Number(s.sizeBytes), 0);
  if (total + size > maxTotal) throw new ClientDriveError(`Over the ${Math.round(maxTotal / 1024 ** 3)} GB total size limit`);

  const parent = meta.parents?.[0];
  const folder = parent && parent !== opts.rootId ? ((await api.get(parent).catch(() => null))?.name ?? "") : "";
  const data = {
    projectId: opts.projectId,
    driveFileId: meta.id,
    name: meta.name,
    mimeType: meta.mimeType,
    sizeBytes: BigInt(size),
    kind,
    folder,
    pickedByAgent: true,
  };
  if (existing) await prisma.videoSource.update({ where: { id: existing.id }, data: { included: true, pickedByAgent: true } });
  else await prisma.videoSource.create({ data });
  return { driveFileId: meta.id, name: meta.name, kind, folder };
}

/** Counts one browse call for the run; false once it has used DRIVE_CALL_CAP. */
export async function countDriveCall(runId: string): Promise<boolean> {
  const r = await prisma.videoRun.updateMany({ where: { id: runId, driveCalls: { lt: DRIVE_CALL_CAP } }, data: { driveCalls: { increment: 1 } } });
  return r.count > 0;
}

const FIELDS = "id, name, mimeType, size, modifiedTime, parents";
const COMMON = { supportsAllDrives: true, includeItemsFromAllDrives: true } as const;
const node = (f: drive_v3.Schema$File): DriveNode => ({
  id: f.id!,
  name: f.name ?? "",
  mimeType: f.mimeType ?? "",
  size: f.size ?? null,
  modifiedTime: f.modifiedTime ?? null,
  parents: f.parents ?? [],
});

/** The real Drive behind DriveApi (agency Google account). */
export function driveApi(): DriveApi {
  const d = getDriveClient();
  if (!d) throw new ClientDriveError("Google Drive is not configured", 503);
  return {
    get: async (id) => node((await d.files.get({ fileId: id, fields: FIELDS, supportsAllDrives: true })).data),
    children: async (folderId) => {
      const out: DriveNode[] = [];
      let pageToken: string | undefined;
      do {
        const res = await d.files.list({ q: `'${folderId}' in parents and trashed = false`, fields: `nextPageToken, files(${FIELDS})`, pageSize: 1000, pageToken, ...COMMON });
        out.push(...(res.data.files ?? []).filter((f) => f.id).map(node));
        pageToken = res.data.nextPageToken ?? undefined;
      } while (pageToken && out.length < 2000);
      return out;
    },
    search: async (q) => {
      const res = await d.files.list({ q, fields: `files(${FIELDS})`, pageSize: 200, orderBy: "modifiedTime desc", ...COMMON });
      return (res.data.files ?? []).filter((f) => f.id).map(node);
    },
  };
}
