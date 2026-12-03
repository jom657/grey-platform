import prisma from "@/lib/prisma";
import { buildRunContext } from "@/lib/photos/context";
import { fetchFullImage, uploadJpeg } from "@/lib/photos/drive";
import { optimizeImage, dHash } from "@/lib/photos/image";
import { allocateFilenames } from "@/lib/photos/naming";
import { publishPhotoCandidate } from "@/lib/photos/publish";
import { existingPhotoNames, PhotoSubmitError } from "@/lib/photos/submit";

export type OverrideInput = { service: string; city: string; altText: string; caption: string; keywords: string };

// House copy rule: no em/en dashes in anything we publish.
const clean = (s: string) => s.replace(/\s*[–—]\s*/g, ", ").trim();
const REASON: Record<string, string> = {
  IDENTIFYING: "customer detail",
  NOT_WORK: "not job work",
  LOW_QUALITY: "low quality",
  DUPLICATE: "duplicate",
};

/**
 * "Approve anyway": the team overrides an AI (or team) reject. The photo was
 * never optimized, so do what a pick does (resize, strip camera EXIF, geotag
 * the chosen city, name, upload to Optimized Photos) with the team's service /
 * city / copy, then publish it like an approval. The override is noted on the row.
 */
export async function approveRejectedPhoto(id: string, input: OverrideInput, userId: string) {
  const c = await prisma.photoCandidate.findUnique({ where: { id } });
  if (!c) throw new PhotoSubmitError("Photo not found");
  if (c.status !== "REJECTED_AI" && c.status !== "REJECTED_TEAM") throw new PhotoSubmitError("Only rejected photos can be approved this way");
  const altText = clean(input.altText);
  if (!altText) throw new PhotoSubmitError("Add alt text describing the photo");

  const ctx = await buildRunContext(c.clientAccountId);
  if (ctx.blocked) throw new PhotoSubmitError(ctx.blocked);
  const service = ctx.services.find((s) => s.toLowerCase() === input.service.trim().toLowerCase());
  if (!service) throw new PhotoSubmitError(`Pick one of the client's services: ${ctx.services.join(", ")}`);
  const geo = ctx.geoPoints.find((g) => g.city.toLowerCase() === input.city.trim().toLowerCase());
  if (!geo) throw new PhotoSubmitError(`Pick one of the client's locations: ${ctx.geoPoints.map((g) => g.city).join(", ")}`);

  const buf = await optimizeImage(await fetchFullImage(c.sourceFileId, { clientAccountId: c.clientAccountId }), { lat: geo.lat, lng: geo.lng });
  const names = allocateFilenames(
    [{ key: c.id, service, city: geo.city, state: geo.state }],
    ctx.clientSlug,
    await existingPhotoNames(c.clientAccountId, ctx.optimizedFolderId)
  );
  const filename = names.get(c.id)!;
  const optimizedFileId = await uploadJpeg(buf, filename, ctx.optimizedFolderId!, { clientAccountId: c.clientAccountId });

  const was = c.status === "REJECTED_AI" ? `AI rejected it (${REASON[c.rejectReason ?? ""] ?? "no reason"}${c.rejectNote ? `: ${c.rejectNote}` : ""})` : "it was rejected";
  const audit = `Approved anyway by the team; ${was}.`;
  await prisma.photoCandidate.update({
    where: { id },
    data: {
      status: "PENDING_APPROVAL",
      rejectReason: null,
      rejectNote: null,
      error: null,
      service,
      city: geo.city,
      state: geo.state,
      lat: geo.lat,
      lng: geo.lng,
      filename,
      optimizedFileId,
      dHash: await dHash(buf),
      gbpLocationName: ctx.gbpLocationName,
      altText,
      caption: clean(input.caption),
      keywords: clean(input.keywords),
      notes: c.notes?.trim() ? `${audit}\n${c.notes}` : audit,
      decidedByUserId: userId,
    },
  });
  return publishPhotoCandidate(id, { userId });
}

/** What the Approve anyway dialog offers: the client's services + locations. */
export async function overrideOptions(clientAccountId: string) {
  const ctx = await buildRunContext(clientAccountId);
  return {
    blocked: ctx.blocked,
    businessName: ctx.clientName,
    services: ctx.services,
    cities: ctx.geoPoints.map((g) => ({ city: g.city, state: g.state })),
    defaultCity: ctx.defaultCity,
  };
}
