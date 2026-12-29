"use server";

// Agency portal actions for the Business Profile tool page (/portal/tools/gbp).
// Reads use portalAuth() (a team MEMBER may read). Every write runs, in order:
//   1. requirePortalWrite()
//   2. ownership through tenantDb(me.agencyId): another agency's id and a missing id are both "Not found"
//   3. the feature (tool:gbp; Run now also needs portalMayRunNow and the 24 h agency limit)
//   4. the shared GBP helper (src/lib/gbp/*), with the same tenant db.
// Agency users never see raw provider errors; team viewers do.
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { portalAuth, type PortalContext } from "@/lib/auth";
import { requirePortalWrite } from "@/lib/portal/write-guard";
import { tenantDb } from "@/lib/tenant/db";
import { agencyFeatures, portalMayRunNow } from "@/lib/agencies/features";
import { RUN_NOW_REFUSED } from "@/lib/agencies/constants";
import { isGbpConfigured } from "@/lib/gbp/oauth";
import { GBP_AGENCY_FIELDS, unsavedGbpConfig, updateGbpConfigWith, type GbpConfigInput } from "@/lib/gbp/config";
import { approveGbpPostWith, discardGbpPostWith, editGbpPostWith, regenerateGbpPostWith } from "@/lib/gbp/post-actions";
import { discardGbpReplyDraftWith, postGbpReplyWith } from "@/lib/gbp/reply-actions";
import { collectLearnExamples, LEARN_MIN } from "@/lib/gbp/voice-examples";
import { learnVoice } from "@/lib/gbp/voice-learner";
import { syncGbpReviewsForClient } from "@/lib/gbp/sync";
import { takeAgencyRunNow } from "@/lib/tool-pages/run-now";
import { loadGbpPage, type GbpPageData } from "@/lib/tool-pages/gbp";
import { portalErrorText, type ToolTab } from "@/lib/tool-pages/types";
import type { GbpAutomationConfig } from "@prisma/client";

type Result = { ok: true } | { ok: false; error: string };
type Writer = Extract<Awaited<ReturnType<typeof requirePortalWrite>>, { ok: true }>["me"];

const PATH = "/portal/tools/gbp";
const NOT_FOUND = "Not found";
const FEATURE_OFF = "Business Profile isn't turned on for your agency.";
const NOT_SET_UP = "Business Profile isn't set up for this client yet.";
/** Helper texts an agency user may see as they are. Anything else is a provider or internal error. */
const PLAIN = new Set([
  NOT_FOUND,
  "Already handled",
  "Reply text is required",
  "This location isn't linked to the client's agency any more",
]);
const TABS: readonly ToolTab[] = ["review", "clients", "history"];

async function hasGbp(agencyId: string): Promise<boolean> {
  return (await agencyFeatures(agencyId)).includes("tool:gbp");
}

/** What the viewer is shown for a helper's error: the team gets it raw, agency users a plain text. */
function shown(me: PortalContext, error: string, kind: "publish" | "other"): string {
  if (error === "GBP is not configured") return NOT_SET_UP;
  if (me.viewer === "team" || PLAIN.has(error)) return error;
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
  w: Awaited<ReturnType<typeof requirePortalWrite>>,
  find: (db: ReturnType<typeof tenantDb>) => Promise<unknown>,
): Promise<{ ok: true; me: Writer; db: ReturnType<typeof tenantDb> } | { ok: false; error: string }> {
  if (!w.ok) return w;
  const db = tenantDb(w.me.agencyId);
  if (!(await find(db))) return { ok: false, error: NOT_FOUND };
  if (!(await hasGbp(w.me.agencyId))) return { ok: false, error: FEATURE_OFF };
  return { ok: true, me: w.me, db };
}

const idString = z.string().min(1).max(200);
const ownedPost = (postId: string) => (db: ReturnType<typeof tenantDb>) =>
  idString.safeParse(postId).success ? db.gbpPost.findFirst({ where: { id: postId }, select: { id: true } }) : Promise.resolve(null);
const ownedReview = (reviewId: string) => (db: ReturnType<typeof tenantDb>) =>
  idString.safeParse(reviewId).success
    ? db.gbpReviewRecord.findFirst({ where: { reviewId }, select: { id: true } })
    : Promise.resolve(null);
