// HighLevel Social Planner: the route a client's social posts take when the client has a linked
// HighLevel location (W3 Task 10). The location's own install posts for it (grey-label rule 1: the
// client's own login, never an env login).
//
// Pinned request and response shapes (public HighLevel API v2 docs, gathered 2026-12-10; the client
// sends `Version: 2021-07-28`, whose create-post doc has the same path and body):
//   Create post:  https://marketplace.gohighlevel.com/docs/ghl/social-planner/create-post.md
//   Get accounts: https://marketplace.gohighlevel.com/docs/ghl/social-planner/get-account.md
//   Upload file:  https://marketplace.gohighlevel.com/docs/ghl/medias/upload-media-content.md
// Create post: POST /social-media-posting/{locationId}/posts, scope socialplanner/post.write, body
//   { accountIds, summary, media: [{ url, type }], status, scheduleDate?, type: "post", userId };
//   userId is required for OAuth channel posts; scheduleDate (ISO) is required for status "scheduled" and
//   must be at least a minute ahead; the created id is results.post._id.
// Get accounts: GET /social-media-posting/{locationId}/accounts, scope socialplanner/account.readonly,
//   results.accounts[] of { id, name, platform, isExpired, active }.
// Upload file: POST /medias/upload-file, multipart (file, name), scope medias.write, 200 { url, fileId }.
// Users: GET /users/?locationId=<id>, scope users.readonly, users[].roles.role ("admin" | "user").
//
// Safe mode: every send and read here starts with assertOutboundAllowed("crm", locationId).
import type { SocialChannel } from "@prisma/client";
import type { TenantDb } from "@/lib/tenant/db";
import prisma from "@/lib/prisma";
import { assertOutboundAllowed } from "@/lib/platform/outbound";
import { crmFetch } from "./client";

/** Scopes a location must have granted for posts. Existing installs must re-authorize to get the new ones. */
export const SOCIAL_PLANNER_SCOPES = ["socialplanner/post.write", "socialplanner/account.readonly", "medias.write", "users.readonly"] as const;

/** A failure whose message is fixed text safe to show agencies. Anything else is raw provider text. */
export class SocialPlannerError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SocialPlannerError";
  }
}

/** The create request was sent but its outcome is unknown (timeout, network error, 5xx, no id back): HighLevel may hold the post. */
export class SocialPlannerAmbiguousError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SocialPlannerAmbiguousError";
  }
}

export const NO_ADMIN_USER = "HighLevel has no admin user for this client, so social posts can't be sent.";

/**
 * The client's linked HighLevel location and whether its install may post. Read through `db` (a tenant
 * db can't see another agency's client), then the platform-only install row by locationId.
 */
export async function clientHighLevelLocation(db: TenantDb, clientAccountId: string): Promise<{ locationId: string; canPost: boolean } | null> {
  const source = await db.clientDataSource.findFirst({ where: { clientAccountId, service: "GHL" }, select: { id: true } });
  if (!source) return null;
  const id = await db.clientDataSourceId.findFirst({
    where: { dataSourceId: source.id, active: true, releasedAt: null },
    orderBy: { createdAt: "asc" },
    select: { externalId: true },
  });
  if (!id) return null;
  const install = await prisma.ghlLocation.findUnique({ where: { locationId: id.externalId }, select: { locationId: true, scopes: true } });
  if (!install) return null;
  const granted = new Set(install.scopes.split(/\s+/).filter(Boolean));
  return { locationId: install.locationId, canPost: SOCIAL_PLANNER_SCOPES.every((s) => granted.has(s)) };
}

/** HighLevel's platform name per channel; null where Social Planner has no such account type. */
export const HIGHLEVEL_PLATFORM: Record<SocialChannel, string | null> = {
  FACEBOOK: "facebook",
  INSTAGRAM: "instagram",
  GBP: "google",
  LINKEDIN: "linkedin",
  X: "twitter",
  PINTEREST: "pinterest",
  WORDPRESS_COM: null,
  BLOGGER: null,
  TUMBLR: null,
};

export type SocialAccount = { id: string; platform: string; name: string; expired: boolean };

async function planner<T>(locationId: string, path: string, init: RequestInit = {}): Promise<T> {
  const res = await crmFetch(locationId, path, init);
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    throw new Error(`HighLevel ${init.method ?? "GET"} ${path} -> ${res.status}: ${text || res.statusText}`);
  }
  return (await res.json()) as T;
}

