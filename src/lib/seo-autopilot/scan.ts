// One SEO Autopilot scan for one client: detect (plain code), pick the top N,
// store Check-indexing fixes directly, then one sidecar run drafts the rest
// through seo_fix_run_context / seo_fix_submit. Never throws.
import type { Prisma, SeoFixType, SeoScanTrigger } from "@prisma/client";
import prisma from "@/lib/prisma";
import { runClientOnce } from "@/lib/automations/scheduler";
import { getBlogWpCreds } from "@/lib/blog/config";
import { readServiceList } from "@/lib/clients/service-list";
import { parseServiceArea, stateFromAddress } from "@/lib/photos/service-area";
import { fetchCtrOutlierPages, fetchDecayPages, fetchTopPages } from "./gsc";
import { loadGscScope } from "./gsc-store";
import { readPage, type PageRead } from "./page-reader";
import { auditSchema, schemaTypes } from "./schema-audit";
import { selectCandidates, isSuppressed, type Candidate, type ExistingFix } from "./select";
import { classifyPage, normalizePageUrl } from "./urls";
import { checkAutopilotRunAllowed } from "./limits";
import { gainLabelFor } from "./instructions";
import { DECAY_RAMP_UP_NOTE, DEFAULT_CAP, MAX_PAGE_READS, NO_SERVICES_MESSAGE, OPEN_LIMIT, SCAN_STALE_MS, SEO_AUTOPILOT_KEY } from "./constants";

export const ALL_FIX_TYPES: SeoFixType[] = ["TITLE_META", "SCHEMA", "REFRESH"];

export type ScanOutcome = {
  ok: boolean;
  status: "drafted" | "nothing-new" | "paused" | "no-gsc" | "no-services" | "cap-reached" | "failed";
  message: string;
  added: number;
};

type ScanParams = {
  /** Set by startSeoScan, which creates the RUNNING row before returning. */
  scanId?: string;
  clientAccountId: string;
  trigger: SeoScanTrigger;
  types?: SeoFixType[];
  userId?: string;
  automationId: string;
  skillId: string;
  skillName: string;
};

const json = (v: unknown) => v as Prisma.InputJsonValue;

/** Scans still RUNNING past the stale window died without updating their row. */
export async function sweepStaleScans(now = new Date()) {
  await prisma.seoScan.updateMany({
    where: { status: "RUNNING", startedAt: { lt: new Date(now.getTime() - SCAN_STALE_MS) } },
    data: { status: "FAILED", message: "Timed out", finishedAt: now },
  });
}