/** Only the agency's ACTIVE clients are on tool pages; a cancelled one is "Not found" like another agency's. */
const ownedClient = (clientAccountId: string) => (db: ReturnType<typeof tenantDb>) =>
  idString.safeParse(clientAccountId).success
    ? db.clientAccount.findFirst({ where: { id: clientAccountId, status: "ACTIVE" }, select: { id: true } })
    : Promise.resolve(null);

/* ---------------------------------------------------------------- reads */

export type PortalGbpPage =
  | { featureOn: false }
  | {
      featureOn: true;
      tab: ToolTab;
      canRunNow: boolean;
      canWrite: boolean;
      /** "team" for a team ADMIN / MANAGER (team-only settings fields show), else "portal". */
      host: "team" | "portal";
      data: GbpPageData;
    };

/** The page's data for the session's agency. With no `?tab=`, To review when it has items, else Clients. */
export async function getPortalGbpPage(rawTab?: string, rawPage?: string): Promise<PortalGbpPage> {
  const me = await portalAuth();
  if (!me) throw new Error("Please sign in again.");
  if (!(await hasGbp(me.agencyId))) return { featureOn: false };
  const page = Number.parseInt(rawPage ?? "", 10) || 1;
  const opts = { rawErrors: me.viewer === "team" };
  const asked = TABS.find((t) => t === rawTab);
  let tab: ToolTab = asked ?? "review";
  let data = await loadGbpPage(me.agencyId, tab, page, opts);
  if (!asked && data.counts.review === 0) {
    tab = "clients";
    data = await loadGbpPage(me.agencyId, tab, page, opts);
  }
  return {
    featureOn: true,
    tab,
    canRunNow: me.canWrite && (await portalMayRunNow(me, "gbp")),
    canWrite: me.canWrite,
    host: me.viewer === "team" && me.canWrite ? "team" : "portal",
    data,
  };
}

/** One client's settings, null when it isn't the agency's (or the tool is off). The Drive folder is team-only. */
export async function getPortalGbpSettings(clientAccountId: string): Promise<GbpAutomationConfig | null> {
  const me = await portalAuth();
  if (!me) throw new Error("Please sign in again.");
  const db = tenantDb(me.agencyId);
  if (!(await ownedClient(clientAccountId)(db))) return null;
  if (!(await hasGbp(me.agencyId))) return null;
  const config: GbpAutomationConfig | null = await db.gbpAutomationConfig.findFirst({ where: { clientAccountId } });
  // Not saved yet: the same settings with everything off, so any client opens straight to its settings.
  if (!config) return unsavedGbpConfig(clientAccountId);
  // Agency users get the team-only fields blanked: the Drive folder, the Drive ids of used images and
  // the platform's Discord switch (R8). The saves strip them anyway.
  return me.viewer === "team" ? config : { ...config, postDriveFolderId: null, postUsedImageFileIds: null, notifyDiscord: false };
}

/* ---------------------------------------------------------------- posts */

export async function approvePortalGbpPost(postId: string): Promise<Result> {
  const g = await gate(await requirePortalWrite(), ownedPost(postId));
  if (!g.ok) return g;
  const res = await approveGbpPostWith(g.db, postId, g.me.userId);
  if (res.ok) revalidate();
  return res.ok ? res : { ok: false, error: shown(g.me, res.error, "publish") };
}

