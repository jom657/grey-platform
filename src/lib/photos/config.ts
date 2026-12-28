import type { PhotoAutomationConfig, Prisma } from "@prisma/client";
import prisma from "@/lib/prisma";
import { extractFolderIdFromUrl } from "@/lib/google-drive";
import { encryptKey, decryptKey } from "@/lib/agents/security/crypto";
import { SiteAddressError, assertNotPrivateSite } from "@/lib/wordpress/site-guard";

export type GeoPoint = { city: string; state: string; lat: number; lng: number };

export class PhotoConfigError extends Error {}

/** ClientAccount.services is free text imported from magnet — split on common separators. */
export function parseServices(raw: string | null | undefined): string[] {
  return (raw ?? "").split(/[\n,;|]+/).map((s) => s.trim()).filter(Boolean);
}

export function parseGeoPoints(raw: unknown): GeoPoint[] {
  if (!Array.isArray(raw)) return [];
  return raw.filter(
    (p): p is GeoPoint =>
      !!p &&
      typeof p.city === "string" &&
      typeof p.state === "string" &&
      typeof p.lat === "number" &&
      typeof p.lng === "number"
  );
}

export async function getOrCreatePhotoConfig(clientAccountId: string): Promise<PhotoAutomationConfig> {
  return prisma.photoAutomationConfig.upsert({
    where: { clientAccountId },
    create: { clientAccountId },
    update: {},
  });
}

export type PhotoConfigInput = {
  autoPublish?: boolean;
  maxPerRun?: number;
  photosFolder?: string | null;
  locations?: { city: string; state: string; lat?: number | null; lng?: number | null }[];
  wpSiteUrl?: string | null;
  wpUsername?: string | null;
  wpAppPassword?: string | null;
  wpGalleryPageId?: number | null;
};

/** City centre from OpenStreetMap Nominatim (free, 1 req/s — only called on settings save). */
export async function geocodeCity(city: string, state: string): Promise<{ lat: number; lng: number } | null> {
  const qs = new URLSearchParams({ city, state, country: "us", format: "json", limit: "1" });
  const res = await fetch(`https://nominatim.openstreetmap.org/search?${qs}`, {
    headers: { "User-Agent": `SiteGeocoder (${process.env.NEXT_PUBLIC_APP_URL ?? "magnetos"})` },
    signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) return null;
  const j = (await res.json()) as { lat?: string; lon?: string }[];
  const hit = j[0];
  return hit?.lat && hit?.lon ? { lat: Number(hit.lat), lng: Number(hit.lon) } : null;
}

export async function buildConfigPatch(
  input: PhotoConfigInput,
  geocode: (city: string, state: string) => Promise<{ lat: number; lng: number } | null>
): Promise<Prisma.PhotoAutomationConfigUpdateInput> {
  const patch: Prisma.PhotoAutomationConfigUpdateInput = {};
  if (input.autoPublish !== undefined) patch.autoPublish = input.autoPublish;
  if (input.maxPerRun !== undefined) {
    if (!Number.isInteger(input.maxPerRun) || input.maxPerRun < 1 || input.maxPerRun > 10)
      throw new PhotoConfigError("Max photos per run must be between 1 and 10");
    patch.maxPerRun = input.maxPerRun;
  }
  if (input.photosFolder !== undefined) {
    const v = input.photosFolder?.trim() || null;
    patch.photosFolderId = v ? (extractFolderIdFromUrl(v) ?? v) : null;
    patch.optimizedFolderId = null; // re-resolved under the new folder on the next run
  }
  if (input.locations !== undefined) {
    const points: GeoPoint[] = [];
    for (const l of input.locations) {
      const city = l.city.trim();
      const state = l.state.trim().toUpperCase();
      if (!city || !/^[A-Z]{2}$/.test(state)) throw new PhotoConfigError(`Invalid location "${l.city}, ${l.state}"`);
      if (typeof l.lat === "number" && typeof l.lng === "number") {
        points.push({ city, state, lat: l.lat, lng: l.lng });
        continue;
      }
      const hit = await geocode(city, state);
      if (!hit) throw new PhotoConfigError(`Couldn't find "${city}, ${state}". Enter its latitude/longitude manually.`);
      points.push({ city, state, ...hit });
    }
    patch.geoPoints = points;
  }
  if (input.wpSiteUrl !== undefined) {
    const v = input.wpSiteUrl?.trim().replace(/\/+$/, "") || null;
    if (v && !/^https:\/\//.test(v)) throw new PhotoConfigError("WordPress URL must start with https://");
    if (v)
      await assertNotPrivateSite(v).catch((e) => {
        throw e instanceof SiteAddressError ? new PhotoConfigError(e.message) : e;
      });
    patch.wpSiteUrl = v;
  }
  if (input.wpUsername !== undefined) patch.wpUsername = input.wpUsername?.trim() || null;
  if (input.wpAppPassword !== undefined)
    patch.wpAppPasswordEnc = input.wpAppPassword ? encryptKey(input.wpAppPassword.trim()) : null;
  if (input.wpGalleryPageId !== undefined) patch.wpGalleryPageId = input.wpGalleryPageId || null;
  return patch;
}

export function getWpCreds(config: Pick<PhotoAutomationConfig, "wpSiteUrl" | "wpUsername" | "wpAppPasswordEnc">) {
  if (!config.wpSiteUrl || !config.wpUsername || !config.wpAppPasswordEnc) return null;
  return { siteUrl: config.wpSiteUrl, username: config.wpUsername, appPassword: decryptKey(config.wpAppPasswordEnc) };
}
