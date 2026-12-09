// Platform health collectors (operator console Task 3). Each kind of problem is
// read with a fixed number of set-based queries, whatever the number of agencies
// or clients, and turned into IssueDrafts keyed by a stable subject:
//
//   LOGIN_BROKEN        login:<table>:<id>      a BROKEN or old-OAuth-client login
//                       login:ClientAccount:<id> / login:Agency:<id>  analytics
//                                               sources refused by the login walk
//                                               that no listed login explains
//   GREY_NOT_CONNECTED  grey:GOOGLE
//   ANALYTICS_FAILING   analytics:<sourceKey>   latest fetch failed (not a login skip)
//   ANALYTICS_STALE     stale:<sourceKey>       loaded > 2 days behind its window
//   AUTOMATION_FAILED   run:<client|none>:<automationId>  latest finished run failed
//                       publish:blog:<id>       WordPress or Drive publish failed
//                       publish:social:<id>     social post failed
//                       seofix:<id>             a done SEO fix never went live
//   CLIENT_EMAIL_OFF    sender:<agencyId>       the client email gate would refuse
//                                               (clientEmailStatus: no sender, no
//                                               reply-to, or notice not started)
//
// HighLevel and CallRail are out of scope (Jom, 2026-12-03): no items for them.
// Login skips (feature_off, login refused) belong to a login problem, never to
// an analytics row, so one broken login is one problem however many sources it
// stops. Analytics state is read from analytics_meta on the reader login only.
import prisma from "@/lib/prisma";
import { googleReconnectNeeded } from "@/lib/agencies/google-oauth";
import { platformGbpClient, platformGoogleClient } from "@/lib/platform/google";
import { analyticsFetchOnly, getOutboundMode } from "@/lib/platform/outbound";
import { senderStatesForAgencies } from "@/lib/platform/sender";
import { clientEmailStatus } from "@/lib/agencies/client-email-notice";
import { LIVE_CHECK_MAX_TRIES } from "@/lib/seo-autopilot/constants";
import { addDays } from "@/lib/analytics-store/fetch/types";
import { expectedLoadedThrough, listPlanSources, loginSkipCode, readWatermarks, type PlanSource, type Watermark } from "@/lib/analytics-store/jobs";
import { toolPageHref } from "@/lib/tool-pages/types";

export type IssueDraft = {
  kind: string;
  agencyId: string | null;
  clientAccountId: string | null;
  subjectKey: string;
  message: string;
  fixHref: string | null;
  adminOnlyFix: boolean;
};

export type IssueKind =
  | "LOGIN_BROKEN"
  | "GREY_NOT_CONNECTED"
  | "ANALYTICS_FAILING"
  | "ANALYTICS_STALE"
  | "AUTOMATION_FAILED"
  | "CLIENT_EMAIL_OFF";

/** Out of scope everywhere in platform health. */
const OUT_OF_SCOPE = ["CALLRAIL", "GHL"];
/** A source loaded through a day more than this many days before its expected day is stale. */
export const STALE_GRACE_DAYS = 2;
/**
 * How far back automation runs are read to find each (client, automation)'s
 * latest finished run. A failure stays open until a later COMPLETED run
 * (final review I2), however old; this bound only matches SkillRun retention
 * (src/lib/retention/rules.ts, 180 days), past which a run's error is gone.
 */
export const RUN_LOOKBACK_DAYS = 180;

const SERVICE_LABEL: Record<string, string> = {
  GOOGLE: "Google",
  GOOGLE_GBP: "Google Business Profile",
  GOOGLE_ADS: "Google Ads",
  GOOGLE_GA: "GA4",
  GOOGLE_GSC: "Search Console",
  GOOGLE_GMAIL: "Gmail",
  GOOGLE_DRIVE: "Google Drive",
  FACEBOOK_ADS: "Facebook Ads",
  META: "Meta",
  WHATSAPP: "WhatsApp",
  // Social channels (SocialPost.channel)
  GBP: "Google Business Profile",
  FACEBOOK: "Facebook",
  INSTAGRAM: "Instagram",
  LINKEDIN: "LinkedIn",
  X: "X",
  PINTEREST: "Pinterest",
  WORDPRESS_COM: "WordPress.com",
  BLOGGER: "Blogger",
  TUMBLR: "Tumblr",
};
export const serviceLabel = (s: string) => SERVICE_LABEL[s] ?? s;

