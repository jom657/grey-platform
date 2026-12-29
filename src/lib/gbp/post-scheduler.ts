import { featureBlockFor, featureClientWhere } from "@/lib/agencies/features";
import { locationUsableByClient } from "@/lib/agencies/google";
import prisma from "@/lib/prisma";
import { isGbpConfigured } from "./oauth";
import { LOCATION_UNLINKED, publishClaimedGbpPost } from "./post-actions";
import { getPostProvider } from "./content";
import { pickPostImage } from "./media";
import { notifyGbpPost } from "./notify";
import { getClientGbpLocationNames } from "./linkage";
import { parseTopics } from "./content/topic-calendar";

/** Advance a due date by the client's cadence. Unknown cadence defaults to weekly. */
export function advanceCadence(from: Date, cadence: string): Date {
  const d = new Date(from);
  switch (cadence) {
    case "TWICE_WEEKLY":
      d.setUTCDate(d.getUTCDate() + 3);
      break;
    case "BIWEEKLY":
      d.setUTCDate(d.getUTCDate() + 14);
      break;
    case "MONTHLY":
      d.setUTCMonth(d.getUTCMonth() + 1);
      break;
    case "WEEKLY":
    default:
      d.setUTCDate(d.getUTCDate() + 7);
      break;
  }
  return d;
}

function usedImageIds(raw: unknown): string[] {
  return Array.isArray(raw) ? (raw as unknown[]).filter((x): x is string => typeof x === "string") : [];
}

/**
 * Local-post sweep for clients with the master switch (`enabled`) and `postsEnabled` both on. Per due client: draft via the configured
 * provider, pick a Drive image, create a GbpPost. If the client is fully-auto AND
 * an image exists, publish to Google now; otherwise queue for approval (this is
 * also the fallback when auto has no image — never a text-only post). Independent
 * of the review ticks. Per-client errors never abort the sweep.
 */
export async function tickGbpPosts(): Promise<{
  ran: number;
  queued: number;
  published: number;
  failed: number;
}> {
  const now = new Date();
  const configs = await prisma.gbpAutomationConfig.findMany({
    where: { enabled: true, postsEnabled: true, clientAccount: featureClientWhere("tool:gbp") },
  });
  let ran = 0;
  let queued = 0;
  let published = 0;
  let failed = 0;

  for (const config of configs) {
    if (config.nextPostAt && config.nextPostAt > now) continue; // not due yet

    try {
      const locationNames = await getClientGbpLocationNames(config.clientAccountId);
      if (locationNames.length === 0) {
        // Nothing to post to — advance so we don't re-check every tick.
        await prisma.gbpAutomationConfig.update({
          where: { id: config.id },
          data: { nextPostAt: advanceCadence(now, config.postCadence) },
        });
        continue;
      }
      const locationName = locationNames[0];
      const account = await prisma.clientAccount.findUnique({
        where: { id: config.clientAccountId },
        select: { aiContext: true },
      });

      ran++;

      // 1) Draft. A provider throw (no key / empty topics) holds a FAILED row.
      let draft: { body: string; angle: string; suggestedCta: { type: string; url: string | null } | null } | null = null;
      let genError: string | null = null;
      try {
        draft = await getPostProvider(config.postContentStrategy).generate({
          config,
          businessInfo: account?.aiContext ?? null,
          services: null,
        });
      } catch (e) {
        genError = e instanceof Error ? e.message : String(e);
      }

      const advance = { nextPostAt: advanceCadence(now, config.postCadence) };

      if (!draft) {
        const rec = await prisma.gbpPost.create({
          data: {
            clientAccountId: config.clientAccountId,
            locationName,
            status: "FAILED",
            body: "",
            contentStrategy: config.postContentStrategy,
            error: genError ?? "generation failed",
          },
        });
        await notifyGbpPost({ config, post: rec, kind: "failed" });
        failed++;
        await prisma.gbpAutomationConfig.update({ where: { id: config.id }, data: advance });
        continue;
      }

      // 2) Image + CTA resolution.
      const image = await pickPostImage(config);
      const ctaUrl = draft.suggestedCta?.url ?? config.postCtaUrl;
      const ctaType = draft.suggestedCta?.type ?? config.postCtaType;

      // 3) Create the QUEUED record.
      const rec = await prisma.gbpPost.create({
        data: {
          clientAccountId: config.clientAccountId,
          locationName,
          status: "QUEUED",
          body: draft.body,
          angle: draft.angle,
          contentStrategy: config.postContentStrategy,
          ctaType: ctaUrl ? ctaType : null,
          ctaUrl: ctaUrl ?? null,
          imageDriveFileId: image?.driveFileId ?? null,
          imageUrl: image?.publicUrl ?? null,
          imageSource: image ? "DRIVE" : null,
        },
      });

      // 4) Advance bookkeeping: cadence, used-image rotation, topic cursor.
      const used = usedImageIds(config.postUsedImageFileIds);
      if (image) used.push(image.driveFileId);
      const cfgUpdate: Record<string, unknown> = { ...advance, postUsedImageFileIds: used };
      if (config.postContentStrategy === "TOPIC_CALENDAR") {
        const { topics, cursor } = parseTopics(config.postTopics);
        if (topics.length) cfgUpdate.postTopics = { topics, cursor: (cursor + 1) % topics.length };
      }
      await prisma.gbpAutomationConfig.update({ where: { id: config.id }, data: cfgUpdate });

      // 5) Auto-publish only when fully-auto AND an image is present. The post is already in the
      // approval queue, so take it out first: someone may have approved, edited or discarded it.
      if (config.postAutoPublish && image) {
        const [claimed] = await prisma.gbpPost.updateManyAndReturn({
          where: { id: rec.id, status: "QUEUED" },
          data: { status: "PUBLISHED", publishedAt: new Date() },
        });
        if (!claimed) continue;
        const res = await publishClaimedGbpPost(prisma, claimed, { onFail: "FAILED", auto: true });
        if (res.ok) {
          await notifyGbpPost({ config, post: claimed, kind: "published" });
          published++;
        } else {
          await notifyGbpPost({ config, post: { ...claimed, error: res.error }, kind: "failed" });
          failed++;
        }
      } else {
        await notifyGbpPost({ config, post: rec, kind: "awaitingApproval" });
        queued++;
      }
    } catch (err) {
      console.error(
        `[gbp-posts] client ${config.clientAccountId} failed:`,
        err instanceof Error ? err.message : err
      );
    }
  }

  return { ran, queued, published, failed };
}

