// After a team member marks a fix done: check the change is really on the page
// (daily, up to LIVE_CHECK_MAX_TRIES), then 34 days later compare GSC numbers
// before vs after. Results feed the Results tab — the evidence for auto-apply.
import { Prisma, type SeoFix } from "@prisma/client";
import prisma from "@/lib/prisma";
import { getBlogWpCreds } from "@/lib/blog/config";
import { readPage, type PageHead } from "./page-reader";
import { fetchPageMetrics, type PageMetrics } from "./gsc";
import { schemaTypes } from "./schema-audit";
import {
  LIVE_CHECK_MAX_TRIES,
  MEASURE_AFTER_DAYS,
  MEASURE_BEFORE_DAYS,
  MEASURE_DUE_DAYS,
  MEASURE_LAG_DAYS,
} from "./constants";

const DAY = 86_400_000;
const decode = (s: string) =>
  s
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;|&apos;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">");
const norm = (s: unknown) => (typeof s === "string" ? decode(s).replace(/\s+/g, " ").trim().toLowerCase() : "");

/** Pure: is the drafted change visible on the page? */
export function checkLive(fix: Pick<SeoFix, "type" | "draft" | "current">, head: PageHead): boolean {
  const d = (fix.draft ?? {}) as Record<string, unknown>;
  if (fix.type === "TITLE_META") {
    const title = norm(head.title);
    const meta = norm(head.metaDescription);
    const titleOk = [d.title, d.altTitle].some((t) => norm(t) && norm(t) === title);
    const metaOk = [d.metaDescription, d.altMetaDescription].some((m) => norm(m) && norm(m) === meta);
    return titleOk && metaOk;
  }
  if (fix.type === "SCHEMA") {
    const want = schemaTypes([d.jsonLd]);
    const have = new Set(schemaTypes(head.jsonLd));
    return want.length > 0 && want.some((t) => have.has(t));
  }
  if (fix.type === "REFRESH") {
    const before = ((fix.current ?? {}) as { contentHash?: string }).contentHash;
    return !!before && head.contentHash !== before;
  }
  return false;
}

export async function verifyDoneFix(fixId: string): Promise<void> {
  const fix = await prisma.seoFix.findUnique({ where: { id: fixId } });
  if (!fix || fix.status !== "DONE" || fix.type === "CHECK_INDEXING") return;
  if (fix.liveCheckTries >= LIVE_CHECK_MAX_TRIES) return;
  const cfg = await prisma.blogAutomationConfig.findUnique({
    where: { clientAccountId: fix.clientAccountId },
    select: { wpSiteUrl: true, wpUsername: true, wpAppPasswordEnc: true },
  });
  const r = await readPage(fix.pageUrlRaw, { wp: cfg ? getBlogWpCreds(cfg) : null });
  const tries = fix.liveCheckTries + 1;
  const liveCheck =
    r.status !== "ok" ? (tries >= LIVE_CHECK_MAX_TRIES ? "NOT_FOUND" : "PENDING") : checkLive(fix, r.head) ? "LIVE" : "NOT_FOUND";
  await prisma.seoFix.update({
    where: { id: fixId },
    data: { liveCheck, liveCheckTries: tries, liveCheckedAt: new Date() },
  });
  // Found live (or still not): the "SEO fix not live" problem follows now.
  void import("@/lib/platform-health/after-fix")
    .then((m) => m.reconcileAfterFix([`seofix:${fixId}`]))
    .catch(() => {});
}

const round = (n: number, d: number) => Math.round(n * 10 ** d) / 10 ** d;

export async function measureFix(fixId: string, now = new Date()): Promise<void> {
  const fix = await prisma.seoFix.findUnique({ where: { id: fixId } });
  if (!fix || fix.status !== "DONE" || !fix.doneAt || fix.result) return;
  const done = fix.doneAt.getTime();
  if (now.getTime() < done + MEASURE_DUE_DAYS * DAY) return;
  const client = await prisma.clientAccount.findUnique({ where: { id: fix.clientAccountId }, select: { magnetClientId: true } });
  if (!client?.magnetClientId) return;
  const query = fix.type === "TITLE_META" ? fix.query : null;
  const before: PageMetrics = await fetchPageMetrics(
    client.magnetClientId,
    fix.pageUrl,
    new Date(done - MEASURE_BEFORE_DAYS * DAY),
    fix.doneAt,
    query
  );
  const after: PageMetrics = await fetchPageMetrics(
    client.magnetClientId,
    fix.pageUrl,
    new Date(done + MEASURE_LAG_DAYS * DAY),
    new Date(done + (MEASURE_LAG_DAYS + MEASURE_AFTER_DAYS) * DAY),
    query
  );
  const result = {
    before,
    after,
    deltaClicks: after.clicks - before.clicks,
    deltaCtr: round(after.ctr - before.ctr, 4),
    deltaPosition: round(after.position - before.position, 1),
  };
  await prisma.seoFix.update({
    where: { id: fixId },
    data: { result: result as Prisma.InputJsonValue, measuredAt: now },
  });
}

/** Daily: live checks for recently done fixes, then measurements that are due. */
export async function tickSeoFixFollowups(now = new Date()): Promise<{ verified: number; measured: number }> {
  const toVerify = await prisma.seoFix.findMany({
    where: {
      status: "DONE",
      type: { not: "CHECK_INDEXING" },
      liveCheck: { in: ["PENDING", "NOT_FOUND"] },
      liveCheckTries: { lt: LIVE_CHECK_MAX_TRIES },
    },
    select: { id: true },
    take: 50,
  });
  for (const f of toVerify) await verifyDoneFix(f.id).catch((e) => console.error("[seo-autopilot] live check", f.id, e));

  const toMeasure = await prisma.seoFix.findMany({
    where: { status: "DONE", result: { equals: Prisma.DbNull }, doneAt: { lte: new Date(now.getTime() - MEASURE_DUE_DAYS * DAY) } },
    select: { id: true },
    take: 50,
  });
  for (const f of toMeasure) await measureFix(f.id, now).catch((e) => console.error("[seo-autopilot] measure", f.id, e));
  return { verified: toVerify.length, measured: toMeasure.length };
}
