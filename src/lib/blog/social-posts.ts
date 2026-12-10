// The one write path for ClientSocialPost (W3 Task 9): a social post made for a client by an approved
// agent action (or, later, the portal), published through the client's own connected channels
// (`getConnector`), now or at a scheduled time, optionally with an image saved to the client's Drive.
// A client with a linked HighLevel location posts through HighLevel's Social Planner instead
// (`via: "HIGHLEVEL"`, W3 Task 10): one HighLevel post covers every channel, HighLevel holds any
// schedule (the due tick skips it), and a location without the planner scopes fails with "Reconnect
// HighLevel...", never falling back to the platform's channels.
//
// Whose accounts (grey-label rule 1): each channel posts on the client's own connection (the
// connectors read it by clientAccountId); never an env login.
// Safe mode: `publishClientSocialPost` calls assertOutboundAllowed("social", client) before it claims,
// and every connector send is guarded again at the send layer.
// Never post twice: a publish claims the post first (QUEUED|FAILED|PARTIAL → PUBLISHING), posts only
// the channels not already PUBLISHED in `results`, and records each accepted channel at once, so a
// retry (approve again) or a crash never sends a channel a second time.
//
// Every function here takes the caller's db (tenantDb(agencyId) from portal and action code) and
// proves the row through it first. The scheduler's due-post tick lives in social-post-scheduler.ts
// (raw prisma, team code), so this file never needs the unscoped client.
import type { SocialChannel } from "@prisma/client";
import type { TenantDb } from "@/lib/tenant/db";
import { featureBlockFor } from "@/lib/agencies/features";
import { assertOutboundAllowed } from "@/lib/platform/outbound";
import { getConnector } from "@/lib/blog/channels";
import { publicMediaUrl } from "@/lib/meta/public-media";
import { driveDirectUrl } from "@/lib/gbp/media";
import { fetchFullImage } from "@/lib/photos/drive";
import {
  SocialPlannerAmbiguousError,
  SocialPlannerError,
  clientHighLevelLocation,
  createSocialPlannerPost,
  listSocialAccounts,
  pickAccounts,
  uploadSocialMedia,
} from "@/lib/crm/social-planner";

export type SocialRoute = { via: "PLATFORM" } | { via: "HIGHLEVEL"; locationId: string; canPost: boolean };

export type SocialResult = {
  channel: SocialChannel;
  status: "PUBLISHED" | "FAILED";
  externalId?: string;
  url?: string;
  error?: string;
};

export type PublishSocialResult =
  | { ok: true; status: "PUBLISHED" | "SCHEDULED" }
  | { ok: false; status: "PARTIAL" | "FAILED"; error: string; detail?: string };

export const ALREADY_HANDLED = "Already handled";
export const HIGHLEVEL_RECONNECT = "Reconnect HighLevel for this client to allow social posts.";
export const HIGHLEVEL_NOT_LINKED = "HighLevel isn't connected for this client.";
export const HIGHLEVEL_UNCLEAR = "HighLevel may have received this post. Check the client's Social Planner before asking again.";
export const HIGHLEVEL_FAILED = "Posting through HighLevel failed. Try again.";
/** A platform post left PUBLISHING (a crash mid-post, or a failed save after a channel took it). */
export const SOCIAL_MAY_HAVE_POSTED = "Some channels may have posted. Check them before asking again.";
const NOT_FOUND = "Not found";
const NO_CHANNELS = "Pick at least one channel.";
const NO_CONNECTOR = "This channel can't be posted to from here.";

/** What staff read for each channel (fixed: never a provider's own text). */
export const SOCIAL_CHANNEL_LABELS: Record<SocialChannel, string> = {
  GBP: "Business Profile",
  FACEBOOK: "Facebook",
  INSTAGRAM: "Instagram",
  LINKEDIN: "LinkedIn",
  X: "X",
  PINTEREST: "Pinterest",
  WORDPRESS_COM: "WordPress.com",
  BLOGGER: "Blogger",
  TUMBLR: "Tumblr",
};

