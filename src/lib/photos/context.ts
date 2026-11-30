import type { PhotoAutomationConfig } from "@prisma/client";
import prisma from "@/lib/prisma";
import { extractFolderIdFromUrl } from "@/lib/google-drive";
import { DriveAccountError } from "@/lib/platform/client-drive";
import { getClientGbpLocationNames } from "@/lib/gbp/linkage";
import { geocodeCity, getOrCreatePhotoConfig, parseGeoPoints, type GeoPoint } from "@/lib/photos/config";
import { readServiceList, saveServiceList, servicesFromOnboarding } from "@/lib/clients/service-list";
import { geocodeServiceArea, parseServiceArea, stateFromAddress } from "@/lib/photos/service-area";
import { findChildFolder, ensureChildFolder, listImagesRecursive } from "@/lib/photos/drive";
import { slugify } from "@/lib/photos/naming";

// Photos judged per run. Each is previewed (sometimes twice), so this bounds the run
// time well under the sidecar's 15-minute limit; the rest wait for the next run.
export const MAX_CANDIDATES = 15;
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
  /** The jobs the client performs (AI Context → Services we perform), not agency packages. */
  services: string[];
  geoPoints: GeoPoint[];
  /** City for photos whose folder / filename names none: the business address city, else the first location. */
  defaultCity: string | null;
  /** Set when this run filled the locations from the client's service area. */
  locationsNote: string | null;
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
    select: {
      businessName: true,
      brain: true,
      aiContext: true,
      serviceArea: true,
      address: true,
      clientDrive: true,
      project: { select: { id: true, googleDriveFolderId: true } },
    },
  });
}

/** "1 Main St, Plano, TX 75024" → "plano" (the part before the state). */
function addressCity(address: string | null): string | null {
  const parts = (address ?? "").split(",").map((p) => p.trim()).filter(Boolean);
  return parts.length >= 2 ? parts[parts.length - 2].toLowerCase() : null;
}

export function pickDefaultCity(points: GeoPoint[], address: string | null): string | null {
  const city = addressCity(address);
  const match = city ? points.find((p) => p.city.toLowerCase() === city) : undefined;
  return (match ?? points[0])?.city ?? null;
}

export const NO_SERVICES_BLOCK =
  "No services for this client yet (not in the onboarding form or AI Context). Open Tools → Photos for this client and use Find with AI or enter them.";

/**
 * No locations in Photo settings → take them from the client's service area
 * (Clients page), geocode, and save them to Photo settings so it happens once
 * and the team can edit them there afterwards.
 */
async function locationsFromServiceArea(
  config: PhotoAutomationConfig,
  client: { serviceArea: string | null; address: string | null }
): Promise<{ points: GeoPoint[]; note: string | null }> {
  const cities = parseServiceArea(client.serviceArea, stateFromAddress(client.address));
  if (cities.length === 0) return { points: [], note: null };
  const { points, skipped } = await geocodeServiceArea(cities, geocodeCity);
  if (points.length > 0) {
    await prisma.photoAutomationConfig.update({ where: { id: config.id }, data: { geoPoints: points } });
  }
  const note =
    `Locations taken from the client's service area and saved to Photo settings` +
    (skipped.length ? ` (couldn't find: ${skipped.join("; ")})` : "");
  return { points, note };
}

/** Configured folder → "Project Photos" under the project folder → the project folder → the client's Drive link. */
export async function resolvePhotosFolder(clientAccountId: string, config: PhotoAutomationConfig): Promise<string | null> {
  if (config.photosFolderId) return config.photosFolderId;
  const client = await loadClient(clientAccountId);
  const root =
    client?.project?.googleDriveFolderId ?? (client?.clientDrive ? extractFolderIdFromUrl(client.clientDrive) : null);
  if (!root) return null;
  return (await findChildFolder(root, "Project Photos", { clientAccountId })) ?? root;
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
    services: client ? readServiceList(client) : [],
    geoPoints: parseGeoPoints(config.geoPoints),
    defaultCity: null,
    locationsNote: null,
    maxPerRun: config.maxPerRun,
    autoPublish: config.autoPublish,
    photosFolderId: null,
    optimizedFolderId: config.optimizedFolderId,
    gbpLocationName: null,
    candidates: [],
  };
  const block = (reason: string): RunContext => ({ ...base, blocked: reason });

  if (!client) return block("Client not found");
  if (base.services.length === 0) {
    // Once: clean answers in the onboarding form are saved to AI Context. AI is
    // never called from a run; the team triggers it from Tools → Photos.
    const fromForm = await servicesFromOnboarding(client.project?.id);
    if (fromForm.length) base.services = await saveServiceList(clientAccountId, fromForm, "onboarding");
  }
  if (base.services.length === 0) return block(NO_SERVICES_BLOCK);
  if (base.geoPoints.length === 0) {
    const { points, note } = await locationsFromServiceArea(config, client);
    base.geoPoints = points;
    base.locationsNote = note;
  }
  if (base.geoPoints.length === 0)
    return block(
      client.serviceArea?.trim()
        ? `No usable cities in the client's service area ("${client.serviceArea.trim().slice(0, 120)}"). Add "City, ST" entries on the Clients page or in Photo settings.`
        : "No locations set. Add the service area on the Clients page, or cities in Automations → Photo Optimization → Clients → Photo settings"
    );
  base.defaultCity = pickDefaultCity(base.geoPoints, client.address);
  const [gbpLocationName] = await getClientGbpLocationNames(clientAccountId);
  if (!gbpLocationName) return block("No GBP location linked to this client (Tools → GBP)");
  // House clients: env Drive. Agency clients: the grey account's Drive; with none
  // connected (or OUTBOUND_MODE blocking it) the run is blocked, never the env Drive.
  const owner = { clientAccountId };
  let photosFolderId: string | null;
  let optimizedFolderId: string;
  let images: Awaited<ReturnType<typeof listImagesRecursive>>;
  try {
    photosFolderId = await resolvePhotosFolder(clientAccountId, config);
    if (!photosFolderId)
      return block("No Drive folder for this client (set the project's Drive folder or Photo settings → photos folder)");

    optimizedFolderId = config.optimizedFolderId ?? (await ensureChildFolder(photosFolderId, OPTIMIZED_FOLDER_NAME, owner));
    if (optimizedFolderId !== config.optimizedFolderId || photosFolderId !== config.photosFolderId) {
      await prisma.photoAutomationConfig.update({ where: { id: config.id }, data: { optimizedFolderId, photosFolderId } });
    }
    images = await listImagesRecursive(photosFolderId, optimizedFolderId, 4, owner);
  } catch (err) {
    if (err instanceof DriveAccountError) return block(err.message);
    throw err;
  }
  const known = await prisma.photoCandidate.findMany({
    where: { clientAccountId },
    select: { sourceFileId: true, status: true, score: true, runsHeld: true },
  });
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
