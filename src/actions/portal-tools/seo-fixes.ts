"use server";

// Agency portal actions for the SEO Fixes tool page (/portal/tools/seo-fixes).
// Reads use portalAuth() (a team MEMBER may read). Every write runs, in order:
//   1. requirePortalWrite()
//   2. ownership through tenantDb(me.agencyId), ACTIVE clients only: another agency's id, a
//      cancelled client's and a missing one are all "Not found"
//   3. the feature: tool:seo-fixes; Run now (a scan) also needs automation:seo-autopilot,
//      portalMayRunNow and the 24 h agency limit
//   4. the shared SEO Fixes helper (src/lib/seo-autopilot/fix-actions.ts), with the same tenant db.
// The agency may switch a client's weekly scan on or off; the cap and the daily run limit stay team only.
// Mark done here stores no baseline: the team path's baseline reads page metrics from a database the
// platform doesn't use (moves to analytics_* later), so agency calls never trigger that read.
// Agency users never see raw scan messages or the team's regenerate notes.
import { revalidatePath } from "next/cache";
import type { SeoSkipReason } from "@prisma/client";
import { portalAuth, type PortalContext } from "@/lib/auth";
import { requirePortalWrite } from "@/lib/portal/write-guard";
import { tenantDb } from "@/lib/tenant/db";
import { agencyFeatures, portalMayRunNow } from "@/lib/agencies/features";
import { RUN_NOW_REFUSED, automationFeature } from "@/lib/agencies/constants";
import { SCAN_STALE_MS, SEO_AUTOPILOT_KEY } from "@/lib/seo-autopilot/constants";
import {
  ONLY_OPEN_DONE,
  ONLY_OPEN_SKIP,
  ONLY_SKIPPED_REOPEN,
  OPEN_TWIN,
  SEO_ALREADY_HANDLED,
  SEO_NOT_FOUND,
  loadSeoFixDetailWith,
  markSeoFixDoneWith,
  reopenSeoFixWith,
  setSeoFixEnabledWith,
  skipSeoFixWith,
  type FixDetail,
  type SeoDb,
  type SeoFixResult,
} from "@/lib/seo-autopilot/fix-actions";
import { startSeoScan } from "@/lib/seo-autopilot/scan";
import { takeAgencyRunNow } from "@/lib/tool-pages/run-now";
import { loadSeoFixesPage, type SeoFixesPageData } from "@/lib/tool-pages/seo-fixes";
import { portalErrorText, type ToolTab } from "@/lib/tool-pages/types";

type WriteCheck = Awaited<ReturnType<typeof requirePortalWrite>>;
type Writer = Extract<WriteCheck, { ok: true }>["me"];
type Db = ReturnType<typeof tenantDb>;

const PATH = "/portal/tools/seo-fixes";
const FEATURE_OFF = "SEO Fixes isn't turned on for your agency.";
const AUTOMATION_OFF = "Automatic runs are off for your plan.";
const NEEDS_GSC = "Connect this client's Search Console first, on its Setup tab.";
const SWITCHED_OFF = "Switch on SEO Fixes for this client first.";
const SCANNING = "A scan is already running for this client.";
const TABS: readonly ToolTab[] = ["review", "clients", "history"];
const SKIP_REASONS: readonly SeoSkipReason[] = ["WRONG_SERVICE", "CLIENT_SAID_NO", "ALREADY_HANDLED", "BAD_SUGGESTION", "OTHER"];
/** Helper texts that mean the fix was already decided (by someone else, or in another tab). */
const LOST_CLAIM = new Set([ONLY_OPEN_DONE, ONLY_OPEN_SKIP, ONLY_SKIPPED_REOPEN]);
/** Helper texts written for people. Anything else is shown to the team only. */
const PLAIN = new Set([
  SEO_NOT_FOUND,
  SEO_ALREADY_HANDLED,
  OPEN_TWIN,
  SCANNING,
  "Pick a reason.",
  "Add a short note for Other.",
  "Keep the note under 300 characters.",
]);