/** The location's connected social accounts. */
export async function listSocialAccounts(locationId: string): Promise<SocialAccount[]> {
  assertOutboundAllowed("crm", locationId);
  const body = await planner<{ results?: { accounts?: Record<string, unknown>[] } }>(locationId, `/social-media-posting/${encodeURIComponent(locationId)}/accounts`);
  return (body.results?.accounts ?? []).map((a) => ({
    id: String(a.id),
    platform: String(a.platform ?? "").toLowerCase(),
    name: String(a.name ?? ""),
    expired: a.isExpired === true || a.active === false,
  }));
}

/** The account ids for the channels (expired accounts don't count) and the channels with none. */
export function pickAccounts(accounts: SocialAccount[], channels: SocialChannel[]): { accountIds: string[]; missing: SocialChannel[] } {
  const accountIds: string[] = [];
  const missing: SocialChannel[] = [];
  for (const channel of channels) {
    const platform = HIGHLEVEL_PLATFORM[channel];
    const found = platform ? accounts.filter((a) => a.platform === platform && !a.expired) : [];
    if (found.length === 0) missing.push(channel);
    else accountIds.push(...found.map((a) => a.id));
  }
  return { accountIds: [...new Set(accountIds)], missing };
}

/** Uploads an image to the location's media library and returns its hosted url. */
export async function uploadSocialMedia(locationId: string, image: { name: string; mimeType: string; data: Buffer }): Promise<string> {
  assertOutboundAllowed("crm", locationId);
  const form = new FormData();
  form.set("file", new Blob([new Uint8Array(image.data)], { type: image.mimeType }), image.name);
  form.set("name", image.name);
  const body = await planner<{ url?: string }>(locationId, "/medias/upload-file", { method: "POST", body: form });
  if (!body.url) throw new Error("HighLevel upload returned no url");
  return body.url;
}

/** The first admin user of the location (HighLevel requires a userId on OAuth channel posts). */
async function adminUserId(locationId: string): Promise<string> {
  const body = await planner<{ users?: { id?: string; roles?: { role?: string } }[] }>(locationId, `/users/?locationId=${encodeURIComponent(locationId)}`);
  const admin = (body.users ?? []).find((u) => u.id && String(u.roles?.role ?? "").toLowerCase() === "admin");
  if (!admin?.id) throw new SocialPlannerError(NO_ADMIN_USER);
  return admin.id;
}

const MEDIA_TYPES: Record<string, string> = { jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", gif: "image/gif" };
const mediaType = (url: string) => MEDIA_TYPES[(url.split(/[?#]/)[0].split(".").pop() ?? "").toLowerCase()] ?? "image/jpeg";

/**
 * Creates the post: now ("published") or, with a future `scheduleDate`, "scheduled" (HighLevel then
 * holds the schedule). `summary` already carries any link at its end.
 */
export async function createSocialPlannerPost(
  locationId: string,
  input: { accountIds: string[]; summary: string; mediaUrls: string[]; scheduleDate: Date | null },
  now: Date = new Date(),
): Promise<{ postId: string }> {
  assertOutboundAllowed("crm", locationId);
  const userId = await adminUserId(locationId);
  const scheduled = input.scheduleDate !== null && input.scheduleDate.getTime() > now.getTime();
  const body = {
    accountIds: input.accountIds,
    summary: input.summary,
    media: input.mediaUrls.map((url) => ({ url, type: mediaType(url) })),
    status: scheduled ? "scheduled" : "published",
    ...(scheduled && input.scheduleDate ? { scheduleDate: input.scheduleDate.toISOString() } : {}),
    type: "post",
    userId,
  };
  // Only the create call below can leave a post behind. A 4xx means HighLevel refused it (a plain
  // Error: nothing was made); a timeout, network error, 5xx or a reply with no id is ambiguous.
  const path = `/social-media-posting/${encodeURIComponent(locationId)}/posts`;
  let res: Response;
  try {
    res = await crmFetch(locationId, path, { method: "POST", body: JSON.stringify(body) });
  } catch (e) {
    throw new SocialPlannerAmbiguousError(`HighLevel POST ${path} did not answer: ${e instanceof Error ? e.message : String(e)}`);
  }
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    const msg = `HighLevel POST ${path} -> ${res.status}: ${text || res.statusText}`;
    throw res.status >= 500 ? new SocialPlannerAmbiguousError(msg) : new Error(msg);
  }
  const out = (await res.json().catch(() => null)) as { results?: { post?: { _id?: string } } } | null;
  const postId = out?.results?.post?._id;
  if (!postId) throw new SocialPlannerAmbiguousError("HighLevel create post returned no post id");
  return { postId };
}
