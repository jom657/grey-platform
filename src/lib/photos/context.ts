import type { PhotoAutomationConfig } from "@prisma/client";
import prisma from "@/lib/prisma";
import { isDriveConfigured, extractFolderIdFromUrl } from "@/lib/google-drive";
import { getClientGbpLocationNames } from "@/lib/gbp/linkage";
import { getOrCreatePhotoConfig, parseGeoPoints, parseServices, type GeoPoint } from "@/lib/photos/config";
import { findChildFolder, ensureChildFolder, listImagesRecursive } from "@/lib/photos/drive";
import { slugify } from "@/lib/photos/naming";

export const MAX_CANDIDATES = 40;
export const OPTIMIZED_FOLDER_NAME = "Optimized Photos";

export type RunCandidate = {
  sourceFileId: string;
  name: string;
  folderPath: string;
  createdTime: string;
  held?: { score: number; runsHeld: number };
};

export type RunContext = {
  blocked: string | null;
  clientName: string;
  clientSlug: string;
  services: string[];
  geoPoints: GeoPoint[];
  maxPerRun: number;
  autoPublish: boolean;
  photosFolderId: string | null;
  optimizedFolderId: string | null;
  gbpLocationName: string | null;
  candidates: RunCandidate[];
};

async function loadClient(clientAccountId: string) {
  return prisma.clientAccount.findUnique({
    where: { id: clientAccountId },
    select: { businessName: true, services: true, clientDrive: true, project: { select: { googleDriveFolderId: true } } },
  });
}

/** Configured folder → "Project Photos" under the project folder → the project folder → the client's Drive link. */
export async function resolvePhotosFolder(clientAccountId: string, config: PhotoAutomationConfig): Promise<string | null> {
  if (config.photosFolderId) return config.photosFolderId;
  const client = await loadClient(clientAccountId);
  const root =
    client?.project?.googleDriveFolderId ?? (client?.clientDrive ? extractFolderIdFromUrl(client.clientDrive) : null);
  if (!root) return null;
  return (await findChildFolder(root, "Project Photos")) ?? root;
}

/**
 * Everything one run needs: the client's services + locations and the NEW
 * Drive photos to judge (never-seen + previously held), oldest first, capped.
 * `blocked` explains why a run can't proceed instead of throwing.
 */
export async function buildRunContext(clientAccountId: string): Promise<RunContext> {
  const [client, config] = await Promise.all([loadClient(clientAccountId), getOrCreatePhotoConfig(clientAccountId)]);
  const base: RunContext = {
    blocked: null,
    clientName: client?.businessName ?? "",
    clientSlug: slugify(client?.businessName ?? ""),
    services: parseServices(client?.services),
    geoPoints: parseGeoPoints(config.geoPoints),
    maxPerRun: config.maxPerRun,
    autoPublish: config.autoPublish,
    photosFolderId: null,
    optimizedFolderId: config.optimizedFolderId,
    gbpLocationName: null,
    candidates: [],
  };
  const block = (reason: string): RunContext => ({ ...base, blocked: reason });

  if (!client) return block("Client not found");
  if (!isDriveConfigured()) return block("Google Drive is not configured in MagnetOS");
  if (base.services.length === 0) return block("No services on the client record (Clients page → services)");
  if (base.geoPoints.length === 0)
    return block("No locations set (Automations → Photo Optimization → Clients → Photo settings)");
  const [gbpLocationName] = await getClientGbpLocationNames(clientAccountId);
  if (!gbpLocationName) return block("No GBP location linked to this client (Tools → GBP)");
  const photosFolderId = await resolvePhotosFolder(clientAccountId, config);
  if (!photosFolderId)
    return block("No Drive folder for this client (set the project's Drive folder or Photo settings → photos folder)");

  const optimizedFolderId = config.optimizedFolderId ?? (await ensureChildFolder(photosFolderId, OPTIMIZED_FOLDER_NAME));
  if (optimizedFolderId !== config.optimizedFolderId || photosFolderId !== config.photosFolderId) {
    await prisma.photoAutomationConfig.update({ where: { id: config.id }, data: { optimizedFolderId, photosFolderId } });
  }

  const [images, known] = await Promise.all([
    listImagesRecursive(photosFolderId, optimizedFolderId),
    prisma.photoCandidate.findMany({
      where: { clientAccountId },
      select: { sourceFileId: true, status: true, score: true, runsHeld: true },
    }),
  ]);
  const byId = new Map(known.map((k) => [k.sourceFileId, k]));
  const candidates: RunCandidate[] = images
    .filter((img) => {
      const k = byId.get(img.id);
      return !k || k.status === "HELD";
    })
    .sort((a, b) => a.createdTime.localeCompare(b.createdTime))
    .slice(0, MAX_CANDIDATES)
    .map((img) => {
      const k = byId.get(img.id);
      return {
        sourceFileId: img.id,
        name: img.name,
        folderPath: img.folderPath,
        createdTime: img.createdTime,
        ...(k ? { held: { score: k.score ?? 0, runsHeld: k.runsHeld } } : {}),
      };
    });

  return { ...base, photosFolderId, optimizedFolderId, gbpLocationName, candidates };
}
