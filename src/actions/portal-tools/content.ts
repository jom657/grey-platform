"use server";

// Agency portal actions for the Content tool page (/portal/tools/content).
// Reads use portalAuth() (a team MEMBER may read). Every write runs, in order:
//   1. requirePortalWrite()
//   2. ownership through tenantDb(me.agencyId), ACTIVE clients only: another agency's id, a
//      cancelled client's and a missing one are all "Not found"
//   3. the feature: tool:content; Run now and enrolment also need automation:blog-social, Run now
//      also portalMayRunNow and the 24 h agency limit, and enrolment is team ADMIN / MANAGER only
//   4. the shared Content helper (src/lib/blog/*), with the same tenant db.
// Agency users never see raw provider errors, the WordPress password or the writer's reviewer notes.
import { revalidatePath } from "next/cache";
import { z } from "zod";
import type { Prisma, SocialChannel } from "@prisma/client";
import { portalAuth, type PortalContext } from "@/lib/auth";
import { requirePortalWrite } from "@/lib/portal/write-guard";
import { tenantDb } from "@/lib/tenant/db";
import { agencyFeatures, portalMayRunNow } from "@/lib/agencies/features";
import { RUN_NOW_REFUSED, automationFeature } from "@/lib/agencies/constants";
import { ALL_CHANNELS, BLOG_AUTOMATION_KEY } from "@/lib/blog/constants";
import { BLOG_AGENCY_FIELDS, updateBlogConfigWith, type BlogConfigInput } from "@/lib/blog/config";
import { addBlogTopicWith, deleteBlogTopicWith, moveBlogTopicWith, setBlogTopicParkedWith, type BlogDb } from "@/lib/blog/topic-actions";
import { rejectBlogPostWith, updateBlogDraftWith } from "@/lib/blog/post-review";
import { rejectResearchWith } from "@/lib/blog/research/reject";
import { approveResearch } from "@/lib/blog/research/approve";
import { publishBlogTargets } from "@/lib/blog/publish";
import { blogRunRefusal, startBlogRun, writeNextRefusal, type StartRunResult } from "@/lib/blog/content-runs";
import { setEnrollment } from "@/lib/automations/enrollment";
import { chooserRows } from "@/lib/blog/content-row";
import { parseMedia, portalBlogMediaUrl, previewBlogHtml } from "@/lib/blog/media";
import { designFromBrandColors, renderDesignedPost } from "@/lib/blog/template/post";
import { DEFAULT_DESIGN, parseDesign, type BlogDesign } from "@/lib/blog/template/brand";
import { NO_WEBSITE, OTHER_SITE_NEEDS_PASSWORD, detectBrandFrom, previewPalette, testWordPressLogin, type BrandResult, type PaletteResult, type WpDraft, type WpTestResult } from "@/lib/blog/settings-tools";
import { driveDeliveryOn } from "@/lib/blog/drive-delivery";
import type { ResearchRow } from "@/lib/blog/research/score";
import { takeAgencyRunNow } from "@/lib/tool-pages/run-now";
import { loadContentPage, type ContentPageData } from "@/lib/tool-pages/content";
import { portalErrorText, type ToolTab } from "@/lib/tool-pages/types";
import { NOT_PUBLIC_SITE, SITE_NOT_FOUND, SITE_REDIRECTS } from "@/lib/wordpress/site-guard";
import type { BlogPostView, ChooserView, KeywordRunView, PortalBlogSettings } from "@/components/tools/content/content-actions";

type Result = { ok: true } | { ok: false; error: string };
type WriteCheck = Awaited<ReturnType<typeof requirePortalWrite>>;
type Writer = Extract<WriteCheck, { ok: true }>["me"];
type Db = ReturnType<typeof tenantDb>;