export async function runSeoScan(p: ScanParams): Promise<ScanOutcome> {
  const now = new Date();
  const types = p.types?.length ? p.types : ALL_FIX_TYPES;
  // Every scan has a row from the start (Scan now creates it before returning),
  // so every outcome — paused, no GSC data, failed — shows on the client's row.
  const scan = p.scanId
    ? { id: p.scanId }
    : await prisma.seoScan.create({
        data: { clientAccountId: p.clientAccountId, kind: "SCAN", trigger: p.trigger, types, status: "RUNNING", createdById: p.userId ?? null },
      });
  const finish = async (status: "DONE" | "FAILED", message: string) =>
    prisma.seoScan.update({ where: { id: scan.id }, data: { status, message, finishedAt: new Date() } });
  const end = async (o: ScanOutcome, status: "DONE" | "FAILED" = o.ok ? "DONE" : "FAILED"): Promise<ScanOutcome> => {
    try {
      await finish(status, o.message);
    } catch {
      /* row gone; nothing to update */
    }
    return o;
  };

  const client = await prisma.clientAccount.findUnique({
    where: { id: p.clientAccountId },
    select: {
      businessName: true,
      serviceArea: true,
      address: true,
      brain: true,
      aiContext: true,
      blogConfig: { select: { wpSiteUrl: true, wpUsername: true, wpAppPasswordEnc: true } },
    },
  });
  if (!client) return end({ ok: false, status: "failed", message: "Client not found.", added: 0 });
  const scope = await loadGscScope(p.clientAccountId);
  if (!scope) return end({ ok: true, status: "no-gsc", message: "Search Console isn't linked for this client yet.", added: 0 });

  const open = await prisma.seoFix.count({ where: { clientAccountId: p.clientAccountId, status: "OPEN" } });
  if (p.trigger === "WEEKLY" && open >= OPEN_LIMIT) {
    return end({ ok: true, status: "paused", message: `Paused: ${open} open`, added: 0 });
  }

  // Decay skipped for too little Search Console history: every DONE result says so.
  let decayShortHistory = false;
  const withNote = (m: string) => (decayShortHistory ? `${m} ${DECAY_RAMP_UP_NOTE}` : m);

  try {
    const topPages = await fetchTopPages(scope, undefined, now);
    if (topPages.length === 0) return end({ ok: true, status: "no-gsc", message: "No Search Console data yet", added: 0 });
    const config = await prisma.seoFixConfig.findUnique({ where: { clientAccountId: p.clientAccountId } });
    const cap = config?.cap ?? DEFAULT_CAP;
    const services = readServiceList(client);
    const cities = parseServiceArea(client.serviceArea, stateFromAddress(client.address)).map((c) => c.city);
    const wp = client.blogConfig ? getBlogWpCreds(client.blogConfig) : null;
    const existing: ExistingFix[] = await prisma.seoFix.findMany({
      where: { clientAccountId: p.clientAccountId },
      select: { pageUrl: true, type: true, status: true, doneAt: true, updatedAt: true },
    });

    let reads = 0;
    let unreadable = 0;
    const read = async (url: string): Promise<PageRead | null> => {
      if (reads >= MAX_PAGE_READS) return null;
      reads++;
      const r = await readPage(url, { wp });
      if (r.status === "blocked" || (r.status === "error" && r.httpStatus == null)) unreadable++;
      return r;
    };
    const candidates: Candidate[] = [];
    const perType = Math.max(cap, 1);

    if (types.includes("TITLE_META")) {
      let n = 0;
      for (const page of await fetchCtrOutlierPages(scope, now)) {
        if (n >= perType) break;
        if (isSuppressed(existing, "TITLE_META", page.pageUrl, now)) continue;
        const r = await read(page.pageUrlRaw);
        if (!r || r.status !== "ok") continue;
        n++;
        candidates.push({
          key: `TITLE_META:${page.pageUrl}`,
          type: "TITLE_META",
          pageUrl: page.pageUrl,
          pageUrlRaw: page.pageUrlRaw,
          query: page.topQuery,
          expectedGain: page.clickUpside,
          gainLabel: `+${page.clickUpside} clicks/mo est.`,
          evidence: { windowDays: 28, queries: page.queries.slice(0, 5) },
          current: { title: r.head.title, metaDescription: r.head.metaDescription },
          plugin: r.head.plugin,
          pageKind: classifyPage(page.pageUrlRaw, { services, cities }),
        });
      }
    }

    if (types.includes("REFRESH")) {
      let n = 0;
      const decay = await fetchDecayPages(scope, now);
      decayShortHistory = decay.shortHistory;
      for (const page of decay.pages) {
        if (n >= perType) break;
        const lost = page.clicksPrior - page.clicksNow;
        const evidence = {
          clicksNow: page.clicksNow,
          clicksPrior: page.clicksPrior,
          dropPct: Math.round(page.dropPct * 100),
          noYearAgoData: page.noYearAgoData,
          lostQueries: page.lostQueries,
        };
        const indexing = (reason: string): Candidate => ({
          key: `CHECK_INDEXING:${page.pageUrl}`,
          type: "CHECK_INDEXING",
          pageUrl: page.pageUrl,
          pageUrlRaw: page.pageUrlRaw,
          query: null,
          expectedGain: lost,
          gainLabel: gainLabelFor("CHECK_INDEXING", null, evidence),
          evidence: { ...evidence, reason },
          current: {},
          plugin: null,
          pageKind: "other",
        });
        if (isSuppressed(existing, "REFRESH", page.pageUrl, now) && isSuppressed(existing, "CHECK_INDEXING", page.pageUrl, now)) continue;
        const r = await read(page.pageUrlRaw);
        if (!r || r.status === "blocked") continue;
        // A WordPress-fallback read has the SEO plugin's head, not the public page:
        // not enough to judge decay or hash the content.
        if (r.status === "ok" && r.source === "wp") {
          unreadable++;
          continue;
        }
        if (r.status === "error") {
          if (r.httpStatus == null) continue;
          n++;
          candidates.push(indexing(`The page returns HTTP ${r.httpStatus}.`));
          continue;
        }
        let canonical: string | null = null;
        try {
          canonical = r.head.canonical ? normalizePageUrl(new URL(r.head.canonical, page.pageUrlRaw).toString()) : null;
        } catch {
          canonical = null; // junk canonical: ignore it
        }
        if (r.head.noindex) {
          n++;
          candidates.push(indexing("The page is set to noindex."));
          continue;
        }
        if (canonical && canonical !== page.pageUrl) {
          n++;
          candidates.push(indexing(`The page's canonical points to ${canonical}.`));
          continue;
        }
        n++;
        candidates.push({
          key: `REFRESH:${page.pageUrl}`,
          type: "REFRESH",
          pageUrl: page.pageUrl,
          pageUrlRaw: page.pageUrlRaw,
          query: page.lostQueries[0]?.query ?? null,
          expectedGain: lost,
          gainLabel: gainLabelFor("REFRESH", null, evidence),
          evidence,
          current: { title: r.head.title, contentHash: r.head.contentHash },
          plugin: r.head.plugin,
          pageKind: classifyPage(page.pageUrlRaw, { services, cities }),
          pageText: r.head.text,
        });
      }
    }

    if (types.includes("SCHEMA")) {
      let n = 0;
      const pages = topPages
        .map((pg) => ({ ...pg, kind: classifyPage(pg.pageUrlRaw, { services, cities }) }))
        .filter((pg) => pg.kind !== "other" && !isSuppressed(existing, "SCHEMA", pg.pageUrl, now));
      for (const page of pages) {
        if (n >= perType) break;
        const r = await read(page.pageUrlRaw);
        if (!r || r.status !== "ok") continue;
        // Theme-added schema isn't in a WordPress-fallback head: never judge schema from it.
        if (r.source === "wp") {
          unreadable++;
          continue;
        }
        const gap = auditSchema({ pageUrl: page.pageUrl, kind: page.kind, head: r.head });
        if (!gap) continue;
        n++;
        candidates.push({
          key: `SCHEMA:${page.pageUrl}`,
          type: "SCHEMA",
          pageUrl: page.pageUrl,
          pageUrlRaw: page.pageUrlRaw,
          query: null,
          expectedGain: Math.round(page.impressions / 100),
          gainLabel: gainLabelFor("SCHEMA", null, { impressions90d: page.impressions }),
          evidence: { missing: gap.missing, invalid: gap.invalid, impressions90d: page.impressions },
          current: { types: schemaTypes(r.head.jsonLd), jsonLd: r.head.jsonLd },
          plugin: r.head.plugin,
          pageKind: page.kind,
        });
      }
    }

    const selected = selectCandidates(candidates, existing, { cap, now });
    await prisma.seoFixConfig.upsert({
      where: { clientAccountId: p.clientAccountId },
      create: { clientAccountId: p.clientAccountId, lastScanAt: now, unreadablePages: unreadable },
      update: { lastScanAt: now, unreadablePages: unreadable },
    });
    if (selected.length === 0) {
      const message = withNote("No new fixes");
      await finish("DONE", message);
      return { ok: true, status: "nothing-new", message, added: 0 };
    }

    const indexingFixes = selected.filter((c) => c.type === "CHECK_INDEXING");
    if (indexingFixes.length) {
      await prisma.seoFix.createMany({
        skipDuplicates: true,
        data: indexingFixes.map((c) => ({
          clientAccountId: p.clientAccountId,
          scanId: scan.id,
          type: c.type,
          pageUrl: c.pageUrl,
          pageUrlRaw: c.pageUrlRaw,
          query: c.query,
          evidence: json(c.evidence),
          current: json(c.current),
          draft: json({}),
          expectedGain: c.expectedGain,
          gainLabel: c.gainLabel,
          plugin: c.plugin,
        })),
      });
    }
    const toDraft = selected.filter((c) => c.type !== "CHECK_INDEXING");
    if (toDraft.length === 0) {
      const message = withNote(`${indexingFixes.length} fixes`);
      await finish("DONE", message);
      return { ok: true, status: "drafted", message, added: indexingFixes.length };
    }

    if (services.length === 0) {
      const message = NO_SERVICES_MESSAGE;
      await finish("FAILED", message);
      return { ok: false, status: "no-services", message, added: indexingFixes.length };
    }
    const allowed = await checkAutopilotRunAllowed(now);
    if (!allowed.ok) {
      await finish("FAILED", allowed.reason);
      return { ok: false, status: "cap-reached", message: allowed.reason, added: indexingFixes.length };
    }

    await prisma.seoScan.update({ where: { id: scan.id }, data: { candidates: json(toDraft), ranAgent: true } });
    const run = await runClientOnce({
      skillId: p.skillId,
      skillName: p.skillName,
      baseInput: { scanId: scan.id },
      clientAccountId: p.clientAccountId,
      clientName: client.businessName,
      automationId: p.automationId,
    });
    const after = await prisma.seoScan.findUnique({ where: { id: scan.id }, select: { status: true, message: true } });
    if (after?.status !== "DONE") {
      await finish("FAILED", run.summary || "The draft run didn't submit any fixes");
      return { ok: false, status: "failed", message: run.summary, added: indexingFixes.length };
    }
    const added = await prisma.seoFix.count({ where: { scanId: scan.id } });
    // seo_fix_submit wrote the row's message; add the ramp-up note to it.
    if (decayShortHistory) {
      await prisma.seoScan.update({ where: { id: scan.id }, data: { message: withNote(after.message ?? `${added} fixes`) } });
    }
    return { ok: true, status: "drafted", message: withNote(`${added} fixes`), added };
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    try {
      await finish("FAILED", message);
    } catch {
      /* row gone; nothing to update */
    }
    return { ok: false, status: "failed", message, added: 0 };
  }
}