/* eslint-disable @typescript-eslint/no-explicit-any */
/** The calls the publish body makes; both `tenantDb(agencyId)` and `prisma` (the scheduler) fit. */
export type SocialPostDb = {
  clientSocialPost: {
    findFirst(args: any): Promise<any>;
    update(args: any): Promise<any>;
  };
};
/* eslint-enable @typescript-eslint/no-explicit-any */

/** A post as the publish body needs it. */
export type ClaimedSocialPost = {
  id: string;
  clientAccountId: string;
  text: string;
  link: string | null;
  channels: SocialChannel[];
  imageDriveFileId: string | null;
  results: unknown;
};

const label = (c: SocialChannel) => SOCIAL_CHANNEL_LABELS[c] ?? c;
const raw = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** "Facebook", "Facebook and Instagram", "Facebook, Instagram and X". */
export function channelList(channels: SocialChannel[]): string {
  const names = channels.map(label);
  if (names.length <= 1) return names.join("");
  return `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}

/** The stored `results`, keeping only well-formed entries. */
export function parseSocialResults(v: unknown): SocialResult[] {
  if (!Array.isArray(v)) return [];
  return v.filter(
    (r): r is SocialResult =>
      !!r && typeof r === "object" && typeof (r as SocialResult).channel === "string" && ((r as SocialResult).status === "PUBLISHED" || (r as SocialResult).status === "FAILED"),
  );
}

/** e.g. `Posted to Facebook. Instagram failed.` Channel names come from the fixed label map. */
export function socialOutcomeText(results: SocialResult[]): string {
  const posted = results.filter((r) => r.status === "PUBLISHED").map((r) => r.channel);
  const failed = results.filter((r) => r.status === "FAILED").map((r) => r.channel);
  const parts: string[] = [];
  if (posted.length) parts.push(`Posted to ${channelList(posted)}.`);
  if (failed.length) parts.push(`${channelList(failed)} failed.`);
  return parts.join(" ") || "Nothing was posted.";
}

/** The raw errors per channel, for the team only. */
function rawErrors(results: SocialResult[]): string | undefined {
  const lines = results.filter((r) => r.status === "FAILED").map((r) => `${label(r.channel)}: ${r.error ?? "failed"}`);
  return lines.length ? lines.join("; ") : undefined;
}

/**
 * The image URL handed to connectors: a signed app URL serving a clean JPEG of the post's Drive image
 * (Instagram and Business Profile download it themselves), or the Drive link when the app isn't on
 * public https (local dev).
 */
export function socialImageUrl(post: { id: string; imageDriveFileId: string | null }): string | null {
  if (!post.imageDriveFileId) return null;
  try {
    return publicMediaUrl("social", post.id);
  } catch {
    return driveDirectUrl(post.imageDriveFileId);
  }
}

/** How this client's social posts go out: through its linked HighLevel location, else the platform's channels. */
export async function resolveSocialRoute(db: TenantDb, clientAccountId: string): Promise<SocialRoute> {
  const location = await clientHighLevelLocation(db, clientAccountId);
  return location ? { via: "HIGHLEVEL", locationId: location.locationId, canPost: location.canPost } : { via: "PLATFORM" };
}

/**
 * Creates a QUEUED post. The client is proven through `db` first (a tenant db can't see another
 * agency's client: "Not found"), then `tool:content`. Publish it with `publishClientSocialPost`.
 */
export async function createClientSocialPostWith(
  db: TenantDb,
  clientAccountId: string,
  input: {
    via: "PLATFORM" | "HIGHLEVEL";
    text: string;
    link?: string | null;
    channels: SocialChannel[];
    imageDriveFileId?: string | null;
    scheduledFor?: Date | null;
    source: "agent" | "portal";
  },
  userId: string,
): Promise<{ ok: true; postId: string } | { ok: false; error: string }> {
  const visible = await db.clientAccount.findFirst({ where: { id: clientAccountId }, select: { id: true } });
  if (!visible) return { ok: false, error: NOT_FOUND };
  const blocked = await featureBlockFor(clientAccountId, ["tool:content"], "Content");
  if (blocked) return { ok: false, error: blocked };
  if (input.channels.length === 0) return { ok: false, error: NO_CHANNELS };
  const created = await db.clientSocialPost.create({
    data: {
      clientAccountId,
      via: input.via,
      text: input.text,
      link: input.link ?? null,
      channels: [...new Set(input.channels)],
      imageDriveFileId: input.imageDriveFileId ?? null,
      scheduledFor: input.scheduledFor ?? null,
      status: "QUEUED",
      source: input.source,
      createdById: userId || null,
    },
    select: { id: true },
  });
  return { ok: true, postId: created.id };
}

/** After a claim matched nothing: a post that went out or is scheduled counts as done. */
async function settled(db: SocialPostDb, postId: string): Promise<PublishSocialResult> {
  const cur = await db.clientSocialPost.findFirst({ where: { id: postId }, select: { status: true, via: true } });
  if (cur?.status === "PUBLISHED") return { ok: true, status: "PUBLISHED" };
  if (cur?.status === "SCHEDULED") return { ok: true, status: "SCHEDULED" };
  // A post left PUBLISHING can never be claimed again: say so, never "try again".
  if (cur?.status === "PUBLISHING" && cur.via === "HIGHLEVEL") return { ok: false, status: "FAILED", error: HIGHLEVEL_UNCLEAR, detail: "post PUBLISHING" };
  if (cur?.status === "PUBLISHING") return { ok: false, status: "FAILED", error: SOCIAL_MAY_HAVE_POSTED, detail: "post PUBLISHING" };
  return { ok: false, status: "FAILED", error: ALREADY_HANDLED, detail: `post ${cur?.status ?? "missing"}` };
}

/**
 * Publishes a post (or schedules it). Through `db`, so another agency's post is "Not found". A future
 * `scheduledFor` claims QUEUED → SCHEDULED (the scheduled-posts job posts it). Otherwise the post is
 * claimed QUEUED|FAILED|PARTIAL → PUBLISHING, read again, and the channels not yet PUBLISHED in that
 * fresh read are posted (an earlier run may have recorded a channel between the first read and the claim).
 */
export async function publishClientSocialPost(db: TenantDb, postId: string, now: Date = new Date()): Promise<PublishSocialResult> {
  const post = await db.clientSocialPost.findFirst({ where: { id: postId } });
  if (!post) return { ok: false, status: "FAILED", error: NOT_FOUND };
  const blocked = await featureBlockFor(post.clientAccountId, ["tool:content"], "Content");
  if (blocked) return { ok: false, status: "FAILED", error: blocked };
  if (post.via === "HIGHLEVEL") return publishViaHighLevel(db, post, now);

  assertOutboundAllowed("social", post.clientAccountId);

  if (post.scheduledFor && new Date(post.scheduledFor).getTime() > now.getTime()) {
    const claim = await db.clientSocialPost.updateMany({ where: { id: postId, status: "QUEUED" }, data: { status: "SCHEDULED" } });
    return claim.count === 1 ? { ok: true, status: "SCHEDULED" } : settled(db, postId);
  }

  const claim = await db.clientSocialPost.updateMany({
    where: { id: postId, status: { in: ["QUEUED", "FAILED", "PARTIAL"] } },
    data: { status: "PUBLISHING", error: null },
  });
  if (claim.count !== 1) return settled(db, postId);
  const fresh = await db.clientSocialPost.findFirst({ where: { id: postId } });
  if (!fresh) return { ok: false, status: "FAILED", error: NOT_FOUND };
  return publishClaimedSocialPost(db, fresh, now);
}

/** Post, as HighLevel's planner takes it: the link goes at the end of the caption. */
const plannerSummary = (post: { text: string; link: string | null }) => (post.link ? `${post.text}

${post.link}` : post.text);

/**
 * The HighLevel route. Claims QUEUED|FAILED|PARTIAL → PUBLISHING, then makes ONE HighLevel post for
 * all channels (a future `scheduledFor` is HighLevel's schedule: the post is SCHEDULED, and the due tick
 * never touches it). Every channel is recorded with the HighLevel post id as `externalId`. A post
 * already sent or scheduled never claims again, so approving twice makes no second HighLevel post.
 */
async function publishViaHighLevel(
  db: TenantDb,
  post: ClaimedSocialPost & { scheduledFor: Date | string | null; status: string },
  now: Date,
): Promise<PublishSocialResult> {
  // Already sent to (or scheduled in) HighLevel: done, whatever the install's scopes say now.
  if (post.status === "PUBLISHED" || post.status === "SCHEDULED") return settled(db, post.id);
  const location = await clientHighLevelLocation(db, post.clientAccountId);
  if (!location) return { ok: false, status: "FAILED", error: HIGHLEVEL_NOT_LINKED };
  if (!location.canPost) return { ok: false, status: "FAILED", error: HIGHLEVEL_RECONNECT };
  assertOutboundAllowed("crm", location.locationId);

  const claim = await db.clientSocialPost.updateMany({
    where: { id: post.id, status: { in: ["QUEUED", "FAILED", "PARTIAL"] } },
    data: { status: "PUBLISHING", error: null },
  });
  if (claim.count !== 1) return settled(db, post.id);
  return createOnHighLevel(db, post.id, location.locationId, now);
}

/** The HighLevel create for a post this call just claimed PUBLISHING, from a fresh read of the post. */
async function createOnHighLevel(db: TenantDb, claimedId: string, locationId: string, now: Date): Promise<PublishSocialResult> {
  const post = (await db.clientSocialPost.findFirst({ where: { id: claimedId } })) as (ClaimedSocialPost & { scheduledFor: Date | string | null }) | null;
  if (!post) return { ok: false, status: "FAILED", error: NOT_FOUND };

  const fail = async (error: string, detail?: string): Promise<PublishSocialResult> => {
    await db.clientSocialPost.update({ where: { id: post.id }, data: { status: "FAILED", error: detail ?? error } });
    return { ok: false, status: "FAILED", error, ...(detail ? { detail } : {}) };
  };
  // Outcome unknown: the post stays PUBLISHING (never claimable again) and says so.
  const unclear = async (detail: string): Promise<PublishSocialResult> => {
    await db.clientSocialPost.update({ where: { id: post.id }, data: { error: HIGHLEVEL_UNCLEAR } }).catch(() => {});
    return { ok: false, status: "FAILED", error: HIGHLEVEL_UNCLEAR, detail };
  };
  try {
    const { accountIds, missing } = pickAccounts(await listSocialAccounts(locationId), post.channels);
    if (missing.length > 0) return fail(`${channelList(missing)} isn't connected in HighLevel for this client.`);
    const mediaUrls: string[] = [];
    if (post.imageDriveFileId) {
      const data = await fetchFullImage(post.imageDriveFileId, { clientAccountId: post.clientAccountId });
      const png = data.subarray(0, 4).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47]));
      mediaUrls.push(await uploadSocialMedia(locationId, { name: png ? "post.png" : "post.jpg", mimeType: png ? "image/png" : "image/jpeg", data }));
    }
    const scheduleDate = post.scheduledFor && new Date(post.scheduledFor).getTime() > now.getTime() ? new Date(post.scheduledFor) : null;
    let postId: string;
    try {
      ({ postId } = await createSocialPlannerPost(locationId, { accountIds, summary: plannerSummary(post), mediaUrls, scheduleDate }, now));
    } catch (e) {
      if (!(e instanceof SocialPlannerAmbiguousError)) throw e;
      return unclear(raw(e).slice(0, 500));
    }
    // HighLevel holds the post now. From here on the post is never made claimable again.
    const status = scheduleDate ? ("SCHEDULED" as const) : ("PUBLISHED" as const);
    const results: SocialResult[] = post.channels.map((channel) => ({ channel, status: "PUBLISHED", externalId: postId }));
    const data = { status, results, error: null, ...(status === "PUBLISHED" ? { publishedAt: now } : {}) };
    for (let attempt = 1; ; attempt++) {
      try {
        await db.clientSocialPost.update({ where: { id: post.id }, data });
        break;
      } catch (e) {
        if (attempt === 2) {
          console.error(`[social-posts] HighLevel post ${postId} was created for post ${post.id} but could not be saved:`, raw(e));
          return unclear(`HighLevel post ${postId} created; save failed: ${raw(e).slice(0, 300)}`);
        }
      }
    }
    return { ok: true, status };
  } catch (e) {
    if (e instanceof SocialPlannerError) return fail(e.message);
    return fail(HIGHLEVEL_FAILED, raw(e).slice(0, 500));
  }
}

