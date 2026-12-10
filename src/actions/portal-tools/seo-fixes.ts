"use server";

// Agency portal actions for the SEO Fixes tool page (/portal/tools/seo-fixes).
// Reads use portalAuth() (a team MEMBER may read). Every write runs, in order:
//   1. requirePortalWrite()
//   2. ownership through tenantDb(me.agencyId), ACTIVE clients only: another agency's id, a
//      cancelled client's and a missing one are all "Not found"
//   3. the feature: tool:seo-fixes; Run now (a scan) also needs automation:seo-autopilot, and is
//      then refused for everyone until scans read analytics_* (ruling R13)
//   4. the shared SEO Fixes helper (src/lib/seo-autopilot/fix-actions.ts), with the same tenant db.
// The agency may switch a client's weekly scan on or off; the cap and the daily run limit stay team only.
// Mark done stores the same 28-day baseline as the team path, read from the analytics store with the
// scope resolved through the tenant db (after step 2 proved the fix is the agency's).
// Agency users never see raw scan messages or the team's regenerate notes.
import { revalidatePath } from "next/cache";
import type { Prisma, SeoSkipReason } from "@prisma/client";
import { seoFixBaseline, type GscScopeDb } from "@/lib/seo-autopilot/gsc-store";
import { portalAuth, type PortalContext } from "@/lib/auth";
import { requirePortalWrite } from "@/lib/portal/write-guard";
import { tenantDb } from "@/lib/tenant/db";
import { agencyFeatures } from "@/lib/agencies/features";
import { automationFeature } from "@/lib/agencies/constants";
import { SEO_AUTOPILOT_KEY } from "@/lib/seo-autopilot/constants";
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
import { loadSeoFixesPage, type SeoFixesPageData } from "@/lib/tool-pages/seo-fixes";
import { portalErrorText, type ToolTab } from "@/lib/tool-pages/types";

type WriteCheck = Awaited<ReturnType<typeof requirePortalWrite>>;
type Writer = Extract<WriteCheck, { ok: true }>["me"];
type Db = ReturnType<typeof tenantDb>;

const PATH = "/portal/tools/seo-fixes";
const FEATURE_OFF = "SEO Fixes isn't turned on for your agency.";
const AUTOMATION_OFF = "Automatic runs are off for your plan.";
/** Run now's refusal until scans read analytics_* (ruling R13). */
const SCANS_NOT_YET = "Scans start once Search Console data is in your reports.";
const TABS: readonly ToolTab[] = ["review", "clients", "history"];
const SKIP_REASONS: readonly SeoSkipReason[] = ["WRONG_SERVICE", "CLIENT_SAID_NO", "ALREADY_HANDLED", "BAD_SUGGESTION", "OTHER"];
/** Helper texts that mean the fix was already decided (by someone else, or in another tab). */
const LOST_CLAIM = new Set([ONLY_OPEN_DONE, ONLY_OPEN_SKIP, ONLY_SKIPPED_REOPEN]);
/** Helper texts written for people. Anything else is shown to the team only. */
const PLAIN = new Set([
  SEO_NOT_FOUND,
  SEO_ALREADY_HANDLED,
  OPEN_TWIN,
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
    // Ruling R13: no Run now in the portal until scans read analytics_* (see runPortalSeoScanNow).
    canRunNow: false,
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
  // The scope is resolved through the tenant db, after the fix is proven visible through it.
  const r = await markSeoFixDoneWith(seoDb(g.db), fixId, g.me.userId, {
    baseline: (fix) => seoFixBaseline(fix, g.db as unknown as GscScopeDb) as Promise<Prisma.InputJsonValue | undefined>,
  });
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

/**
 * Run now: refused for every portal viewer (ruling R13). Scan detection still reads Search Console data
 * from a database the platform doesn't use (`magnetClientId` + `src/lib/magnet/*` in scan.ts), so a
 * scan here would always find nothing while using the day's run, and no agency-reachable path may lead
 * into that code. Lift this when detection reads `analytics_*`: then check Search Console, the weekly
 * switch and a running scan, take the day's run with `takeAgencyRunNow(me, db, id, "seo-fixes")` and
 * call `startSeoScan({ clientAccountId, trigger: "MANUAL", userId })`. Team viewers scan from Tools →
 * SEO Fixes meanwhile.
 */
export async function runPortalSeoScanNow(clientAccountId: string): Promise<SeoFixResult> {
  const g = await gate(await requirePortalWrite(), ownedClient(clientAccountId));
  if (!g.ok) return g;
  if (!g.automation) return { ok: false, message: AUTOMATION_OFF };
  return { ok: false, message: SCANS_NOT_YET };
}