const AGENCY_HREF = (agencyId: string) => `/admin/agencies/${agencyId}`;
const CLIENTS_HREF = "/analytics/clients";
const GREY_HREF = "/admin/agencies"; // the platform account card is ADMIN only

const clip = (s: string, n = 160) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
const withName = (name: string | null | undefined, text: string) => (name ? `${name}: ${text}` : text);
/** "3 Dec" (UTC). */
export function shortDay(d: Date | string): string {
  const date = typeof d === "string" ? new Date(`${d}T00:00:00Z`) : d;
  return date.toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
}
/** A fetch error without the "<fetcher>: " prefix the worker adds. */
const cleanFetchError = (e: string) => clip(e.replace(/^[\w-]+: /, ""), 120);

function loginMessage(service: string, status: string, lastError: string | null): string {
  if (status === "BROKEN") return `${serviceLabel(service)} login broken: ${clip(lastError?.trim() || "reconnect needed", 120)}`;
  return `${serviceLabel(service)} login needs reconnecting (signed in on an old app)`;
}

// ── Logins and the grey account ─────────────────────────────────────────────

/** Who already has a login problem: analytics skips of these are folded into it. */
export type LoginCoverage = {
  /** `${clientAccountId}:${service}`: the client's own login for that service is broken. */
  clients: Set<string>;
  /** `${agencyId}:${service}`: the agency's login for that service is broken. */
  agencyServices: Set<string>;
  /** `${agencyId}:${service}`: the agency has its own login (any state), so that service never uses the grey account. */
  agencyOwn: Set<string>;
  /** The grey Google account is missing or broken. */
  greyDown: boolean;
};

export async function collectLogins(): Promise<{ drafts: IssueDraft[]; coverage: LoginCoverage }> {
  const pid = platformGoogleClient()?.id ?? null;
  const gbpId = platformGbpClient()?.id ?? null;
  // Old OAuth client: a Google login not made on its service's client (unset platform client: every one).
  // With a GBP client set, a GBP grant on the platform client is old too; googleReconnectNeeded decides below.
  const oldClient = {
    service: { startsWith: "GOOGLE_" },
    ...(pid
      ? {
          OR: [
            { oauthClientId: null },
            { oauthClientId: { notIn: [pid, ...(gbpId ? [gbpId] : [])] } },
            ...(gbpId ? [{ service: "GOOGLE_GBP", oauthClientId: pid }, { service: { not: "GOOGLE_GBP" }, oauthClientId: gbpId }] : []),
          ],
        }
      : {}),
  };
  const [clientConns, agencyConns, platformConns] = await Promise.all([
    prisma.clientConnection.findMany({
      where: { OR: [{ status: "BROKEN" }, oldClient] },
      select: {
        id: true,
        service: true,
        status: true,
        lastError: true,
        oauthClientId: true,
        clientAccount: { select: { id: true, agencyId: true, businessName: true } },
      },
    }),
    // Every agency login (a few per agency): the broken ones are problems, and
    // the rest say which services don't use the grey account.
    prisma.agencyConnection.findMany({
      where: { service: { notIn: OUT_OF_SCOPE } },
      select: { id: true, agencyId: true, service: true, status: true, lastError: true, oauthClientId: true },
    }),
    prisma.platformConnection.findMany({ select: { id: true, service: true, status: true, lastError: true } }),
  ]);

  const drafts: IssueDraft[] = [];
  const coverage: LoginCoverage = { clients: new Set(), agencyServices: new Set(), agencyOwn: new Set(), greyDown: false };

  for (const c of clientConns) {
    if (c.status !== "BROKEN" && !googleReconnectNeeded(c.service, c.oauthClientId)) continue;
    coverage.clients.add(`${c.clientAccount.id}:${c.service}`);
    drafts.push({
      kind: "LOGIN_BROKEN",
      agencyId: c.clientAccount.agencyId,
      clientAccountId: c.clientAccount.id,
      subjectKey: `login:ClientConnection:${c.id}`,
      message: withName(c.clientAccount.businessName, loginMessage(c.service, c.status, c.lastError)),
      fixHref: CLIENTS_HREF,
      adminOnlyFix: false,
    });
  }
  for (const c of agencyConns) {
    coverage.agencyOwn.add(`${c.agencyId}:${c.service}`);
    if (c.status !== "BROKEN" && !googleReconnectNeeded(c.service, c.oauthClientId)) continue;
    coverage.agencyServices.add(`${c.agencyId}:${c.service}`);
    drafts.push({
      kind: "LOGIN_BROKEN",
      agencyId: c.agencyId,
      clientAccountId: null,
      subjectKey: `login:AgencyConnection:${c.id}`,
      message: loginMessage(c.service, c.status, c.lastError),
      fixHref: AGENCY_HREF(c.agencyId),
      adminOnlyFix: false,
    });
  }
  for (const c of platformConns) {
    if (c.status !== "BROKEN") continue;
    if (c.service === "GOOGLE") coverage.greyDown = true;
    drafts.push({
      kind: "LOGIN_BROKEN",
      agencyId: null,
      clientAccountId: null,
      subjectKey: `login:PlatformConnection:${c.id}`,
      message: `Grey account ${loginMessage(c.service, c.status, c.lastError)}`,
      fixHref: GREY_HREF,
      adminOnlyFix: true,
    });
  }
  if (!platformConns.some((c) => c.service === "GOOGLE")) {
    coverage.greyDown = true;
    drafts.push({
      kind: "GREY_NOT_CONNECTED",
      agencyId: null,
      clientAccountId: null,
      subjectKey: "grey:GOOGLE",
      message: "Grey Google account is not connected",
      fixHref: GREY_HREF,
      adminOnlyFix: true,
    });
  }
  return { drafts, coverage };
}

