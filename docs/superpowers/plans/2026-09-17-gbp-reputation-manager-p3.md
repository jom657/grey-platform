# GBP Reputation Manager — Phase 3 (Reputation Reporting) Plan

> REQUIRED SUB-SKILL: superpowers:executing-plans. Checkbox steps.

**Goal:** A per-client reputation report — the ROI proof — computed from the persisted `GbpReviewRecord`s: avg rating + trend, review volume + trend, response rate + trend, median reply turnaround, star distribution, and volume-over-time. Surfaced as a **Reports** tab in the client detail.

**Architecture:** All metrics derive from the `GbpReviewRecord[]` already loaded in the detail view — no new query or server action. A pure `buildGbpReport(records, windowDays)` does the math (fully unit-testable); a `ReportTab` renders it with a window toggle. Deltas compare the current window to the equal-length prior window.

**Tech:** TS strict, React 19, Jest, Tailwind v4. No chart lib — lightweight CSS/SVG bars.

**Spec:** `docs/superpowers/specs/2026-09-17-gbp-reputation-manager-design.md`. **Depends on:** P1+P2.

## Global Constraints
- Branch `feat/gbp-reputation-manager`. Commit per task, trailer `Co-Authored-By: Claude Opus 4.8 <noreply@anthropic.com>`. No push/merge without asking.
- Pure report logic in a lib module; client component only renders.

---

## Task 1: `buildGbpReport` (pure)

**Files:** `src/lib/gbp/report.ts`, `src/lib/gbp/__tests__/report.test.ts`.

**Interfaces:**
- Produces:
```ts
type GbpReport = {
  windowDays: number;
  avgRating: number; avgRatingPrior: number;
  volume: number; volumePrior: number;
  responseRate: number; responseRatePrior: number; // 0..100, replied/total in window
  medianTurnaroundHours: number | null;            // reviewCreateTime → postedAt, current window
  starDistribution: Record<1|2|3|4|5, number>;     // counts in current window
  volumeSeries: { label: string; count: number }[]; // buckets across the window
};
function buildGbpReport(records: GbpReviewRecord[], windowDays: number, now?: Date): GbpReport;
```

- [ ] **Step 1: Failing tests** — cover: avg over current window only; prior-window split; response rate = POSTED/total in window; median turnaround from a small set; star distribution counts; empty → zeros/null.

```ts
import { buildGbpReport } from "@/lib/gbp/report";
const NOW = new Date("2026-09-30T00:00:00Z");
const mk = (o: Partial<any>) => ({ starRating: 5, replyState: "NONE", reviewCreateTime: new Date("2026-09-20"), postedAt: null, ...o } as any);
it("splits current vs prior window and averages current only", () => {
  const recs = [mk({ starRating: 4, reviewCreateTime: new Date("2026-09-20") }), mk({ starRating: 2, reviewCreateTime: new Date("2026-08-20") })];
  const r = buildGbpReport(recs, 30, NOW);
  expect(r.volume).toBe(1); expect(r.avgRating).toBe(4); expect(r.volumePrior).toBe(1); expect(r.avgRatingPrior).toBe(2);
});
it("computes response rate over the current window", () => {
  const recs = [mk({ replyState: "POSTED" }), mk({ replyState: "NONE" })];
  expect(buildGbpReport(recs, 30, NOW).responseRate).toBe(50);
});
it("median turnaround in hours", () => {
  const recs = [mk({ replyState: "POSTED", reviewCreateTime: new Date("2026-09-20T00:00:00Z"), postedAt: new Date("2026-09-20T04:00:00Z") })];
  expect(buildGbpReport(recs, 30, NOW).medianTurnaroundHours).toBe(4);
});
it("empty → zeros and null turnaround", () => {
  const r = buildGbpReport([], 30, NOW);
  expect(r.volume).toBe(0); expect(r.avgRating).toBe(0); expect(r.medianTurnaroundHours).toBeNull();
});
```

- [ ] **Step 2: Run → FAIL.**
- [ ] **Step 3: Implement `report.ts`.** Window = `[now - windowDays, now)`; prior = `[now - 2*windowDays, now - windowDays)`. Bucket `volumeSeries` into ~8 even buckets across the window (label = short date). Turnaround only for POSTED with both timestamps; median of sorted hours. Guard divide-by-zero.
- [ ] **Step 4: Run → PASS.** `npx tsc --noEmit`. Commit.

---

## Task 2: `ReportTab` + wire the 4th tab

**Files:** `src/components/tools/gbp/GbpManagerView.tsx` (add `ReportTab`, add tab entry + `BarChart3` icon; type `Tab` gains `"report"`).

**Interfaces:** consumes `records: GbpReviewRecord[]` (already in detail state) + `buildGbpReport`.

- [ ] **Step 1:** Extend `Tab` union with `"report"`; add `["report","Report",BarChart3]` to the tabs list; render `{tab === "report" && <ReportTab records={records} />}`.
- [ ] **Step 2: `ReportTab`** — a window toggle (30d / 90d / All → All uses a large windowDays like 3650), then:
  - **StatTiles** row: Avg rating, Reviews, Response rate, Median turnaround — each with a small delta pill vs prior (reuse the delta styling; turnaround shows "—" when null).
  - **Star distribution**: five rows (5★→1★) with a proportional bar (emerald→amber→rose by rating) + count.
  - **Volume over time**: `volumeSeries` as simple vertical bars with labels.
  - Uses the app card chrome (`rounded-2xl border-border/60 bg-card/40`, section headers with emerald eyebrow). Empty state when `records.length === 0`.
- [ ] **Step 3:** `npx tsc --noEmit && npx eslint <file>`. Browser-check (user). Commit.

---

## Task 3: Finalize
- [ ] Full `npx jest && npx tsc --noEmit`. Commit any stragglers.
- [ ] Update memory: P3 shipped; P4 (portal) remains.

## Self-review
- Report math is pure + tested (deltas, response rate, turnaround, windowing, empty).
- No new query/action — reuses loaded records; window/prior both come from the full record set.
- Deferred: portfolio-level roll-up across clients (landing summary) and client-portal exposure (P4).
