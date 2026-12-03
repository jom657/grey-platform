import type { PhotoRejectReason, Prisma } from "@prisma/client";
import prisma from "@/lib/prisma";
import { buildRunContext, type RunCandidate } from "@/lib/photos/context";
import { fetchFullImage, uploadJpeg, listImagesRecursive } from "@/lib/photos/drive";
import { optimizeImage, dHash, hamming, DUP_THRESHOLD } from "@/lib/photos/image";
import { allocateFilenames } from "@/lib/photos/naming";
import { publishPhotoCandidate } from "@/lib/photos/publish";

export class PhotoSubmitError extends Error {}

export type SubmitInput = {
  clientAccountId: string;
  picked: {
    sourceFileId: string;
    score: number;
    service: string;
    city: string;
    altText: string;
    caption: string;
    keywords: string;
  }[];
  held: { sourceFileId: string; score: number }[];
  rejected: { sourceFileId: string; reason: PhotoRejectReason; note?: string }[];
};

// House copy rule: no em/en dashes in anything we publish.
const clean = (s: string) => s.replace(/\s*[–—]\s*/g, ", ").trim();
const msg = (e: unknown) => (e instanceof Error ? e.message : String(e));

type RowData = Omit<Prisma.PhotoCandidateUncheckedCreateInput, "clientAccountId" | "sourceFileId">;

/** Names already taken: our own rows and anything in the Optimized folder (numbering continues after them). */
export async function existingPhotoNames(clientAccountId: string, optimizedFolderId: string | null): Promise<string[]> {
  const [rows, files] = await Promise.all([
    prisma.photoCandidate.findMany({ where: { clientAccountId, filename: { not: null } }, select: { filename: true } }),
    optimizedFolderId ? listImagesRecursive(optimizedFolderId, null, 0, { clientAccountId }) : Promise.resolve([]),
  ]);
  return [...rows.map((r) => r.filename!), ...files.map((f) => f.name)];
}

/**
 * Apply one run's decisions: validate against the client's lists, optimize +
 * geotag + name + upload the picks, store every decision, and auto-publish when
 * the client allows it. Idempotent per sourceFileId — ids that are no longer
 * candidates (already processed) are ignored.
 */
export async function submitPhotoBatch(input: SubmitInput) {
  const ctx = await buildRunContext(input.clientAccountId);
  if (ctx.blocked) throw new PhotoSubmitError(ctx.blocked);

  const current = new Map<string, RunCandidate>(ctx.candidates.map((c) => [c.sourceFileId, c]));
  const picked = input.picked.filter((p) => current.has(p.sourceFileId)).sort((a, b) => b.score - a.score);
  if (picked.length > ctx.maxPerRun) throw new PhotoSubmitError(`Pick at most ${ctx.maxPerRun} photos`);

  const resolved = picked.map((p) => {
    const service = ctx.services.find((s) => s.toLowerCase() === p.service.trim().toLowerCase());
    if (!service) throw new PhotoSubmitError(`Unknown service "${p.service}". Use one of: ${ctx.services.join(", ")}`);
    const geo = ctx.geoPoints.find((g) => g.city.toLowerCase() === p.city.trim().toLowerCase());
    if (!geo)
      throw new PhotoSubmitError(
        `Unknown city "${p.city}". Use one of: ${ctx.geoPoints.map((g) => `${g.city}, ${g.state}`).join("; ")}`
      );
    return { ...p, service, geo };
  });

  // Optimize highest score first so an in-run near-duplicate keeps the better photo.
  const ready: ((typeof resolved)[number] & { buf: Buffer; hash: string })[] = [];
  const dupes: string[] = [];
  const failed: { sourceFileId: string; error: string }[] = [];
  for (const p of resolved) {
    try {
      const buf = await optimizeImage(await fetchFullImage(p.sourceFileId, { clientAccountId: input.clientAccountId }), { lat: p.geo.lat, lng: p.geo.lng });
      const hash = await dHash(buf);
      if (ready.some((r) => hamming(r.hash, hash) <= DUP_THRESHOLD)) dupes.push(p.sourceFileId);
      else ready.push({ ...p, buf, hash });
    } catch (e) {
      failed.push({ sourceFileId: p.sourceFileId, error: msg(e) });
    }
  }

  const names = allocateFilenames(
    ready.map((r) => ({ key: r.sourceFileId, service: r.service, city: r.geo.city, state: r.geo.state })),
    ctx.clientSlug,
    ready.length ? await existingPhotoNames(input.clientAccountId, ctx.optimizedFolderId) : []
  );

  const upsert = (sourceFileId: string, data: RowData) =>
    prisma.photoCandidate.upsert({
      where: { clientAccountId_sourceFileId: { clientAccountId: input.clientAccountId, sourceFileId } },
      create: { clientAccountId: input.clientAccountId, sourceFileId, sourceName: current.get(sourceFileId)?.name, ...data },
      update: data,
    });

  const pendingIds: string[] = [];
  for (const r of ready) {
    const filename = names.get(r.sourceFileId)!;
    try {
      const optimizedFileId = await uploadJpeg(r.buf, filename, ctx.optimizedFolderId!, { clientAccountId: input.clientAccountId });
      const row = await upsert(r.sourceFileId, {
        status: "PENDING_APPROVAL",
        rejectReason: null,
        rejectNote: null,
        score: r.score,
        service: r.service,
        city: r.geo.city,
        state: r.geo.state,
        lat: r.geo.lat,
        lng: r.geo.lng,
        filename,
        optimizedFileId,
        dHash: r.hash,
        gbpLocationName: ctx.gbpLocationName,
        altText: clean(r.altText),
        caption: clean(r.caption),
        keywords: clean(r.keywords),
        error: null,
      });
      pendingIds.push(row.id);
    } catch (e) {
      failed.push({ sourceFileId: r.sourceFileId, error: msg(e) });
    }
  }
  for (const f of failed) await upsert(f.sourceFileId, { status: "FAILED", error: f.error });
  for (const id of dupes)
    await upsert(id, { status: "REJECTED_AI", rejectReason: "DUPLICATE", rejectNote: "Near-identical to a better photo picked this run" });

  const rejected = input.rejected.filter((r) => current.has(r.sourceFileId));
  for (const r of rejected)
    await upsert(r.sourceFileId, {
      status: "REJECTED_AI",
      rejectReason: r.reason,
      rejectNote: r.note?.trim() ? clean(r.note).slice(0, 160) : null,
    });

  const held = input.held.filter((h) => current.has(h.sourceFileId));
  for (const h of held) {
    const prev = current.get(h.sourceFileId)?.held?.runsHeld ?? 0;
    await upsert(h.sourceFileId, { status: "HELD", score: h.score, runsHeld: prev + 1 });
  }

  let published = 0;
  if (ctx.autoPublish) {
    for (const id of pendingIds) {
      const res = await publishPhotoCandidate(id, { auto: true });
      if (res.ok && res.status !== "FAILED") published += 1;
    }
  }

  const counts = {
    picked: pendingIds.length,
    rejected: rejected.length + dupes.length,
    held: held.length,
    failed: failed.length,
    published,
  };
  const mode = ctx.autoPublish ? "auto-published" : "awaiting approval";
  const headline =
    `OK — ${counts.picked} picked${counts.picked ? ` (${mode})` : ""} · ${counts.rejected} rejected · ${counts.held} held` +
    (counts.failed ? ` · ${counts.failed} failed` : "");
  return { headline, counts };
}