// ── Analytics ───────────────────────────────────────────────────────────────

export type AnalyticsInput = {
  sources: PlanSource[];
  /** Day each planned source should be loaded through (expectedLoadedThrough). */
  expected: Map<number, string>;
  watermarks: Map<number, Watermark>;
  /** First failed or skipped run since the source's last success. */
  failingSince: Map<number, Date>;
  coverage: LoginCoverage;
  now: Date;
  /** Analytics fetching is running (live, or ANALYTICS_FETCH=on). Default true. */
  fetchRunning?: boolean;
};

/** Fetching runs in live mode, or pre-launch with ANALYTICS_FETCH=on (the same rule the boot code uses). */
export function analyticsFetchRunning(): boolean {
  return getOutboundMode() === "live" || analyticsFetchOnly();
}

const isGoogleKind = (k: string) => k.startsWith("GOOGLE_");

/**
 * Analytics drafts from rows already read (no I/O). Login skips go to the login
 * problem that explains them (the client's own broken login, the agency's login
 * for that service, or the grey account for Google); the rest are grouped into
 * one login row per client (or per agency for feature_off).
 */
export function analyticsDrafts(input: AnalyticsInput): IssueDraft[] {
  const { coverage, now } = input;
  const out: IssueDraft[] = [];
  const bySource = new Map(input.sources.map((s) => [s.sourceId, s]));
  const skips = new Map<string, { source: PlanSource; codes: Set<string>; kinds: Set<string>; n: number; feature: boolean }>();

  for (const [sourceId, day] of input.expected) {
    const s = bySource.get(sourceId);
    if (!s || OUT_OF_SCOPE.includes(s.kind)) continue;
    const wm = input.watermarks.get(sourceId);
    const label = serviceLabel(s.kind);

    if (wm?.lastError) {
      const code = loginSkipCode(wm.lastError);
      if (code) {
        // Folded only into the login this source uses: the client's own for this
        // service, else the agency's, else (no agency login) the grey account.
        const covered =
          (s.clientAccountId && coverage.clients.has(`${s.clientAccountId}:${s.kind}`)) ||
          (s.agencyId && coverage.agencyServices.has(`${s.agencyId}:${s.kind}`)) ||
          (isGoogleKind(s.kind) && coverage.greyDown && !(s.agencyId && coverage.agencyOwn.has(`${s.agencyId}:${s.kind}`)));
        if (covered) continue;
        const feature = code === "feature_off";
        const key = feature ? `login:Agency:${s.agencyId}` : `login:ClientAccount:${s.clientAccountId}`;
        const g = skips.get(key) ?? { source: s, codes: new Set<string>(), kinds: new Set<string>(), n: 0, feature };
        g.codes.add(code.replace(/_/g, " "));
        g.kinds.add(label);
        g.n++;
        skips.set(key, g);
        continue;
      }
      const since = input.failingSince.get(sourceId) ?? wm.lastAttemptAt;
      out.push({
        kind: "ANALYTICS_FAILING",
        agencyId: s.agencyId ?? null,
        clientAccountId: s.clientAccountId ?? null,
        subjectKey: `analytics:${sourceId}`,
        message: withName(s.clientName, `${label} failing${since ? ` since ${shortDay(since)}` : ""}: ${cleanFetchError(wm.lastError)}`),
        fixHref: CLIENTS_HREF,
        adminOnlyFix: false,
      });
      continue;
    }

    const limit = addDays(day, -STALE_GRACE_DAYS);
    const loaded = wm?.loadedThrough ?? null;
    // A source added in the last 2 days has had no chance to load yet.
    const isNew = !s.createdAt || now.getTime() - s.createdAt.getTime() < STALE_GRACE_DAYS * 86_400_000;
    const stale = loaded ? loaded < limit : !isNew;
    if (!stale) continue;
    out.push({
      kind: "ANALYTICS_STALE",
      agencyId: s.agencyId ?? null,
      clientAccountId: s.clientAccountId ?? null,
      subjectKey: `stale:${sourceId}`,
      message: withName(s.clientName, loaded ? `${label} data stops at ${shortDay(loaded)} (expected ${shortDay(day)})` : `${label} has no data loaded yet`),
      fixHref: CLIENTS_HREF,
      adminOnlyFix: false,
    });
  }

  for (const [key, g] of skips) {
    const kinds = [...g.kinds].sort().join(", ");
    const sources = `${g.n} analytics source${g.n === 1 ? "" : "s"} (${kinds})`;
    out.push(
      g.feature
        ? {
            kind: "LOGIN_BROKEN",
            agencyId: g.source.agencyId ?? null,
            clientAccountId: null,
            subjectKey: key,
            message: `Analytics is turned off for this agency: ${sources} skipped`,
            fixHref: g.source.agencyId ? AGENCY_HREF(g.source.agencyId) : null,
            adminOnlyFix: false,
          }
        : {
            kind: "LOGIN_BROKEN",
            agencyId: g.source.agencyId ?? null,
            clientAccountId: g.source.clientAccountId ?? null,
            subjectKey: key,
            message: withName(g.source.clientName, `login refused for ${sources}: ${[...g.codes].sort().join(", ")}`),
            fixHref: CLIENTS_HREF,
            adminOnlyFix: false,
          },
    );
  }
  // With fetching off every source goes stale together; one platform row says so.
  if (input.fetchRunning === false && out.some((d) => d.kind === "ANALYTICS_STALE")) {
    const rest = out.filter((d) => d.kind !== "ANALYTICS_STALE");
    rest.push({
      kind: "ANALYTICS_STALE",
      agencyId: null,
      clientAccountId: null,
      subjectKey: "stale:fetch-off",
      message: "Analytics fetch is off: no new data loads until it's turned on",
      fixHref: null,
      adminOnlyFix: false,
    });
    return rest;
  }
  return out;
}

