import type { Prisma } from "@prisma/client";
import prisma from "@/lib/prisma";
import { isGbpConfigured } from "@/lib/gbp/oauth";
import { uploadMedia } from "@/lib/gbp/api";
import { driveDirectUrl } from "@/lib/gbp/media";
import { getClientGbpLocationNames } from "@/lib/gbp/linkage";
import { getOrCreatePhotoConfig, getWpCreds } from "@/lib/photos/config";
import { fetchFullImage } from "@/lib/photos/drive";
import { wpUploadMedia, wpAddToGallery } from "@/lib/wordpress/client";

const msg = (e: unknown) => (e instanceof Error ? e.message : String(e));

/**
 * Publish one optimized photo to GBP + (when configured) WordPress. Atomic
 * PUBLISHING claim so an approve click and an auto-publish can't double-post.
 * Retries skip whichever target already succeeded.
 */
export async function publishPhotoCandidate(
  id: string,
  opts: { userId?: string; auto?: boolean }
): Promise<{ ok: true; status: "PUBLISHED" | "PARTIAL" | "FAILED" } | { ok: false; error: string }> {
  const c = await prisma.photoCandidate.findUnique({ where: { id } });
  if (!c) return { ok: false, error: "Photo not found" };
  if (!(await isGbpConfigured({ clientAccountId: c.clientAccountId }))) return { ok: false, error: "GBP is not configured" };
  if (!c.optimizedFileId) return { ok: false, error: "Photo has no optimized file" };

  const claim = await prisma.photoCandidate.updateMany({
    where: { id, status: { in: ["PENDING_APPROVAL", "PARTIAL", "FAILED"] } },
    data: { status: "PUBLISHING" },
  });
  if (claim.count !== 1) return { ok: false, error: "Photo is already being published" };

  const data: Prisma.PhotoCandidateUpdateInput = {};
  let gbpOk = !!c.gbpMediaName;
  if (!gbpOk) {
    try {
      const [location] = await getClientGbpLocationNames(c.clientAccountId);
      if (!location) throw new Error("No GBP location linked");
      data.gbpLocationName = location;
      data.gbpMediaName = await uploadMedia(location, driveDirectUrl(c.optimizedFileId));
      data.gbpError = null;
      gbpOk = true;
    } catch (e) {
      data.gbpError = msg(e);
    }
  }

  const config = await getOrCreatePhotoConfig(c.clientAccountId);
  const creds = getWpCreds(config);
  let wpOk = !creds || !!c.wpMediaId;
  if (creds && !c.wpMediaId) {
    try {
      const bytes = await fetchFullImage(c.optimizedFileId, { clientAccountId: c.clientAccountId });
      const media = await wpUploadMedia(creds, bytes, c.filename ?? `${c.id}.jpg`, {
        altText: c.altText ?? "",
        caption: c.caption ?? "",
        title: (c.filename ?? "").replace(/\.jpe?g$/i, ""),
      });
      data.wpMediaId = media.id;
      data.wpUrl = media.url;
      data.wpError = null;
      wpOk = true;
      if (config.wpGalleryPageId) {
        const g = await wpAddToGallery(creds, config.wpGalleryPageId, { id: media.id, url: media.url, alt: c.altText ?? "" });
        if (!g.ok) data.wpError = g.reason; // media is live in the library; page untouched
      }
    } catch (e) {
      data.wpError = msg(e);
    }
  }

  const status = gbpOk && wpOk ? "PUBLISHED" : gbpOk || wpOk ? "PARTIAL" : "FAILED";
  await prisma.photoCandidate.update({
    where: { id },
    data: {
      ...data,
      status,
      ...(status !== "FAILED" ? { publishedAt: c.publishedAt ?? new Date() } : {}),
      ...(opts.userId ? { decidedByUserId: opts.userId } : {}),
      ...(opts.auto ? { autoPublished: true } : {}),
    },
  });
  return { ok: true, status };
}