async function featuresOf(agencyId: string): Promise<{ tool: boolean; automation: boolean }> {
  const f = await agencyFeatures(agencyId);
  return { tool: f.includes("tool:seo-fixes"), automation: f.includes(automationFeature(SEO_AUTOPILOT_KEY)) };
}

/** What the viewer is shown for a helper's failure: the team gets it raw, agency users a plain text. */
function shown(me: PortalContext, r: SeoFixResult): SeoFixResult {
  if (r.ok) return r;
  if (LOST_CLAIM.has(r.message)) return { ok: false, message: SEO_ALREADY_HANDLED };
  if (me.viewer === "team" || PLAIN.has(r.message)) return r;
  return { ok: false, message: portalErrorText("other") };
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
): Promise<{ ok: true; me: Writer; db: Db; automation: boolean } | { ok: false; message: string }> {
  if (!w.ok) return { ok: false, message: w.error };
  const db = tenantDb(w.me.agencyId);
  if (!(await find(db))) return { ok: false, message: SEO_NOT_FOUND };
  const f = await featuresOf(w.me.agencyId);
  if (!f.tool) return { ok: false, message: FEATURE_OFF };
  return { ok: true, me: w.me, db, automation: f.automation };
}

const validId = (id: unknown): id is string => typeof id === "string" && id.length > 0 && id.length <= 200;
const ACTIVE = { clientAccount: { status: "ACTIVE" } } as const;
const ownedFix = (fixId: string) => (db: Db) =>
  validId(fixId) ? db.seoFix.findFirst({ where: { id: fixId, ...ACTIVE }, select: { id: true } }) : Promise.resolve(null);
/** Only the agency's ACTIVE clients are on tool pages; a cancelled one is "Not found" like another agency's. */
const ownedClient = (clientAccountId: string) => (db: Db) =>
  validId(clientAccountId)
    ? db.clientAccount.findFirst({ where: { id: clientAccountId, status: "ACTIVE" }, select: { id: true } })
    : Promise.resolve(null);

/** The tenant db typed for the shared SEO Fixes helpers. */
const seoDb = (db: Db) => db as unknown as SeoDb;

/* ---------------------------------------------------------------- reads */

export type PortalSeoFixesPage =
  | { featureOn: false }
  | {
      featureOn: true;
      tab: ToolTab;
      /** tool:seo-fixes on, automation:seo-autopilot off: fixes still work, nothing scans. */
      automationOff: boolean;
      canRunNow: boolean;
      canWrite: boolean;
      /** "team" for a team ADMIN / MANAGER (team settings sheet with the cap, Regenerate), else "portal". */
      host: "team" | "portal";
      data: SeoFixesPageData;
    };

/** The page's data for the session's agency. With no `?tab=`, To review when it has fixes, else Clients. */
export async function getPortalSeoFixesPage(rawTab?: string, rawPage?: string): Promise<PortalSeoFixesPage> {
  const me = await portalAuth();
  if (!me) throw new Error("Please sign in again.");
  const f = await featuresOf(me.agencyId);
  if (!f.tool) return { featureOn: false };
  const page = Number.parseInt(rawPage ?? "", 10) || 1;
  const opts = { rawErrors: me.viewer === "team", automationOn: f.automation };
  const asked = TABS.find((t) => t === rawTab);
  let tab: ToolTab = asked ?? "review";
  let data = await loadSeoFixesPage(me.agencyId, tab, page, opts);
  if (!asked && data.counts.review === 0) {
    tab = "clients";
    data = await loadSeoFixesPage(me.agencyId, tab, page, opts);
  }
  const teamWriter = me.viewer === "team" && me.canWrite;
  return {
    featureOn: true,
    tab,
    automationOff: !f.automation,
    canRunNow: f.automation && me.canWrite && (await portalMayRunNow(me, "seo-fixes")),
    canWrite: me.canWrite,
    host: teamWriter ? "team" : "portal",
    data,
  };
}