/** First failed/skipped run after the last success, per failing source (reader login, one query). */
async function readFailingSince(sourceIds: number[]): Promise<Map<number, Date>> {
  if (sourceIds.length === 0) return new Map();
  const { withReader } = await import("@/lib/analytics-store/db");
  const rows = await withReader(
    async (q) =>
      (
        await q.query<{ source_id: number; since: Date }>(
          `SELECT f.source_id, min(coalesce(f.finished_at, f.started_at)) AS since
             FROM analytics_meta.fetch_run f
             JOIN analytics_meta.source_watermark w ON w.client_key = f.client_key AND w.source_id = f.source_id
            WHERE f.source_id = ANY($1::int[])
              AND f.status IN ('failed', 'skipped')
              AND f.started_at > coalesce(w.last_success_at, '-infinity'::timestamptz)
            GROUP BY f.source_id`,
          [sourceIds],
        )
      ).rows,
  );
  return new Map(rows.map((r) => [r.source_id, r.since]));
}

export async function collectAnalytics(coverage: LoginCoverage, now: Date): Promise<IssueDraft[]> {
  const sources = (await listPlanSources()).filter((s) => !OUT_OF_SCOPE.includes(s.kind));
  const expected = expectedLoadedThrough(sources, now, getOutboundMode());
  if (expected.size === 0) return [];
  const watermarks = await readWatermarks([...expected.keys()], { login: "reader" });
  const failing = [...watermarks].filter(([, w]) => w.lastError && !loginSkipCode(w.lastError)).map(([id]) => id);
  const failingSince = await readFailingSince(failing);
  return analyticsDrafts({ sources, expected, watermarks, failingSince, coverage, now, fetchRunning: analyticsFetchRunning() });
}