const PATH = "/portal/tools/content";
const NOT_FOUND = "Not found";
const ALREADY = "Already handled";
const FEATURE_OFF = "Content isn't turned on for your agency.";
const AUTOMATION_OFF = "Automatic runs are off for your plan.";
const ASK_TO_ADD = "Ask your account manager to add clients.";
/** Helper texts an agency user may see as they are. Anything else is a provider or internal error. */
const PLAIN = new Set<string>([
  NOT_FOUND,
  ALREADY,
  "Choose at least one place to publish",
  "This post can't be edited right now",
  "The blog is already on WordPress, edit it there",
  "Only posts that haven't been published anywhere can be rejected",
  "This topic is already being written, so it can't be removed",
  "This topic is already being written, so it can't be moved",
  "Enter a topic",
  NOT_PUBLIC_SITE,
  SITE_NOT_FOUND,
  SITE_REDIRECTS,
]);
/** Helper texts that mean someone else got there first. */
const LOST_CLAIM = new Set([
  "This keyword list was already approved or rejected",
  "Post is already being published or was rejected",
]);
const TABS: readonly ToolTab[] = ["review", "clients", "history"];
/** What an agency user sees instead of a post's raw publish / design warnings (they can name accounts). */
const WARNING_PLAIN = "Some images or extras didn't go through. Ask your account manager.";
const DESIGN_WARNING_PLAIN = "Some parts of the design couldn't be shown. Ask your account manager.";

async function featuresOf(agencyId: string): Promise<{ tool: boolean; automation: boolean }> {
  const f = await agencyFeatures(agencyId);
  return { tool: f.includes("tool:content"), automation: f.includes(automationFeature(BLOG_AUTOMATION_KEY)) };
}

/**
 * What the viewer is shown for a helper's error: the team gets it raw, agency users a plain text.
 * Validation texts the helpers build from limits (title / meta / channel lengths) are plain too.
 */
