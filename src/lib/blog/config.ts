import { Prisma, type BlogAutomationConfig, type BlogCadence, type SocialChannel } from "@prisma/client";
import { buildPalette, parseDesign, PaletteError, type BlogDesign } from "@/lib/blog/template/brand";
import prisma from "@/lib/prisma";
import { encryptKey, decryptKey } from "@/lib/agents/security/crypto";
import type { WpCreds } from "@/lib/wordpress/client";
import { sameWpSite } from "@/lib/wordpress/same-site";
import { NOT_PUBLIC_SITE, SiteAddressError, assertNotPrivateSite, normalizeWpUrl } from "@/lib/wordpress/site-guard";
import { ALL_CHANNELS } from "@/lib/blog/constants";
import { parseChannelInput } from "@/lib/youtube/channel";
import { contentFeatureBlock } from "@/lib/blog/content-feature";
import type { BlogDb } from "@/lib/blog/topic-actions";

export class BlogConfigError extends Error {}

const DAY = 86_400_000;

/**
 * Next due date after `from`. A small grace keeps a weekly cron from slipping a
 * whole period when a run lands a few minutes after the due time.
 */
export function advanceDue(from: Date, cadence: BlogCadence, opts: { graceHours?: number } = {}): Date {
  const grace = (opts.graceHours ?? 0) * 3_600_000;
  let next: Date;
  if (cadence === "WEEKLY") next = new Date(from.getTime() + 7 * DAY);
  else if (cadence === "TWICE_WEEKLY") next = new Date(from.getTime() + 3 * DAY); // Mon + Thu cron
  else if (cadence === "BIWEEKLY") next = new Date(from.getTime() + 14 * DAY);
  else {
    next = new Date(from);
    next.setUTCMonth(next.getUTCMonth() + 1);
  }
  return new Date(next.getTime() - grace);
}

export function isDue(nextDueAt: Date | null, now: Date): boolean {
  return !nextDueAt || nextDueAt.getTime() <= now.getTime();
}

/** A manual request older than this is ignored (the run that set it must have died). */
export const MANUAL_REQUEST_TTL_MS = 60 * 60 * 1000;

export function isManualRequest(requestedAt: Date | null | undefined, now: Date): boolean {
  return !!requestedAt && now.getTime() - new Date(requestedAt).getTime() < MANUAL_REQUEST_TTL_MS;
}

/** Creates the row on first use, pre-filling WordPress from Photo settings (read-only copy). */
export async function getOrCreateBlogConfig(clientAccountId: string): Promise<BlogAutomationConfig> {
  const existing = await prisma.blogAutomationConfig.findUnique({ where: { clientAccountId } });
  if (existing) return existing;
  const photo = await prisma.photoAutomationConfig.findUnique({
    where: { clientAccountId },
    select: { wpSiteUrl: true, wpUsername: true, wpAppPasswordEnc: true },
  });
  return prisma.blogAutomationConfig.create({
    data: {
      clientAccountId,
      ...(photo?.wpSiteUrl ? { wpSiteUrl: photo.wpSiteUrl } : {}),
      ...(photo?.wpUsername ? { wpUsername: photo.wpUsername } : {}),
      ...(photo?.wpAppPasswordEnc ? { wpAppPasswordEnc: photo.wpAppPasswordEnc } : {}),
    },
  });
}

export type BlogConfigInput = {
  cadence?: BlogCadence;
  autoPublish?: boolean;
  approveTopicsFirst?: boolean;
  /** Also save each post to the client's Drive (always on without WordPress). */
  deliverToDrive?: boolean;
  channels?: SocialChannel[];
  wpSiteUrl?: string | null;
  wpUsername?: string | null;
  wpAppPassword?: string | null; // undefined / blank = keep, null = clear
  wpCategoryId?: number | null;
  youtubeChannel?: string | null;
  /** wp-blog-template design; null = back to the defaults (Overview colours / navy + blue). */
  design?: BlogDesign | null;
  makeDueNow?: boolean;
  /** Neighborhoods / towns for LOCAL posts; [] = use the client's service area. */
  localAreas?: string[];
  /** DataForSEO location_name override, e.g. "Tampa,Florida,United States"; "" / null = none. */
  location?: string | null;
  /** The client's main SEO sheet id; "" / null = none. */
  seoSheetId?: string | null;
};