/** Scan now: start in the background, one scan per client at a time. */
export async function startSeoScan(params: {
  clientAccountId: string;
  trigger: SeoScanTrigger;
  types?: SeoFixType[];
  userId?: string;
}): Promise<{ ok: boolean; message: string }> {
  const automation = await prisma.automation.findUnique({
    where: { key: SEO_AUTOPILOT_KEY },
    select: { id: true, skillId: true, skill: { select: { name: true } } },
  });
  if (!automation) return { ok: false, message: "The SEO Autopilot automation isn't set up yet." };
  await sweepStaleScans();
  const running = await prisma.seoScan.findFirst({
    where: {
      clientAccountId: params.clientAccountId,
      kind: "SCAN",
      status: "RUNNING",
      startedAt: { gte: new Date(Date.now() - SCAN_STALE_MS) },
    },
    select: { id: true },
  });
  if (running) return { ok: false, message: "A scan is already running for this client." };
  const scan = await prisma.seoScan.create({
    data: {
      clientAccountId: params.clientAccountId,
      kind: "SCAN",
      trigger: params.trigger,
      types: params.types?.length ? params.types : ALL_FIX_TYPES,
      status: "RUNNING",
      createdById: params.userId ?? null,
    },
  });
  void runSeoScan({ ...params, scanId: scan.id, automationId: automation.id, skillId: automation.skillId, skillName: automation.skill.name }).catch((e) =>
    console.error("[seo-autopilot] background scan failed", params.clientAccountId, e)
  );
  return { ok: true, message: "Scan started. It can take a few minutes; this page updates when it's done." };
}