const DUE_BATCH = 50;

/** Why a due post can't go out any more, or null. Same checks as approving it (preflight D8). */
async function duePostBlock(post: { clientAccountId: string; locationName: string }): Promise<string | null> {
  if (await featureBlockFor(post.clientAccountId, ["tool:gbp"], "Business Profile")) return "Business Profile is off for this agency.";
  const client = await prisma.clientAccount.findUnique({ where: { id: post.clientAccountId }, select: { status: true } });
  if (client?.status !== "ACTIVE") return "This client is cancelled, so nothing can run for it.";
  if (!(await isGbpConfigured({ clientAccountId: post.clientAccountId }))) return "Connect Business Profile for this agency first.";
  if (!(await locationUsableByClient(post.clientAccountId, post.locationName))) return LOCATION_UNLINKED;
  return null;
}

/**
 * The scheduled-posts job's Business Profile half: SCHEDULED posts whose time has come, oldest
 * first, at most 50 per tick. Each is re-checked (feature, client ACTIVE, login, location), claimed
 * SCHEDULED → PUBLISHED, then published. A failed check or a Google failure leaves it FAILED with the
 * error, never back to SCHEDULED, so it can't loop. Team scheduler code on raw prisma (like
 * tickGbpPosts); never import it from portal code. The client's `enabled` switch isn't checked: a person
 * approved each of these for a date, and clients never put on the tool can have them too.
 */
export async function publishDueGbpPosts(now: Date = new Date()): Promise<{ published: number; failed: number }> {
  const due = await prisma.gbpPost.findMany({
    where: { status: "SCHEDULED", scheduledFor: { lte: now } },
    orderBy: { scheduledFor: "asc" },
    take: DUE_BATCH,
  });
  let published = 0;
  let failed = 0;
  for (const post of due) {
    try {
      const block = await duePostBlock(post);
      if (block) {
        const res = await prisma.gbpPost.updateMany({ where: { id: post.id, status: "SCHEDULED" }, data: { status: "FAILED", error: block } });
        if (res.count === 1) failed++;
        continue;
      }
      // Google gets the row as claimed: its image may have changed since the list was read.
      const [claimed] = await prisma.gbpPost.updateManyAndReturn({
        where: { id: post.id, status: "SCHEDULED" },
        data: { status: "PUBLISHED", publishedAt: now },
      });
      if (!claimed) continue; // cancelled or taken by another tick
      const res = await publishClaimedGbpPost(prisma, claimed, { onFail: "FAILED" });
      if (res.ok) published++;
      else failed++;
    } catch (err) {
      console.error(`[gbp-posts] scheduled post ${post.id} failed:`, err instanceof Error ? err.message : err);
    }
  }
  return { published, failed };
}