/** One fix for the panel, null when it isn't the agency's. The team's regenerate notes only for the team. */
export async function getPortalSeoFix(fixId: string): Promise<FixDetail | null> {
  const me = await portalAuth();
  if (!me) throw new Error("Please sign in again.");
  if (!(await featuresOf(me.agencyId)).tool || !validId(fixId)) return null;
  const fix = await loadSeoFixDetailWith(seoDb(tenantDb(me.agencyId)), fixId, ACTIVE);
  if (!fix || me.viewer === "team") return fix;
  return { ...fix, history: fix.history.map((h) => ({ ...h, note: null })) };
}

/* ---------------------------------------------------------------- fixes */

export async function markPortalSeoFixDone(fixId: string): Promise<SeoFixResult> {
  const g = await gate(await requirePortalWrite(), ownedFix(fixId));
  if (!g.ok) return g;
  // No baseline loader: see the note at the top of this file.
  const r = await markSeoFixDoneWith(seoDb(g.db), fixId, g.me.userId);
  if (r.ok) revalidate();
  return shown(g.me, r);
}

export async function skipPortalSeoFix(fixId: string, reason: SeoSkipReason, note?: string): Promise<SeoFixResult> {
  const g = await gate(await requirePortalWrite(), ownedFix(fixId));
  if (!g.ok) return g;
  if (!SKIP_REASONS.includes(reason)) return { ok: false, message: "Pick a reason." };
  const r = await skipSeoFixWith(seoDb(g.db), fixId, reason, typeof note === "string" ? note : undefined);
  if (r.ok) revalidate();
  return shown(g.me, r);
}

export async function reopenPortalSeoFix(fixId: string): Promise<SeoFixResult> {
  const g = await gate(await requirePortalWrite(), ownedFix(fixId));
  if (!g.ok) return g;
  const r = await reopenSeoFixWith(seoDb(g.db), fixId);
  if (r.ok) revalidate();
  return shown(g.me, r);
}

/* ---------------------------------------------------------------- clients and scans */

/** Switch a client's weekly scan on or off. Only on / off: the cap is the team's. */
export async function setPortalSeoFixEnabled(clientAccountId: string, enabled: boolean): Promise<SeoFixResult> {
  const g = await gate(await requirePortalWrite(), ownedClient(clientAccountId));
  if (!g.ok) return g;
  if (typeof enabled !== "boolean") return { ok: false, message: "Choose on or off." };
  const r = await setSeoFixEnabledWith(seoDb(g.db), clientAccountId, enabled);
  if (r.ok) revalidate();
  return shown(g.me, r);
}

/** Run now: scan the client for new fixes. Refusals that don't need a run come before the day's run is taken. */
export async function runPortalSeoScanNow(clientAccountId: string): Promise<SeoFixResult> {
  const g = await gate(await requirePortalWrite(), ownedClient(clientAccountId));
  if (!g.ok) return g;
  if (!g.automation) return { ok: false, message: AUTOMATION_OFF };
  if (!(await portalMayRunNow(g.me, "seo-fixes"))) return { ok: false, message: RUN_NOW_REFUSED };
  const [config, gsc, running] = await Promise.all([
    g.db.seoFixConfig.findFirst({ where: { clientAccountId }, select: { enabled: true } }),
    g.db.clientDataSource.findFirst({
      where: { clientAccountId, service: "GOOGLE_GSC", ids: { some: { active: true, releasedAt: null } } },
      select: { id: true },
    }),
    g.db.seoScan.findFirst({
      where: { clientAccountId, kind: "SCAN", status: "RUNNING", startedAt: { gte: new Date(Date.now() - SCAN_STALE_MS) } },
      select: { id: true },
    }),
  ]);
  if (!gsc) return { ok: false, message: NEEDS_GSC };
  if (config?.enabled === false) return { ok: false, message: SWITCHED_OFF };
  if (running) return { ok: false, message: SCANNING };
  const limited = await takeAgencyRunNow(g.me, g.db, clientAccountId, "seo-fixes");
  if (limited) return { ok: false, message: limited };
  const r = await startSeoScan({ clientAccountId, trigger: "MANUAL", userId: g.me.userId });
  if (r.ok) revalidate();
  return r.ok ? r : shown(g.me, r);
}