// ── Automations and publishes ───────────────────────────────────────────────

type FailedRow = { id: string; clientAccountId: string | null; agencyId: string | null; businessName: string | null; error: string | null };

/**
 * Failed automation runs, publishes and SEO fixes (spec §3, final review I2/I7).
 * Four set-based queries. Each failure stays open until the same item succeeds:
 * - runs: the latest *finished* run (COMPLETED, FAILED, TIMEOUT) per (client,
 *   automation) is FAILED/TIMEOUT. Queued, running or cancelled runs change nothing.
 * - blog posts: the WordPress publish failed and no post went live
 *   (`error` is only set by a WordPress failure, publish.ts).
 * - social posts: FAILED (a later publish of the same row sets PUBLISHED).
 * - SEO fixes: marked done but never found live after every check.
 * Archived and cancelled clients are left out. HighLevel and CallRail have none.
 */
/**
 * One run subject (`run:<client|none>:<automation>`), re-checked after a run
 * finishes: the latest finished run for that pair only, same rules as
 * collectAutomations (archived and cancelled clients draft nothing).
 */
export async function collectAutomationRun(clientAccountId: string | null, automationId: string, now: Date): Promise<IssueDraft[]> {
  const since = new Date(now.getTime() - RUN_LOOKBACK_DAYS * 86_400_000).toISOString();
  const rows = await prisma.$queryRaw<
    { status: string; error: string | null; key: string; name: string; agencyId: string | null; businessName: string | null; clientStatus: string | null }[]
  >`
    SELECT r.status::text AS status, r.error, a.key, a.name, c."agencyId", c."businessName", c.status::text AS "clientStatus"
      FROM "SkillRun" r
      JOIN "Automation" a ON a.id = r."automationId"
      LEFT JOIN "ClientAccount" c ON c.id = r."clientAccountId"
     WHERE r."automationId" = ${automationId}
       AND r."clientAccountId" IS NOT DISTINCT FROM ${clientAccountId}
       AND r.status IN ('COMPLETED', 'FAILED', 'TIMEOUT')
       AND r."queuedAt" >= ${since}::timestamp
     ORDER BY r."queuedAt" DESC, r.id DESC
     LIMIT 1`;
  const r = rows[0];
  if (!r || (r.status !== "FAILED" && r.status !== "TIMEOUT")) return [];
  if (clientAccountId && r.clientStatus !== "ACTIVE") return [];
  const why = r.error?.trim() ? `: ${clip(r.error.trim(), 120)}` : "";
  return [
    {
      kind: "AUTOMATION_FAILED",
      agencyId: r.agencyId,
      clientAccountId,
      subjectKey: `run:${clientAccountId ?? "none"}:${automationId}`,
      message: withName(r.businessName, r.status === "TIMEOUT" ? `${r.name} timed out` : `${r.name} failed${why}`),
      fixHref: `/automations/${encodeURIComponent(r.key)}`,
      adminOnlyFix: false,
    },
  ];
}