const editSchema = z
  .object({
    body: z.string().trim().min(1, "Write the post first.").max(1500, "Posts can be up to 1,500 characters.").optional(),
    ctaType: z.enum(["LEARN_MORE", "CALL", "BOOK", "ORDER", "SIGN_UP", "SHOP"]).nullable().optional(),
    ctaUrl: z.string().url("Enter a full link, starting with https://").max(2000).regex(/^https?:\/\//, "Enter a full link, starting with https://").nullable().optional(),
  })
  .strip();

export async function editPortalGbpPost(
  postId: string,
  patch: { body?: string; ctaType?: string | null; ctaUrl?: string | null },
): Promise<Result> {
  const g = await gate(await requirePortalWrite(), ownedPost(postId));
  if (!g.ok) return g;
  const parsed = editSchema.safeParse(patch);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Check the post and try again." };
  const res = await editGbpPostWith(g.db, postId, parsed.data);
  if (res.ok) revalidate();
  return res.ok ? res : { ok: false, error: shown(g.me, res.error, "other") };
}

export async function discardPortalGbpPost(postId: string): Promise<Result> {
  const g = await gate(await requirePortalWrite(), ownedPost(postId));
  if (!g.ok) return g;
  const res = await discardGbpPostWith(g.db, postId);
  if (res.ok) revalidate();
  return res.ok ? res : { ok: false, error: shown(g.me, res.error, "other") };
}

export async function regeneratePortalGbpPost(postId: string): Promise<Result> {
  const g = await gate(await requirePortalWrite(), ownedPost(postId));
  if (!g.ok) return g;
  const res = await regenerateGbpPostWith(g.db, postId);
  if (res.ok) revalidate();
  return res.ok ? res : { ok: false, error: shown(g.me, res.error, "other") };
}

/* ---------------------------------------------------------------- replies */

export async function postPortalGbpReply(reviewId: string, text: string): Promise<Result> {
  const g = await gate(await requirePortalWrite(), ownedReview(reviewId));
  if (!g.ok) return g;
  const body = typeof text === "string" ? text.trim() : "";
  if (!body) return { ok: false, error: "Write a reply first." };
  if (body.length > 4000) return { ok: false, error: "Replies can be up to 4,000 characters." };
  const res = await postGbpReplyWith(g.db, reviewId, body, g.me.userId);
  if ("ok" in res) {
    revalidate();
    return { ok: true };
  }
  return { ok: false, error: shown(g.me, res.error, "publish") };
}

export async function discardPortalGbpReply(reviewId: string): Promise<Result> {
  const g = await gate(await requirePortalWrite(), ownedReview(reviewId));
  if (!g.ok) return g;
  const res = await discardGbpReplyDraftWith(g.db, reviewId);
  if ("ok" in res) {
    revalidate();
    return { ok: true };
  }
  return { ok: false, error: shown(g.me, res.error, "other") };
}

/* ---------------------------------------------------------------- settings */

const stars = z.number().int().min(1).max(5);
const text = (max: number) => z.string().max(max).nullable();
/** Every config field's check; the portal schema picks the agency's fields (GBP_AGENCY_FIELDS) from it. */
const FIELD_SCHEMAS: Record<keyof GbpConfigInput, z.ZodType> = {
  enabled: z.boolean(),
  monitorEnabled: z.boolean(),
  replyMode: z.enum(["MANUAL", "AUTO_DRAFT", "AUTO_POST"]),
  autoPostMinStars: stars,
  signature: text(200),
  replyInstructions: text(4000),
  alertsEnabled: z.boolean(),
  notifyDiscord: z.boolean(),
  notifyInApp: z.boolean(),
  notifyEmail: z.boolean(),
  notifyWhatsapp: z
    .object({ enabled: z.boolean(), onNewReview: z.boolean(), onNegativeReview: z.boolean(), onAutoPosted: z.boolean() })
    .strip()
    .nullable(),
  negativeThreshold: stars,
  timezone: z.string().min(1).max(64),
  postsEnabled: z.boolean(),
  postAutoPublish: z.boolean(),
  postContentStrategy: z.enum(["PROFILE_ANGLES", "TOPIC_CALENDAR", "SIGNAL_DRIVEN", "KB_GROUNDED"]),
  postCadence: z.enum(["WEEKLY", "TWICE_WEEKLY", "BIWEEKLY", "MONTHLY"]),
  postDriveFolderId: text(200),
  postCtaType: z.enum(["LEARN_MORE", "CALL", "BOOK", "ORDER", "SIGN_UP", "SHOP"]),
  postCtaUrl: z.string().max(2000).regex(/^https?:\/\//, "Enter a full link, starting with https://").nullable(),
  postInstructions: text(4000),
  postTopics: z
    .object({ topics: z.array(z.string().max(300)).max(200), cursor: z.number().int().min(0) })
    .strip()
    .nullable(),
};
/**
 * Agency fields the portal still doesn't take: Discord alerts go to the platform team's Discord, which
 * agencies never see (ruling R8). Left out of the schema, so they are stripped.
 */
const PORTAL_EXCLUDED: readonly (keyof GbpConfigInput)[] = ["notifyDiscord"];
const PORTAL_FIELDS = GBP_AGENCY_FIELDS.filter((k) => !PORTAL_EXCLUDED.includes(k));
const agencySettingsSchema = z
  .object(Object.fromEntries(PORTAL_FIELDS.map((k) => [k, FIELD_SCHEMAS[k].optional()])) as Record<string, z.ZodType>)
  .strip();

/** Save the agency fields of one client's settings. Team-only fields (the Drive folder) are dropped. */
export async function savePortalGbpSettings(clientAccountId: string, patch: Partial<GbpConfigInput>): Promise<Result> {
  const g = await gate(await requirePortalWrite(), ownedClient(clientAccountId));
  if (!g.ok) return g;
  const parsed = agencySettingsSchema.safeParse(patch ?? {});
  if (!parsed.success) return { ok: false, error: "Some settings aren't valid. Check them and try again." };
  const res = await updateGbpConfigWith(g.db, clientAccountId, parsed.data as Partial<GbpConfigInput>, PORTAL_FIELDS);
  if ("error" in res) return { ok: false, error: shown(g.me, res.error, "other") };
  revalidate();
  return { ok: true };
}

/** Suggest Reply voice fields from replies the client wrote on Google. Saves nothing. */
export async function learnPortalGbpVoice(
  clientAccountId: string,
): Promise<{ signature: string | null; replyInstructions: string; sampleSize: number } | { ok: false; error: string }> {
  const g = await gate(await requirePortalWrite(), ownedClient(clientAccountId));
  if (!g.ok) return g;
  const examples = await collectLearnExamples(clientAccountId);
  if (examples.length < LEARN_MIN) {
    return { ok: false, error: `Found ${examples.length} replies written by the client. Need at least ${LEARN_MIN} to learn a voice.` };
  }
  const learned = await learnVoice(examples, { clientAccountId, agencyId: g.me.agencyId });
  if (!learned) return { ok: false, error: "Couldn't learn a voice. Try again." };
  return { signature: learned.signature, replyInstructions: learned.rules, sampleSize: examples.length };
}

/** Turn Business Profile on for these clients: enable their config, creating it when missing. All or nothing. */
export async function addPortalGbpClients(clientIds: string[]): Promise<Result> {
  const w = await requirePortalWrite();
  if (!w.ok) return w;
  const parsed = z.array(idString).max(500).safeParse(clientIds);
  if (!parsed.success) return { ok: false, error: NOT_FOUND };
  const ids = [...new Set(parsed.data)];
  if (ids.length === 0) return { ok: false, error: "Pick at least one client." };
  const db = tenantDb(w.me.agencyId);
  const owned = await db.clientAccount.findMany({ where: { id: { in: ids }, status: "ACTIVE" }, select: { id: true } });
  if (owned.length !== ids.length) return { ok: false, error: NOT_FOUND };
  if (!(await hasGbp(w.me.agencyId))) return { ok: false, error: FEATURE_OFF };
  for (const id of ids) {
    const res = await updateGbpConfigWith(db, id, { enabled: true }, GBP_AGENCY_FIELDS);
    if ("error" in res) return { ok: false, error: shown(w.me, res.error, "other") };
  }
  revalidate();
  return { ok: true };
}

/** Run now: fetch the client's new reviews (drafts follow on the next auto-draft tick). */
export async function runPortalGbpNow(clientAccountId: string): Promise<Result> {
  const g = await gate(await requirePortalWrite(), ownedClient(clientAccountId));
  if (!g.ok) return g;
  if (!(await portalMayRunNow(g.me, "gbp"))) return { ok: false, error: RUN_NOW_REFUSED };
  if (!(await isGbpConfigured({ clientAccountId }))) return { ok: false, error: NOT_SET_UP };
  const limited = await takeAgencyRunNow(g.me, g.db, clientAccountId, "gbp");
  if (limited) return { ok: false, error: limited };
  try {
    await syncGbpReviewsForClient(clientAccountId);
  } catch (e) {
    const raw = e instanceof Error ? e.message : "Sync failed";
    return { ok: false, error: shown(g.me, raw, "other") };
  }
  revalidate();
  return { ok: true };
}