function shown(me: PortalContext, error: string, kind: "publish" | "other"): string {
  if (LOST_CLAIM.has(error)) return ALREADY;
  if (me.viewer === "team" || PLAIN.has(error)) return error;
  if (/ must be | can't be empty$| is already posted$/.test(error)) return error;
  return portalErrorText(kind);
}

function revalidate() {
  try {
    revalidatePath(PATH);
  } catch {
    // Outside a request scope.
  }
}

/**
 * Steps 2–3 of the guard order for a record found by `find` through the agency's tenant db. `w` is the
 * result of requirePortalWrite() (step 1), called first in every exported write.
 */
async function gate(
  w: WriteCheck,
  find: (db: Db) => Promise<unknown>,
): Promise<{ ok: true; me: Writer; db: Db; automation: boolean } | { ok: false; error: string }> {
  if (!w.ok) return w;
  const db = tenantDb(w.me.agencyId);
  if (!(await find(db))) return { ok: false, error: NOT_FOUND };
  const f = await featuresOf(w.me.agencyId);
  if (!f.tool) return { ok: false, error: FEATURE_OFF };
  return { ok: true, me: w.me, db, automation: f.automation };
}

const idString = z.string().min(1).max(200);
const ACTIVE = { clientAccount: { status: "ACTIVE" } } as const;
const ownedPost = (postId: string) => (db: Db) =>
  idString.safeParse(postId).success ? db.blogPost.findFirst({ where: { id: postId, ...ACTIVE }, select: { id: true } }) : Promise.resolve(null);
const ownedResearch = (researchId: string) => (db: Db) =>
  idString.safeParse(researchId).success
    ? db.blogKeywordResearch.findFirst({ where: { id: researchId, ...ACTIVE }, select: { id: true } })
    : Promise.resolve(null);
const ownedTopic = (topicId: string) => (db: Db) =>
  idString.safeParse(topicId).success ? db.blogTopic.findFirst({ where: { id: topicId, ...ACTIVE }, select: { id: true } }) : Promise.resolve(null);
/** Only the agency's ACTIVE clients are on tool pages; a cancelled one is "Not found" like another agency's. */
const ownedClient = (clientAccountId: string) => (db: Db) =>
  idString.safeParse(clientAccountId).success
    ? db.clientAccount.findFirst({ where: { id: clientAccountId, status: "ACTIVE" }, select: { id: true } })
    : Promise.resolve(null);

/** The tenant db typed for the shared Content helpers. */
const blogDb = (db: Db) => db as unknown as BlogDb;

/* ---------------------------------------------------------------- reads */

export type PortalContentPage =
  | { featureOn: false }
  | {
      featureOn: true;
      tab: ToolTab;
      /** tool:content on, automation:blog-social off: review and history still work, nothing runs. */
      automationOff: boolean;
      canRunNow: boolean;
      canWrite: boolean;
      /** Add / remove clients on Blog & Social: team ADMIN / MANAGER only. */
      canEnrol: boolean;
      /** "team" for a team ADMIN / MANAGER (team settings sheet), else "portal". */
      host: "team" | "portal";
      data: ContentPageData;
    };

/** The page's data for the session's agency. With no `?tab=`, To review when it has items, else Clients. */
export async function getPortalContentPage(rawTab?: string, rawPage?: string): Promise<PortalContentPage> {
  const me = await portalAuth();
  if (!me) throw new Error("Please sign in again.");
  const f = await featuresOf(me.agencyId);
  if (!f.tool) return { featureOn: false };
  const page = Number.parseInt(rawPage ?? "", 10) || 1;
  const opts = { rawErrors: me.viewer === "team" };
  const asked = TABS.find((t) => t === rawTab);
  let tab: ToolTab = asked ?? "review";
  let data = await loadContentPage(me.agencyId, tab, page, opts);
  if (!asked && data.counts.review === 0) {
    tab = "clients";
    data = await loadContentPage(me.agencyId, tab, page, opts);
  }
  const teamWriter = me.viewer === "team" && me.canWrite;
  return {
    featureOn: true,
    tab,
    automationOff: !f.automation,
    canRunNow: f.automation && me.canWrite && (await portalMayRunNow(me, "content")),
    canWrite: me.canWrite,
    canEnrol: teamWriter && f.automation,
    host: teamWriter ? "team" : "portal",
    data,
  };
}

/** The session and the tenant db when Content is on for its agency. `me` is the read's own portalAuth(). */
async function reader(me: PortalContext | null): Promise<{ me: PortalContext; db: Db } | null> {
  if (!me) throw new Error("Please sign in again.");
  if (!(await featuresOf(me.agencyId)).tool) return null;
  return { me, db: tenantDb(me.agencyId) };
}

/**
 * One post for the review panel, null when it isn't the agency's. Never the WordPress password; the
 * writer's reviewer notes and raw publish errors only for the team.
 */
export async function getPortalBlogPost(postId: string): Promise<BlogPostView | null> {
  const r = await reader(await portalAuth());
  if (!r || !idString.safeParse(postId).success) return null;
  const post = await r.db.blogPost.findFirst({
    where: { id: postId, ...ACTIVE },
    include: { socialPosts: { orderBy: { channel: "asc" } }, clientAccount: { select: { businessName: true } } },
  });
  if (!post) return null;
  const config = await r.db.blogAutomationConfig.findFirst({
    where: { clientAccountId: post.clientAccountId },
    select: { wpSiteUrl: true, wpUsername: true, wpAppPasswordEnc: true, deliverToDrive: true },
  });
  const wordpressConfigured = !!(config?.wpSiteUrl && config.wpUsername && config.wpAppPasswordEnc);
  const imageUrl = portalBlogMediaUrl(post.id);
  const designed = await renderDesignedPost(post, "preview", { imageUrl }).catch(() => null);
  const team = r.me.viewer === "team";
  const plain = (e: string | null) => (e && !team ? portalErrorText("publish") : e);
  const designWarning = designed?.warning ?? null;
  return {
    ...post,
    socialPosts: post.socialPosts.map((s) => ({ ...s, error: plain(s.error) })),
    clientAccount: { businessName: post.clientAccount.businessName },
    reviewNotes: team ? post.reviewNotes : null,
    error: plain(post.error),
    driveError: plain(post.driveError),
    warning: post.warning && !team ? WARNING_PLAIN : post.warning,
    previewHtml: designed?.html ?? previewBlogHtml(post, imageUrl),
    featuredSrc: post.imageDriveFileId ? imageUrl("featured") : undefined,
    designed: !!designed,
    designWarning: designWarning && !team ? DESIGN_WARNING_PLAIN : designWarning,
    mediaCount: parseMedia(post.media).length,
    wordpressConfigured,
    driveDelivery: driveDeliveryOn({ deliverToDrive: config?.deliverToDrive ?? false }, wordpressConfigured),
  };
}

/** A keyword list waiting to be chosen from, null when it isn't the agency's or was already decided. */
export async function getPortalChooser(researchId: string): Promise<ChooserView | null> {
  const r = await reader(await portalAuth());
  if (!r || !idString.safeParse(researchId).success) return null;
  const list = await r.db.blogKeywordResearch.findFirst({
    where: { id: researchId, ...ACTIVE },
    select: { id: true, status: true, rows: true, clientAccount: { select: { businessName: true } } },
  });
  if (!list || list.status !== "PENDING_APPROVAL") return null;
  const research = list.rows as unknown as ResearchRow[];
  return { id: list.id, clientName: list.clientAccount.businessName, rows: chooserRows(research), research };
}

/** One client's earlier keyword lists (decided ones), newest first. Empty when it isn't the agency's. */
/**
 * What an agency user may see of a list's steps: `auto` and `picked`. `task` is the team board's
 * outcome ("Task created", "Failed: <raw error>"), so it stays with the team.
 */
function agencySteps(steps: Prisma.JsonValue): Prisma.JsonValue {
  if (!steps || typeof steps !== "object" || Array.isArray(steps)) return steps;
  const { task: _task, ...rest } = steps;
  void _task;
  return rest;
}

export async function listPortalKeywordResearch(clientAccountId: string): Promise<KeywordRunView[]> {
  const r = await reader(await portalAuth());
  if (!r || !(await ownedClient(clientAccountId)(r.db))) return [];
  const runs = await r.db.blogKeywordResearch.findMany({
    where: { clientAccountId, status: { not: "PENDING_APPROVAL" } },
    orderBy: { createdAt: "desc" },
    take: 50,
    select: {
      id: true,
      clientAccountId: true,
      status: true,
      seedTopic: true,
      location: true,
      rows: true,
      summary: true,
      notes: true,
      rejectNote: true,
      steps: true,
      decidedAt: true,
      createdAt: true,
      clientAccount: { select: { businessName: true } },
    },
  });
  const team = r.me.viewer === "team";
  return runs.map((run) => ({
    id: run.id,
    clientAccountId: run.clientAccountId,
    status: run.status,
    seedTopic: run.seedTopic,
    location: run.location,
    rows: run.rows,
    summary: run.summary,
    notes: run.notes,
    rejectNote: run.rejectNote,
    steps: team ? run.steps : agencySteps(run.steps),
    decidedAt: run.decidedAt,
    createdAt: run.createdAt,
    clientAccount: { businessName: run.clientAccount.businessName },
  }));
}

/** One client's settings for the portal sheet, null when it isn't the agency's. The password is a boolean only. */
export async function getPortalBlogSettings(clientAccountId: string): Promise<PortalBlogSettings | null> {
  const r = await reader(await portalAuth());
  if (!r || !(await ownedClient(clientAccountId)(r.db))) return null;
  const topicSelect = { id: true, topic: true, keyword: true, notes: true, position: true };
  const [c, topics, parked, enrolment, client] = await Promise.all([
    r.db.blogAutomationConfig.findFirst({
      where: { clientAccountId },
      select: {
        cadence: true,
        nextDueAt: true,
        autoPublish: true,
        approveTopicsFirst: true,
        deliverToDrive: true,
        wpSiteUrl: true,
        wpUsername: true,
        wpAppPasswordEnc: true,
        wpCategoryId: true,
        youtubeChannel: true,
        location: true,
        localAreas: true,
        channels: true,
        design: true,
      },
    }),
    r.db.blogTopic.findMany({ where: { clientAccountId, status: "QUEUED" }, orderBy: [{ position: "asc" }, { createdAt: "asc" }], select: topicSelect }),
    r.db.blogTopic.findMany({ where: { clientAccountId, status: "PARKED" }, orderBy: [{ position: "asc" }, { createdAt: "asc" }], select: topicSelect }),
    r.db.automationClient.findFirst({
      where: { clientAccountId, enabled: true, automation: { key: BLOG_AUTOMATION_KEY } },
      select: { id: true },
    }),
    r.db.clientAccount.findFirst({
      where: { id: clientAccountId },
      select: { project: { select: { overview: { select: { brandColors: true } } } } },
    }),
  ]);
  const pick = (t: { id: string; topic: string; keyword: string | null; notes: string | null; position: number }) => ({
    id: t.id,
    topic: t.topic,
    keyword: t.keyword,
    notes: t.notes,
    position: t.position,
  });
  return {
    cadence: c?.cadence ?? "MONTHLY",
    nextDueAt: c?.nextDueAt ? new Date(c.nextDueAt).toISOString() : null,
    autoPublish: c?.autoPublish ?? false,
    approveTopicsFirst: c?.approveTopicsFirst ?? false,
    deliverToDrive: c?.deliverToDrive ?? false,
    wpSiteUrl: c?.wpSiteUrl ?? null,
    wpUsername: c?.wpUsername ?? null,
    hasWpPassword: !!c?.wpAppPasswordEnc,
    wpCategoryId: c?.wpCategoryId ?? null,
    youtubeChannel: c?.youtubeChannel ?? null,
    location: c?.location ?? null,
    localAreas: c?.localAreas ?? [],
    channels: c?.channels ?? [],
    design: parseDesign(c?.design),
    designFallback: designFromBrandColors(client?.project?.overview?.brandColors) ?? DEFAULT_DESIGN,
    scheduled: !!enrolment,
    topics: topics.map(pick),
    parked: parked.map(pick),
  };
}

/* ---------------------------------------------------------------- posts */

const socialSchema = z.record(z.enum(ALL_CHANNELS as [SocialChannel, ...SocialChannel[]]), z.string().max(5000));
const draftSchema = z
  .object({ title: z.string().max(500).optional(), metaDescription: z.string().max(1000).optional(), social: socialSchema.optional() })
  .strip();

export async function updatePortalBlogDraft(
  postId: string,
  patch: { title?: string; metaDescription?: string; social?: Partial<Record<SocialChannel, string>> },
): Promise<Result> {
  const g = await gate(await requirePortalWrite(), ownedPost(postId));
  if (!g.ok) return g;
  const parsed = draftSchema.safeParse(patch ?? {});
  if (!parsed.success) return { ok: false, error: "Check the draft and try again." };
  const res = await updateBlogDraftWith(blogDb(g.db), postId, parsed.data as Parameters<typeof updateBlogDraftWith>[2]);
  if (res.ok) revalidate();
  return res.ok ? res : { ok: false, error: shown(g.me, res.error, "other") };
}

const targetsSchema = z
  .object({
    wordpress: z.boolean(),
    channels: z.array(z.enum(ALL_CHANNELS as [SocialChannel, ...SocialChannel[]])).max(20),
    drive: z.boolean().optional(),
  })
  .strip();

/** Approve & publish: publish to exactly the chosen places. */
export async function publishPortalBlogPost(
  postId: string,
  targets: { wordpress: boolean; channels: SocialChannel[]; drive?: boolean },
): Promise<{ ok: true; status: string } | { ok: false; error: string }> {
  const g = await gate(await requirePortalWrite(), ownedPost(postId));
  if (!g.ok) return g;
  const parsed = targetsSchema.safeParse(targets);
  if (!parsed.success) return { ok: false, error: "Choose at least one place to publish" };
  const t = parsed.data;
  if (!t.wordpress && !t.drive && t.channels.length === 0) return { ok: false, error: "Choose at least one place to publish" };
  const res = await publishBlogTargets(postId, t, { userId: g.me.userId });
  revalidate();
  return res.ok ? res : { ok: false, error: shown(g.me, res.error, "publish") };
}

export async function rejectPortalBlogPost(postId: string, note: string): Promise<Result> {
  const g = await gate(await requirePortalWrite(), ownedPost(postId));
  if (!g.ok) return g;
  const res = await rejectBlogPostWith(blogDb(g.db), postId, typeof note === "string" ? note.slice(0, 2000) : "", g.me.userId);
  if (res.ok) revalidate();
  return res.ok ? res : { ok: false, error: shown(g.me, res.error, "other") };
}

/* ---------------------------------------------------------------- keyword lists */

export async function approvePortalResearch(
  researchId: string,
  keywords: string[],
): Promise<{ ok: true; message: string } | { ok: false; error: string }> {
  const g = await gate(await requirePortalWrite(), ownedResearch(researchId));
  if (!g.ok) return g;
  const parsed = z.array(z.string().max(300)).max(500).safeParse(keywords);
  if (!parsed.success) return { ok: false, error: "Pick the ideas to keep." };
  try {
    const r = await approveResearch(researchId, parsed.data, g.me.userId);
    revalidate();
    const n = r.queued + r.parked;
    return { ok: true, message: `${n} ${n === 1 ? "idea" : "ideas"} saved` };
  } catch (e) {
    return { ok: false, error: shown(g.me, e instanceof Error ? e.message : String(e), "other") };
  }
}

export async function rejectPortalResearch(researchId: string, note: string): Promise<Result> {
  const g = await gate(await requirePortalWrite(), ownedResearch(researchId));
  if (!g.ok) return g;
  const res = await rejectResearchWith(blogDb(g.db), researchId, typeof note === "string" ? note.slice(0, 2000) : "", g.me.userId);
  if (res.ok) revalidate();
  return res.ok ? res : { ok: false, error: shown(g.me, res.error, "other") };
}

/* ---------------------------------------------------------------- topics */

const topicSchema = z
  .object({ topic: z.string().max(300), keyword: z.string().max(300).optional(), notes: z.string().max(2000).optional() })
  .strip();

export async function addPortalBlogTopic(clientAccountId: string, input: { topic: string; keyword?: string; notes?: string }): Promise<Result> {
  const g = await gate(await requirePortalWrite(), ownedClient(clientAccountId));
  if (!g.ok) return g;
  const parsed = topicSchema.safeParse(input ?? {});
  if (!parsed.success) return { ok: false, error: "Check the topic and try again." };
  const res = await addBlogTopicWith(blogDb(g.db), clientAccountId, parsed.data, g.me.userId);
  if (res.ok) revalidate();
  return res.ok ? res : { ok: false, error: shown(g.me, res.error, "other") };
}

export async function movePortalBlogTopic(topicId: string, direction: "up" | "down"): Promise<Result> {
  const g = await gate(await requirePortalWrite(), ownedTopic(topicId));
  if (!g.ok) return g;
  if (direction !== "up" && direction !== "down") return { ok: false, error: "Move it up or down." };
  const res = await moveBlogTopicWith(blogDb(g.db), topicId, direction);
  if (res.ok) revalidate();
  return res.ok ? res : { ok: false, error: shown(g.me, res.error, "other") };
}

export async function deletePortalBlogTopic(topicId: string): Promise<Result> {
  const g = await gate(await requirePortalWrite(), ownedTopic(topicId));
  if (!g.ok) return g;
  const res = await deleteBlogTopicWith(blogDb(g.db), topicId);
  if (res.ok) revalidate();
  return res.ok ? res : { ok: false, error: shown(g.me, res.error, "other") };
}

/** Park a queued topic (kept for later), or put a parked one back in the queue. */
export async function setPortalBlogTopicParked(topicId: string, parked: boolean): Promise<Result> {
  const g = await gate(await requirePortalWrite(), ownedTopic(topicId));
  if (!g.ok) return g;
  const res = await setBlogTopicParkedWith(blogDb(g.db), topicId, parked === true);
  if (res.ok) revalidate();
  return res.ok ? res : { ok: false, error: shown(g.me, res.error, "other") };
}

/* ---------------------------------------------------------------- settings */

const text = (max: number) => z.string().max(max).nullable();
/** Every agency field's check (BLOG_AGENCY_FIELDS). Cadence and makeDueNow are team only, so they are stripped. */
const FIELD_SCHEMAS: Partial<Record<keyof BlogConfigInput, z.ZodType>> = {
  autoPublish: z.boolean(),
  channels: z.array(z.enum(ALL_CHANNELS as [SocialChannel, ...SocialChannel[]])).max(20),
  wpSiteUrl: text(500),
  wpUsername: text(200),
  wpAppPassword: text(500),
  wpCategoryId: z.number().int().min(0).nullable(),
  location: text(200),
  localAreas: z.array(z.string().max(200)).max(100),
  approveTopicsFirst: z.boolean(),
  deliverToDrive: z.boolean(),
  // Checked in full by buildBlogConfigPatch (parseDesign + contrast).
  design: z.record(z.string(), z.unknown()).nullable(),
  seoSheetId: text(200),
  youtubeChannel: text(300),
};
const settingsSchema = z
  .object(Object.fromEntries(BLOG_AGENCY_FIELDS.map((k) => [k, FIELD_SCHEMAS[k]!.optional()])) as Record<string, z.ZodType>)
  .strip();

/** Save the agency fields of one client's settings. Returns whether a WordPress password is saved, never the password. */
export async function savePortalBlogSettings(
  clientAccountId: string,
  input: BlogConfigInput,
): Promise<{ ok: true; hasWpPassword: boolean } | { ok: false; error: string }> {
  const g = await gate(await requirePortalWrite(), ownedClient(clientAccountId));
  if (!g.ok) return g;
  const parsed = settingsSchema.safeParse(input ?? {});
  if (!parsed.success) return { ok: false, error: "Some settings aren't valid. Check them and try again." };
  const res = await updateBlogConfigWith(blogDb(g.db), clientAccountId, parsed.data as BlogConfigInput, BLOG_AGENCY_FIELDS);
  if (!res.ok) return { ok: false, error: shown(g.me, res.error, "other") };
  const saved = await g.db.blogAutomationConfig.findFirst({ where: { clientAccountId }, select: { wpAppPasswordEnc: true } });
  revalidate();
  return { ok: true, hasWpPassword: !!saved?.wpAppPasswordEnc };
}

/* ---------------------------------------------------------------- clients and runs */

/** Put clients on Blog & Social, or take them off. Team ADMIN / MANAGER only; agency users ask their account manager. */
export async function enrolPortalContentClients(clientIds: string[], enabled: boolean): Promise<Result> {
  const w = await requirePortalWrite();
  if (!w.ok) return w;
  if (w.me.viewer !== "team") return { ok: false, error: ASK_TO_ADD };
  const parsed = z.array(idString).max(500).safeParse(clientIds);
  if (!parsed.success) return { ok: false, error: NOT_FOUND };
  const ids = [...new Set(parsed.data)];
  if (ids.length === 0) return { ok: false, error: "Pick at least one client." };
  const db = tenantDb(w.me.agencyId);
  const owned = await db.clientAccount.findMany({ where: { id: { in: ids }, status: "ACTIVE" }, select: { id: true } });
  if (owned.length !== ids.length) return { ok: false, error: NOT_FOUND };
  const f = await featuresOf(w.me.agencyId);
  if (!f.tool) return { ok: false, error: FEATURE_OFF };
  if (!f.automation) return { ok: false, error: AUTOMATION_OFF };
  for (const id of ids) {
    const res = await setEnrollment(BLOG_AUTOMATION_KEY, id, enabled === true);
    if (!res.ok) return res;
  }
  revalidate();
  return { ok: true };
}

/** What a refused run says: its own text when written for people, else the plain text for agency users. */
/** Agency users can't find ideas from the portal; they can add a topic idea on the client's sheet. */
const NEEDS_IDEAS_PORTAL = "This client chooses ideas before writing. Add a topic idea first.";

function runRefusal(me: PortalContext, res: Extract<StartRunResult, { ok: false }>): string {
  if (res.code === "NEEDS_IDEAS" && me.viewer !== "team") return NEEDS_IDEAS_PORTAL;
  return res.code === "FAILED" ? shown(me, res.message, "other") : res.message;
}

/** Run now: write the client's next post (a draft for review). */
export async function runPortalContentNow(clientAccountId: string): Promise<Result> {
  const g = await gate(await requirePortalWrite(), ownedClient(clientAccountId));
  if (!g.ok) return g;
  // Only clients the team put on Blog & Social: an ACTIVE but unenrolled client is "Not found" here.
  const enrolled = await g.db.automationClient.findFirst({
    where: { clientAccountId, enabled: true, automation: { key: BLOG_AUTOMATION_KEY } },
    select: { id: true },
  });
  if (!enrolled) return { ok: false, error: NOT_FOUND };
  if (!g.automation) return { ok: false, error: AUTOMATION_OFF };
  if (!(await portalMayRunNow(g.me, "content"))) return { ok: false, error: RUN_NOW_REFUSED };
  // A client that can't run yet says why without using the agency's run for the day.
  const refusal = (await blogRunRefusal(clientAccountId)) ?? (await writeNextRefusal(clientAccountId));
  if (refusal) return { ok: false, error: runRefusal(g.me, refusal) };
  const limited = await takeAgencyRunNow(g.me, g.db, clientAccountId, "content");
  if (limited) return { ok: false, error: limited };
  const res = await startBlogRun(clientAccountId, { kind: "WRITE_NEXT" }, g.me.userId);
  if (!res.ok) return { ok: false, error: runRefusal(g.me, res) };
  revalidate();
  return { ok: true };
}

/* ---------------------------------------------------------------- settings tools */

const wpDraftSchema = z.object({ url: z.string().max(500), user: z.string().max(200), password: z.string().max(500) }).partial().strip();

/**
 * Settings → WordPress → Test connection, then the category list. Uses the saved login for any field left
 * empty (the password is never sent back). Agency users get a plain error.
 */
export async function testPortalBlogWordPress(clientAccountId: string, draft: WpDraft = {}): Promise<WpTestResult> {
  const g = await gate(await requirePortalWrite(), ownedClient(clientAccountId));
  if (!g.ok) return g;
  const d = wpDraftSchema.safeParse(draft ?? {});
  if (!d.success) return { ok: false, error: "Enter the site URL, username and app password" };
  const saved = await g.db.blogAutomationConfig.findFirst({
    where: { clientAccountId },
    select: { wpSiteUrl: true, wpUsername: true, wpAppPasswordEnc: true },
  });
  const r = await testWordPressLogin(saved, d.data);
  if (r.ok) return r;
  const plainTexts = ["Enter the site URL, username and app password", "WordPress URL must start with https://", OTHER_SITE_NEEDS_PASSWORD];
  return { ok: false, error: plainTexts.includes(r.error) ? r.error : shown(g.me, r.error, "other") };
}

/** Settings → Design → Detect from site: brand colours from the client's own website (a fetch, so a write). */
export async function detectPortalBlogBrand(clientAccountId: string): Promise<BrandResult> {
  const g = await gate(await requirePortalWrite(), ownedClient(clientAccountId));
  if (!g.ok) return g;
  const c = await g.db.clientAccount.findFirst({ where: { id: clientAccountId }, select: { website: true } });
  const r = await detectBrandFrom(c?.website);
  // The team's text points at its Clients page; agency users add the website on the client's Setup tab.
  if (!r.ok && r.error === NO_WEBSITE && g.me.viewer !== "team") return { ok: false, error: "No website on this client yet. Add it on the client's Setup tab." };
  if (r.ok || r.error.startsWith("No ")) return r;
  return { ok: false, error: shown(g.me, r.error, "other") };
}

const designSchema = z.object({ accent: z.string().max(20), dark: z.string().max(20) }).passthrough();

/** Settings → Design: the palette preview for one of the agency's clients. */
export async function previewPortalBlogPalette(clientAccountId: string, design: BlogDesign): Promise<PaletteResult> {
  const g = await gate(await requirePortalWrite(), ownedClient(clientAccountId));
  if (!g.ok) return g;
  if (!designSchema.safeParse(design).success) return { ok: false, error: "Colours must be 6-digit hex values, e.g. #231129" };
  return previewPalette(design);
}