export async function collectAutomations(now: Date): Promise<IssueDraft[]> {
  const since = new Date(now.getTime() - RUN_LOOKBACK_DAYS * 86_400_000).toISOString();
  const [runs, blogs, socials, fixes] = await Promise.all([
    prisma.$queryRaw<
      { clientAccountId: string | null; automationId: string; status: string; error: string | null; key: string; name: string; agencyId: string | null; businessName: string | null }[]
    >`
      SELECT * FROM (
        SELECT DISTINCT ON (r."clientAccountId", r."automationId")
               r."clientAccountId", r."automationId", r.status::text AS status, r.error,
               a.key, a.name, c."agencyId", c."businessName"
          FROM "SkillRun" r
          JOIN "Automation" a ON a.id = r."automationId"
          LEFT JOIN "ClientAccount" c ON c.id = r."clientAccountId"
         WHERE r."automationId" IS NOT NULL
           AND r.status IN ('COMPLETED', 'FAILED', 'TIMEOUT')
           AND r."queuedAt" >= ${since}::timestamp
           AND (r."clientAccountId" IS NULL OR c.status = 'ACTIVE')
         ORDER BY r."clientAccountId", r."automationId", r."queuedAt" DESC, r.id DESC
      ) latest
      WHERE latest.status IN ('FAILED', 'TIMEOUT')`,
    prisma.$queryRaw<(FailedRow & { title: string })[]>`
      SELECT p.id, p."clientAccountId", c."agencyId", c."businessName", COALESCE(p.error, p."driveError") AS error, p.title
        FROM "BlogPost" p
        JOIN "ClientAccount" c ON c.id = p."clientAccountId"
       WHERE p.status IN ('FAILED', 'PARTIAL')
         AND ((p.error IS NOT NULL AND p."wpUrl" IS NULL) OR p."driveError" IS NOT NULL)
         AND c.status = 'ACTIVE'`,
    prisma.$queryRaw<(FailedRow & { channel: string; title: string })[]>`
      SELECT s.id, p."clientAccountId", c."agencyId", c."businessName", s.error, s.channel::text AS channel, p.title
        FROM "SocialPost" s
        JOIN "BlogPost" p ON p.id = s."blogPostId"
        JOIN "ClientAccount" c ON c.id = p."clientAccountId"
       WHERE s.status = 'FAILED' AND c.status = 'ACTIVE'`,
    prisma.$queryRaw<(FailedRow & { pageUrl: string })[]>`
      SELECT f.id, f."clientAccountId", c."agencyId", c."businessName", NULL::text AS error, f."pageUrl"
        FROM "SeoFix" f
        JOIN "ClientAccount" c ON c.id = f."clientAccountId"
       WHERE f.status = 'DONE' AND f."liveCheck" = 'NOT_FOUND' AND f."liveCheckTries" >= ${LIVE_CHECK_MAX_TRIES}
         AND c.status = 'ACTIVE'`,
  ]);
  const why = (e: string | null) => (e?.trim() ? `: ${clip(e.trim(), 120)}` : "");
  const draft = (r: FailedRow, subjectKey: string, text: string, fixHref: string): IssueDraft => ({
    kind: "AUTOMATION_FAILED",
    agencyId: r.agencyId,
    clientAccountId: r.clientAccountId,
    subjectKey,
    message: withName(r.businessName, text),
    fixHref,
    adminOnlyFix: false,
  });
  return [
    ...runs.map((r) => ({
      kind: "AUTOMATION_FAILED",
      agencyId: r.agencyId,
      clientAccountId: r.clientAccountId,
      subjectKey: `run:${r.clientAccountId ?? "none"}:${r.automationId}`,
      message: withName(r.businessName, r.status === "TIMEOUT" ? `${r.name} timed out` : `${r.name} failed${why(r.error)}`),
      fixHref: `/automations/${encodeURIComponent(r.key)}`,
      adminOnlyFix: false,
    })),
    ...blogs.map((r) => draft(r, `publish:blog:${r.id}`, `Blog publish failed ("${clip(r.title, 60)}")${why(r.error)}`, toolPageHref(r.agencyId, "content"))),
    ...socials.map((r) =>
      draft(r, `publish:social:${r.id}`, `${serviceLabel(r.channel)} post failed ("${clip(r.title, 60)}")${why(r.error)}`, toolPageHref(r.agencyId, "content")),
    ),
    ...fixes.map((r) => draft(r, `seofix:${r.id}`, `SEO fix not live on ${clip(r.pageUrl, 80)}`, toolPageHref(r.agencyId, "seo-fixes"))),
  ];
}

// ── Client email ────────────────────────────────────────────────────────────