const MAX_LOCAL_AREAS = 40;

/** Trimmed, empties dropped, case-insensitive dedupe (first spelling kept), each ≤ 80 chars. */
function cleanLocalAreas(list: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of list) {
    const a = raw.trim().replace(/\s+/g, " ").slice(0, 80);
    if (!a || seen.has(a.toLowerCase())) continue;
    seen.add(a.toLowerCase());
    out.push(a);
  }
  if (out.length > MAX_LOCAL_AREAS) throw new BlogConfigError(`At most ${MAX_LOCAL_AREAS} local areas`);
  return out;
}

export function buildBlogConfigPatch(input: BlogConfigInput): Prisma.BlogAutomationConfigUpdateInput {
  const patch: Prisma.BlogAutomationConfigUpdateInput = {};
  if (input.cadence !== undefined) {
    if (!["WEEKLY", "TWICE_WEEKLY", "BIWEEKLY", "MONTHLY"].includes(input.cadence)) throw new BlogConfigError("Invalid cadence");
    patch.cadence = input.cadence;
  }
  if (input.autoPublish !== undefined) patch.autoPublish = input.autoPublish;
  if (input.approveTopicsFirst !== undefined) patch.approveTopicsFirst = input.approveTopicsFirst;
  if (input.deliverToDrive !== undefined) patch.deliverToDrive = input.deliverToDrive;
  if (input.channels !== undefined) {
    const bad = input.channels.filter((c) => !ALL_CHANNELS.includes(c));
    if (bad.length) throw new BlogConfigError(`Unknown channel: ${bad.join(", ")}`);
    patch.channels = [...new Set(input.channels)];
  }
  if (input.wpSiteUrl !== undefined) {
    const v = input.wpSiteUrl?.trim().replace(/\/+$/, "") || null;
    if (v && !/^https:\/\//.test(v)) throw new BlogConfigError("WordPress URL must start with https://");
    if (v && !normalizeWpUrl(v)) throw new BlogConfigError(NOT_PUBLIC_SITE);
    patch.wpSiteUrl = v;
  }
  if (input.wpUsername !== undefined) patch.wpUsername = input.wpUsername?.trim() || null;
  if (input.wpAppPassword === null) patch.wpAppPasswordEnc = null;
  else if (input.wpAppPassword?.trim()) patch.wpAppPasswordEnc = encryptKey(input.wpAppPassword.trim());
  // A blank or whitespace-only password keeps the saved one (never stores an empty secret).
  if (input.wpCategoryId !== undefined) patch.wpCategoryId = input.wpCategoryId || null;
  if (input.youtubeChannel !== undefined) {
    const v = input.youtubeChannel?.trim() || null;
    if (v && !parseChannelInput(v)) throw new BlogConfigError("YouTube channel must be a youtube.com channel link, an @handle or a UC… channel id");
    patch.youtubeChannel = v;
  }
  if (input.design !== undefined) {
    if (input.design === null) patch.design = Prisma.DbNull;
    else {
      const d = parseDesign({ ...input.design, source: input.design.source ?? "manual" });
      if (!d) throw new BlogConfigError("Brand colours must be 6-digit hex values, e.g. #231129");
      try {
        buildPalette(d);
      } catch (e) {
        throw new BlogConfigError(e instanceof PaletteError ? e.message : String(e));
      }
      if (d.quoteUrl && !/^https:\/\//.test(d.quoteUrl)) throw new BlogConfigError("The contact / estimate page must be an https:// URL");
      patch.design = d as unknown as Prisma.InputJsonValue;
    }
  }
  if (input.localAreas !== undefined) patch.localAreas = cleanLocalAreas(input.localAreas);
  if (input.location !== undefined) patch.location = input.location?.trim() || null;
  if (input.seoSheetId !== undefined) patch.seoSheetId = input.seoSheetId?.trim() || null;
  if (input.makeDueNow) patch.nextDueAt = null;
  return patch;
}

/** What an agency may change. `cadence` and `makeDueNow` are team only. */
export const BLOG_AGENCY_FIELDS: readonly (keyof BlogConfigInput)[] = [
  "autoPublish",
  "channels",
  "wpSiteUrl",
  "wpUsername",
  "wpAppPassword",
  "wpCategoryId",
  "location",
  "localAreas",
  "approveTopicsFirst",
  "deliverToDrive",
  "design",
  "seoSheetId",
  "youtubeChannel",
];

/** What the team may change: everything an agency may, plus the schedule. */
export const BLOG_TEAM_FIELDS: readonly (keyof BlogConfigInput)[] = [...BLOG_AGENCY_FIELDS, "cadence", "makeDueNow"];

/**
 * Update the allowed settings for one client through `db`, creating the row first when missing.
 * Returns only ok or an error: the stored WordPress password never leaves here.
 */
export async function updateBlogConfigWith(
  db: BlogDb,
  clientAccountId: string,
  input: BlogConfigInput,
  allowed: readonly (keyof BlogConfigInput)[],
): Promise<{ ok: true } | { ok: false; error: string }> {
  // Prove the client is visible to this db first, so another agency's client is "Not found".
  const visible = await db.clientAccount.findFirst({ where: { id: clientAccountId }, select: { id: true } });
  if (!visible) return { ok: false, error: "Not found" };
  const blocked = await contentFeatureBlock(clientAccountId);
  if (blocked) return { ok: false, error: blocked };
  try {
    const picked: BlogConfigInput = {};
    for (const k of allowed) if (input[k] !== undefined) (picked as Record<string, unknown>)[k] = input[k];
    const data = buildBlogConfigPatch(picked);
    if (typeof data.wpSiteUrl === "string") await assertNotPrivateSite(data.wpSiteUrl);
    const existing = await db.blogAutomationConfig.findFirst({
      where: { clientAccountId },
      select: { id: true, wpSiteUrl: true, wpUsername: true, wpAppPasswordEnc: true },
    });
    let siteRead: string | null = existing?.wpSiteUrl ?? null;
    if (!existing) {
      try {
        await db.blogAutomationConfig.create({ data: { clientAccountId } });
      } catch (e) {
        // Someone else created the row meanwhile: read what they stored and carry on.
        if ((e as { code?: string })?.code !== "P2002") throw e;
        const row = await db.blogAutomationConfig.findFirst({ where: { clientAccountId }, select: { wpSiteUrl: true } });
        if (!row) throw e;
        siteRead = row.wpSiteUrl ?? null;
      }
    }
    dropLoginForNewSite(data, siteRead);
    // Write only if the site is still the one read, so a login can't land on a site changed meanwhile.
    const res = await db.blogAutomationConfig.updateMany({ where: { clientAccountId, wpSiteUrl: siteRead }, data });
    if (res.count === 0) return { ok: false, error: "Already handled" };
    return { ok: true };
  } catch (e) {
    if (e instanceof BlogConfigError || e instanceof SiteAddressError) return { ok: false, error: e.message };
    throw e;
  }
}

/**
 * A saved WordPress login belongs to its site. When the patch moves to another site (or clears it)
 * without a new password, the saved password goes, and so does the username unless a new one is given;
 * else a later test or publish would send the saved password to the new host. The same site in another
 * form (host case, trailing slash) keeps both.
 */
export function dropLoginForNewSite(data: Prisma.BlogAutomationConfigUpdateInput, storedSiteUrl: string | null): void {
  if (data.wpSiteUrl === undefined) return;
  const next = data.wpSiteUrl as string | null;
  if (next && storedSiteUrl && sameWpSite(next, storedSiteUrl)) return;
  if (!next && !storedSiteUrl) return;
  if (typeof data.wpAppPasswordEnc !== "string") data.wpAppPasswordEnc = null;
  if (typeof data.wpUsername !== "string") data.wpUsername = null;
}

export function getBlogWpCreds(
  config: Pick<BlogAutomationConfig, "wpSiteUrl" | "wpUsername" | "wpAppPasswordEnc">
): WpCreds | null {
  if (!config.wpSiteUrl || !config.wpUsername || !config.wpAppPasswordEnc) return null;
  return { siteUrl: config.wpSiteUrl, username: config.wpUsername, appPassword: decryptKey(config.wpAppPasswordEnc) };
}