/**
 * Posts a post already claimed PUBLISHING (by `publishClientSocialPost` or the scheduled-posts tick).
 * Channels already PUBLISHED in `results` are skipped; each channel that accepts is recorded before
 * the next is tried, so nothing is ever sent twice (a failed bookkeeping write leaves the post
 * PUBLISHING, never back in a state that posts again). The roll-up: every channel PUBLISHED →
 * PUBLISHED; some → PARTIAL; none → FAILED. Raw provider text stays in `results` / `error` (shown to
 * the team; agencies read the fixed outcome text).
 */
export async function publishClaimedSocialPost(db: SocialPostDb, post: ClaimedSocialPost, now: Date = new Date()): Promise<PublishSocialResult> {
  const prior = parseSocialResults(post.results);
  const imageUrl = socialImageUrl(post);
  const results: SocialResult[] = [];
  const merged = (from: number) => [...results, ...prior.filter((r) => !post.channels.slice(0, from).includes(r.channel))];

  for (const [i, channel] of post.channels.entries()) {
    const done = prior.find((r) => r.channel === channel && r.status === "PUBLISHED");
    if (done) {
      results.push(done);
      continue;
    }
    const connector = getConnector(channel);
    let result: SocialResult;
    if (!connector) {
      result = { channel, status: "FAILED", error: NO_CONNECTOR };
    } else {
      try {
        const out = await connector.publish({ clientAccountId: post.clientAccountId, text: post.text, link: post.link, imageUrl, title: null });
        result = { channel, status: "PUBLISHED", externalId: out.externalId, ...(out.url ? { url: out.url } : {}) };
      } catch (e) {
        result = { channel, status: "FAILED", error: raw(e).slice(0, 500) };
      }
    }
    results.push(result);
    if (result.status === "PUBLISHED") {
      await db.clientSocialPost.update({ where: { id: post.id }, data: { results: merged(i + 1) } });
    }
  }

  const posted = results.filter((r) => r.status === "PUBLISHED").length;
  const status = posted === results.length ? "PUBLISHED" : posted > 0 ? "PARTIAL" : "FAILED";
  const detail = rawErrors(results);
  await db.clientSocialPost.update({
    where: { id: post.id },
    data: { status, results, error: detail ?? null, ...(posted > 0 ? { publishedAt: now } : {}) },
  });
  if (status === "PUBLISHED") return { ok: true, status };
  return { ok: false, status, error: socialOutcomeText(results), ...(detail ? { detail } : {}) };
}

/**
 * Cancels a post that hasn't fully gone out: SCHEDULED (platform route), QUEUED, FAILED or PARTIAL →
 * CANCELLED. Anything else is "Already handled". No feature check: cancelling only stops something.
 */
export async function cancelClientSocialPostWith(db: TenantDb, postId: string): Promise<{ ok: true } | { ok: false; error: string }> {
  const post = await db.clientSocialPost.findFirst({ where: { id: postId }, select: { status: true, via: true } });
  if (!post) return { ok: false, error: NOT_FOUND };
  const cancellable = (post.status === "SCHEDULED" && post.via === "PLATFORM") || ["QUEUED", "FAILED", "PARTIAL"].includes(post.status);
  if (!cancellable) return { ok: false, error: ALREADY_HANDLED };
  const claim = await db.clientSocialPost.updateMany({ where: { id: postId, status: post.status }, data: { status: "CANCELLED" } });
  return claim.count === 1 ? { ok: true } : { ok: false, error: ALREADY_HANDLED };
}