/** One draft per agency whose automatic client email the send gate would refuse (same rule: clientEmailStatus). */
export async function collectSenders(now: Date = new Date()): Promise<IssueDraft[]> {
  const agencies = await prisma.agency.findMany({ select: { id: true, replyToEmail: true, clientEmailStartsAt: true } });
  const states = await senderStatesForAgencies(agencies.map((a) => a.id));
  const out: IssueDraft[] = [];
  for (const a of agencies) {
    const s = states.get(a.id);
    const status = clientEmailStatus({
      senderReason: !s ? "no sender" : s.kind === "NONE" ? (s.reason ?? "no sender") : null,
      replyToEmail: a.replyToEmail,
      startsAt: a.clientEmailStartsAt,
      now,
    });
    if (status.state !== "OFF") continue;
    out.push({
      kind: "CLIENT_EMAIL_OFF",
      agencyId: a.id,
      clientAccountId: null,
      subjectKey: `sender:${a.id}`,
      message: `Client email is off: ${status.reason}`,
      fixHref: AGENCY_HREF(a.id),
      adminOnlyFix: false,
    });
  }
  return out;
}

// ── All of it ───────────────────────────────────────────────────────────────

export type CollectPart = "logins" | "analytics" | "automations" | "senders";

/** Subject-key prefixes each collector owns: a failed collector's open rows are left alone. */
export const PART_PREFIXES: Record<CollectPart, string[]> = {
  logins: ["login:ClientConnection:", "login:AgencyConnection:", "login:PlatformConnection:", "grey:"],
  analytics: ["analytics:", "stale:", "login:ClientAccount:", "login:Agency:"],
  automations: ["run:", "publish:", "seofix:"],
  senders: ["sender:"],
};

/** Which collector owns a subject key. */
export function partForSubject(subjectKey: string): CollectPart | null {
  for (const [part, prefixes] of Object.entries(PART_PREFIXES) as [CollectPart, string[]][]) {
    if (prefixes.some((p) => subjectKey.startsWith(p))) return part;
  }
  return null;
}

/**
 * Drafts from the chosen collectors (all by default), plus the subject prefixes
 * whose collector failed, so reconcile doesn't resolve rows it couldn't check.
 * A failed analytics read is itself a problem: health never reads all clear
 * because the store couldn't be read.
 */
export async function collectIssuesDetailed(
  now = new Date(),
  parts: CollectPart[] = ["logins", "analytics", "automations", "senders"],
): Promise<{ drafts: IssueDraft[]; failedPrefixes: string[] }> {
  const want = new Set(parts);
  const failedPrefixes: string[] = [];
  const guard = async (part: CollectPart, fn: () => Promise<IssueDraft[]>): Promise<IssueDraft[]> => {
    try {
      return await fn();
    } catch (err) {
      console.error(`[platform-health] ${part} collector failed:`, err instanceof Error ? err.message : err);
      failedPrefixes.push(...PART_PREFIXES[part]);
      if (part !== "analytics") return [];
      return [
        {
          kind: "ANALYTICS_FAILING",
          agencyId: null,
          clientAccountId: null,
          subjectKey: "analytics:store",
          message: `Analytics status can't be read: ${clip(err instanceof Error ? err.message : String(err), 120)}`,
          fixHref: null,
          adminOnlyFix: true,
        },
      ];
    }
  };

  // Analytics needs the login coverage, so logins run whenever analytics does.
  const ctx: { coverage: LoginCoverage | null } = { coverage: null };
  const loginsPart =
    want.has("logins") || want.has("analytics")
      ? guard("logins", async () => {
          const r = await collectLogins();
          ctx.coverage = r.coverage;
          return want.has("logins") ? r.drafts : [];
        })
      : Promise.resolve([]);
  const [logins, runs, senders] = await Promise.all([
    loginsPart,
    want.has("automations") ? guard("automations", () => collectAutomations(now)) : Promise.resolve([]),
    want.has("senders") ? guard("senders", () => collectSenders(now)) : Promise.resolve([]),
  ]);
  let analytics: IssueDraft[] = [];
  if (want.has("analytics")) {
    const coverage = ctx.coverage;
    if (coverage) analytics = await guard("analytics", () => collectAnalytics(coverage, now));
    else failedPrefixes.push(...PART_PREFIXES.analytics); // without logins, skips can't be placed
  }
  return { drafts: [...logins, ...analytics, ...runs, ...senders], failedPrefixes };
}

export async function collectIssues(): Promise<IssueDraft[]> {
  return (await collectIssuesDetailed()).drafts;
}
