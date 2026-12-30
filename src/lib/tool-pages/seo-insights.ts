// What the SEO Fixes Clients tab shows beyond the shared columns: fixes done per week, and per client the
// open fixes with the most to gain and what the done ones changed.
import { fixRowOf, type FixRow } from "@/lib/seo-autopilot/fix-actions";
import { addTo, emptyBuckets, type Bucket } from "./buckets";

const WEEKS = 12;
const DONE_DAYS = 180;
const TOP = 5;
const DAY = 86_400_000;

export type SeoClientInsight = {
  open: number;
  /** Open fixes, biggest expected gain first. */
  top: FixRow[];
  /** Done in the last 180 days, newest first. */
  done: FixRow[];
  doneCount: number;
  /** Search clicks in the 28 days after minus the 28 days before, over the measured fixes; null when none is measured. */
  clicks: number | null;
};
export type SeoInsights = { weeks: Bucket<"done">[]; byClient: Record<string, SeoClientInsight> };

/* eslint-disable @typescript-eslint/no-explicit-any */
type Reader = { seoFix: { findMany(args: any): Promise<any[]> } };
/* eslint-enable @typescript-eslint/no-explicit-any */

/** Just what `fixRowOf` reads: not the drafts and their history. */
const SELECT = {
  id: true, clientAccountId: true, type: true, status: true, pageUrlRaw: true, query: true, expectedGain: true,
  gainLabel: true, evidence: true, liveCheck: true, createdAt: true, doneAt: true, result: true,
} as const;

/** `db` is tenantDb(agencyId); `clients` are the agency's ACTIVE clients. */
export async function loadSeoInsights(db: Reader, clients: { id: string; businessName: string }[], now: Date): Promise<SeoInsights> {
  const weeks = emptyBuckets(now, WEEKS, 7, ["done"] as const);
  if (clients.length === 0) return { weeks, byClient: {} };
  const inIds = { clientAccountId: { in: clients.map((c) => c.id) } };
  const [open, done] = await Promise.all([
    db.seoFix.findMany({ where: { ...inIds, status: "OPEN" }, orderBy: [{ expectedGain: "desc" }, { createdAt: "desc" }], select: SELECT }),
    db.seoFix.findMany({
      where: { ...inIds, status: "DONE", doneAt: { gte: new Date(now.getTime() - DONE_DAYS * DAY) } },
      orderBy: { doneAt: "desc" },
      select: SELECT,
    }),
  ]);
  const byClient: Record<string, SeoClientInsight> = {};
  for (const c of clients) {
    const mineOpen = open.filter((f) => f.clientAccountId === c.id);
    const mineDone = done.filter((f) => f.clientAccountId === c.id).map((f) => fixRowOf(f, c.businessName));
    const measured = mineDone.flatMap((f) => (typeof f.result?.deltaClicks === "number" ? [f.result.deltaClicks] : []));
    byClient[c.id] = {
      open: mineOpen.length,
      top: mineOpen.slice(0, TOP).map((f) => fixRowOf(f, c.businessName)),
      done: mineDone.slice(0, TOP),
      doneCount: mineDone.length,
      clicks: measured.length ? measured.reduce((a, b) => a + b, 0) : null,
    };
  }
  for (const f of done) addTo(weeks, 7, f.doneAt, "done");
  return { weeks, byClient };
}
