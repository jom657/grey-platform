// The one write path for ClientSocialPost (W3 Task 9): a social post made for a client by an approved
// agent action (or, later, the portal), published through the client's own connected channels
// (`getConnector`), now or at a scheduled time, optionally with an image saved to the client's Drive.
// Task 10 adds the HighLevel Social Planner route.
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
export const HIGHLEVEL_NOT_YET = "HighLevel posting isn't available yet.";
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

/**
 * How this client's social posts go out. Only the platform's own channels for now; Task 10 adds the
 * client's linked HighLevel location.
 */
export async function resolveSocialRoute(db: TenantDb, clientAccountId: string): Promise<SocialRoute> {
  void db;
  void clientAccountId;
  return { via: "PLATFORM" };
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
  const cur = await db.clientSocialPost.findFirst({ where: { id: postId }, select: { status: true } });
  if (cur?.status === "PUBLISHED") return { ok: true, status: "PUBLISHED" };
  if (cur?.status === "SCHEDULED") return { ok: true, status: "SCHEDULED" };
  return { ok: false, status: "FAILED", error: ALREADY_HANDLED, detail: `post ${cur?.status ?? "missing"}` };
}

/**
 * Publishes a post (or schedules it). Through `db`, so another agency's post is "Not found". A future
 * `scheduledFor` claims QUEUED → SCHEDULED (the scheduled-posts job posts it). Otherwise the post is
 * claimed QUEUED|FAILED|PARTIAL → PUBLISHING and the channels not yet PUBLISHED are posted.
 */
export async function publishClientSocialPost(db: TenantDb, postId: string, now: Date = new Date()): Promise<PublishSocialResult> {
  const post = await db.clientSocialPost.findFirst({ where: { id: postId } });
  if (!post) return { ok: false, status: "FAILED", error: NOT_FOUND };
  const blocked = await featureBlockFor(post.clientAccountId, ["tool:content"], "Content");
  if (blocked) return { ok: false, status: "FAILED", error: blocked };
  if (post.via === "HIGHLEVEL") return { ok: false, status: "FAILED", error: HIGHLEVEL_NOT_YET };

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
  return publishClaimedSocialPost(db, post, now);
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
