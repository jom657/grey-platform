# GSC Rankings Compare Table Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add a per-keyword rankings table to the Analytics Overview (single-client only) showing current position and change vs the prior period, split by desktop/mobile, sourced entirely from Google Search Console data we already store.

**Architecture:** A pure pivot/delta function (`rank-compare.ts`) converts flat `(query, device)` SQL rows into per-keyword rows with desktop/mobile cells. A new SQL query in `gscSection` feeds it, attaching `rankCompare` to the existing `GscSection`. The Overview already fetches `getDetailedOverview`, so the card renders off `detailedResult.gsc.rankCompare` with **no new server action**.

**Tech Stack:** TypeScript (strict), Postgres via `magnetQuery` (read-only magnet DB), React 19 / Next.js 16, Jest + ts-jest.

## Global Constraints

- **Read-only:** the magnet DB is never written to. Use `magnetQuery` only — never `magnetExecute`.
- **Single-client only:** `rankCompare` is `null` when `clientIds.length !== 1`, matching `strikingKeywords` / `keywordMovement` / `ctrOutliers`.
- **Delta sign:** `delta = positionPrior - position`. **Positive = moved up** (lower position number is better). This inversion is the top risk — it is unit-tested in Task 1.
- **Impressions floor:** `MIN_RANK_COMPARE_IMPRESSIONS = 10`, applied to `impressions + impressionsPrior` combined.
- **Row cap:** `MAX_RANK_COMPARE_ROWS = 25`, ranked by current-window impressions descending.
- **Devices:** GSC emits `DESKTOP` / `MOBILE` / `TABLET`. Match case-insensitively; surface desktop + mobile only; ignore tablet.
- **Cost:** $0. No new external API calls, no cron, no new database table.
- **UI honesty:** the card subtitle must state that this is an impression-weighted *average* position, not a live pinned rank, and that GSC lags ~2–3 days.
- **Path alias:** `@/*` → `src/*`. Test command: `npx jest`.

## File Structure

- **Create** `src/lib/magnet/rank-compare.ts` — pure pivot + delta logic. No DB, no I/O. One responsibility: flat rows → `RankCompareRow[]`.
- **Create** `src/lib/magnet/__tests__/rank-compare.test.ts` — unit tests for the above.
- **Modify** `src/lib/magnet/detailed-types.ts` — add `RankCompareCell`, `RankCompareRow`, `RankCompareFlatRow`; add `rankCompare` to `GscSection`.
- **Modify** `src/lib/magnet/detailed-queries.ts` — new SQL in `gscSection`, wire into `Promise.all`, map result, add `rankCompare: null` to `emptyGsc()`.
- **Create** `src/components/analytics/RankCompareCard.tsx` — the table UI.
- **Modify** `src/components/analytics/AnalyticsOverviewView.tsx` — render the card when `filteringByClient`.

---

### Task 1: Pure pivot + delta logic

**Files:**
- Create: `src/lib/magnet/rank-compare.ts`
- Modify: `src/lib/magnet/detailed-types.ts`
- Test: `src/lib/magnet/__tests__/rank-compare.test.ts`

**Interfaces:**
- Consumes: nothing (leaf module).
- Produces:
  - `RankCompareFlatRow`, `RankCompareCell`, `RankCompareRow` types (in `detailed-types.ts`)
  - `buildRankCompareRows(flat: RankCompareFlatRow[]): RankCompareRow[]` (in `rank-compare.ts`)
  - Constants `MIN_RANK_COMPARE_IMPRESSIONS = 10`, `MAX_RANK_COMPARE_ROWS = 25`

- [ ] **Step 1: Add the types**

Add to the end of `src/lib/magnet/detailed-types.ts`:

```ts
/** One (query, device) aggregate row straight out of SQL, before pivoting. */
export type RankCompareFlatRow = {
  query: string;
  /** Raw GSC device value, e.g. "DESKTOP" | "MOBILE" | "TABLET". */
  device: string;
  /** Current-window impressions (0 when the query had none this period). */
  impressions: number;
  /** Prior-window impressions (0 when the query had none last period). */
  impressionsPrior: number;
  /** Impression-weighted average position, current window. */
  position: number | null;
  /** Impression-weighted average position, prior window. */
  positionPrior: number | null;
};

/** One device's rank picture for a keyword. `delta` is positionPrior - position,
 *  so a POSITIVE delta means the keyword moved UP (lower position is better). */
export type RankCompareCell = {
  position: number | null;
  positionPrior: number | null;
  delta: number | null;
};

/** One keyword row: desktop + mobile cells plus current-window impressions. */
export type RankCompareRow = {
  keyword: string;
  impressions: number;
  desktop: RankCompareCell;
  mobile: RankCompareCell;
};
```

Then add this field to the `GscSection` type, directly after the `cannibalization` field:

```ts
  /** Per-keyword rank + change vs the prior window, split desktop/mobile.
   *  Single-client scope only: `null` = portfolio view; otherwise the rows. */
  rankCompare: RankCompareRow[] | null;
```

- [ ] **Step 2: Write the failing tests**

Create `src/lib/magnet/__tests__/rank-compare.test.ts`:

```ts
import { buildRankCompareRows } from "../rank-compare";
import type { RankCompareFlatRow } from "../detailed-types";

function flat(overrides: Partial<RankCompareFlatRow> = {}): RankCompareFlatRow {
  return {
    query: "plumber mesa az",
    device: "DESKTOP",
    impressions: 100,
    impressionsPrior: 100,
    position: 5,
    positionPrior: 5,
    ...overrides,
  };
}

describe("buildRankCompareRows", () => {
  it("reports a POSITIVE delta when the keyword moved up (position got smaller)", () => {
    const rows = buildRankCompareRows([
      flat({ position: 4, positionPrior: 10 }),
    ]);
    expect(rows[0].desktop.delta).toBe(6);
  });

  it("reports a NEGATIVE delta when the keyword dropped", () => {
    const rows = buildRankCompareRows([
      flat({ position: 10, positionPrior: 4 }),
    ]);
    expect(rows[0].desktop.delta).toBe(-6);
  });

  it("returns a null delta for a new keyword (no prior position)", () => {
    const rows = buildRankCompareRows([
      flat({ position: 8, positionPrior: null, impressionsPrior: 0 }),
    ]);
    expect(rows[0].desktop.delta).toBeNull();
    expect(rows[0].desktop.positionPrior).toBeNull();
  });

  it("returns a null delta for a lost keyword (no current position)", () => {
    const rows = buildRankCompareRows([
      flat({ position: null, positionPrior: 8, impressions: 0 }),
    ]);
    expect(rows[0].desktop.delta).toBeNull();
    expect(rows[0].desktop.position).toBeNull();
  });

  it("pivots desktop and mobile rows for the same query into one row", () => {
    const rows = buildRankCompareRows([
      flat({ device: "DESKTOP", position: 3, positionPrior: 5 }),
      flat({ device: "MOBILE", position: 7, positionPrior: 6 }),
    ]);
    expect(rows).toHaveLength(1);
    expect(rows[0].desktop.position).toBe(3);
    expect(rows[0].desktop.delta).toBe(2);
    expect(rows[0].mobile.position).toBe(7);
    expect(rows[0].mobile.delta).toBe(-1);
  });

  it("matches device values case-insensitively", () => {
    const rows = buildRankCompareRows([flat({ device: "mobile", position: 2 })]);
    expect(rows[0].mobile.position).toBe(2);
  });

  it("ignores tablet rows", () => {
    const rows = buildRankCompareRows([
      flat({ device: "DESKTOP", position: 3 }),
      flat({ device: "TABLET", position: 9 }),
    ]);
    expect(rows).toHaveLength(1);
    expect(rows[0].desktop.position).toBe(3);
    expect(rows[0].mobile.position).toBeNull();
  });

  it("leaves the mobile cell empty when the query has no mobile row", () => {
    const rows = buildRankCompareRows([flat({ device: "DESKTOP" })]);
    expect(rows[0].mobile).toEqual({
      position: null,
      positionPrior: null,
      delta: null,
    });
  });

  it("excludes queries below the combined impressions floor", () => {
    const rows = buildRankCompareRows([
      flat({ query: "loud", impressions: 50, impressionsPrior: 0 }),
      flat({ query: "quiet", impressions: 4, impressionsPrior: 5 }),
    ]);
    expect(rows.map((r) => r.keyword)).toEqual(["loud"]);
  });

  it("sums current impressions across devices and sorts by them descending", () => {
    const rows = buildRankCompareRows([
      flat({ query: "small", device: "DESKTOP", impressions: 30 }),
      flat({ query: "big", device: "DESKTOP", impressions: 40 }),
      flat({ query: "big", device: "MOBILE", impressions: 60 }),
    ]);
    expect(rows.map((r) => r.keyword)).toEqual(["big", "small"]);
    expect(rows[0].impressions).toBe(100);
  });

  it("caps the result at 25 rows", () => {
    const many = Array.from({ length: 40 }, (_, i) =>
      flat({ query: `kw-${i}`, impressions: i + 1 })
    );
    expect(buildRankCompareRows(many)).toHaveLength(25);
  });

  it("drops a query whose every cell is empty", () => {
    const rows = buildRankCompareRows([
      flat({ position: null, positionPrior: null }),
    ]);
    expect(rows).toEqual([]);
  });
});
```

- [ ] **Step 3: Run the tests to verify they fail**

Run: `npx jest src/lib/magnet/__tests__/rank-compare.test.ts`
Expected: FAIL — `Cannot find module '../rank-compare'`

- [ ] **Step 4: Write the implementation**

Create `src/lib/magnet/rank-compare.ts`:

```ts
import type {
  RankCompareCell,
  RankCompareFlatRow,
  RankCompareRow,
} from "./detailed-types";

/** A query must clear this many impressions (current + prior combined) on a
 *  device before it is worth showing — keeps one-off long-tail noise out. */
export const MIN_RANK_COMPARE_IMPRESSIONS = 10;

/** Most keywords the table will render, ranked by current-window impressions. */
export const MAX_RANK_COMPARE_ROWS = 25;

const EMPTY_CELL: RankCompareCell = {
  position: null,
  positionPrior: null,
  delta: null,
};

function toCell(row: RankCompareFlatRow): RankCompareCell {
  const { position, positionPrior } = row;
  return {
    position,
    positionPrior,
    // Inverted on purpose: GSC position counts down toward #1, so a drop in
    // the number is a rise in the rankings. Positive delta = moved up.
    delta:
      position != null && positionPrior != null ? positionPrior - position : null,
  };
}

function isEmpty(cell: RankCompareCell): boolean {
  return cell.position == null && cell.positionPrior == null;
}

/** Pivot flat (query, device) aggregates into one row per keyword carrying a
 *  desktop and a mobile cell. Applies the impressions floor, drops keywords
 *  with nothing to show, sorts by current impressions and caps the result. */
export function buildRankCompareRows(
  flat: RankCompareFlatRow[]
): RankCompareRow[] {
  const byKeyword = new Map<string, RankCompareRow>();

  for (const row of flat) {
    if (row.impressions + row.impressionsPrior < MIN_RANK_COMPARE_IMPRESSIONS) {
      continue;
    }
    const device = row.device.toLowerCase();
    if (device !== "desktop" && device !== "mobile") continue;

    const existing = byKeyword.get(row.query) ?? {
      keyword: row.query,
      impressions: 0,
      desktop: EMPTY_CELL,
      mobile: EMPTY_CELL,
    };

    byKeyword.set(row.query, {
      ...existing,
      impressions: existing.impressions + row.impressions,
      [device]: toCell(row),
    } as RankCompareRow);
  }

  return [...byKeyword.values()]
    .filter((r) => !(isEmpty(r.desktop) && isEmpty(r.mobile)))
    .sort((a, b) => b.impressions - a.impressions)
    .slice(0, MAX_RANK_COMPARE_ROWS);
}
```

- [ ] **Step 5: Run the tests to verify they pass**

Run: `npx jest src/lib/magnet/__tests__/rank-compare.test.ts`
Expected: PASS — 12 passed

- [ ] **Step 6: Type-check**

Run: `npx tsc --noEmit`
Expected: no output

- [ ] **Step 7: Commit**

```bash
git add src/lib/magnet/rank-compare.ts src/lib/magnet/__tests__/rank-compare.test.ts src/lib/magnet/detailed-types.ts
git commit -m "feat(analytics): pure pivot + delta logic for GSC rank compare"
```

---

### Task 2: SQL query + wire into gscSection

**Files:**
- Modify: `src/lib/magnet/detailed-queries.ts`

**Interfaces:**
- Consumes: `buildRankCompareRows` from `./rank-compare`; `RankCompareFlatRow` from `./detailed-types` (Task 1).
- Produces: `GscSection.rankCompare` populated (single-client) or `null` (portfolio). Consumed by Task 3.

- [ ] **Step 1: Add `rankCompare: null` to the empty section**

In `src/lib/magnet/detailed-queries.ts`, in `emptyGsc()`, add after `cannibalization: null,`:

```ts
    rankCompare: null,
```

- [ ] **Step 2: Add the import**

At the top of `src/lib/magnet/detailed-queries.ts`, add to the existing type import from `./detailed-types` the name `RankCompareFlatRow`, then add:

```ts
import { buildRankCompareRows } from "./rank-compare";
```

- [ ] **Step 3: Add the eligibility flag**

In `gscSection`, directly after the `cannibalEligible` line (~line 1165):

```ts
  // Rank compare — single-client only (same gate as striking distance).
  const rankCompareEligible = clientIds.length === 1;
```

- [ ] **Step 4: Add the query to the Promise.all**

In `gscSection`, add `rankCompareRows` as the last element of the destructured array and append this as the last entry of the `Promise.all([...])`:

```ts
      // Rank compare — per (query, device) current + prior impression-weighted
      // position. FULL OUTER JOIN so keywords present in only one period
      // (gained / lost) survive. The impressions floor, device filtering and
      // top-N slicing happen in TS via buildRankCompareRows; the SQL LIMIT is
      // just a guard against very large accounts.
      rankCompareEligible
        ? magnetQuery<AnyRow>(
            `WITH cur AS (
               SELECT query,
                      COALESCE(device, '(unknown)') AS device,
                      SUM(impressions) AS impressions,
                      CASE WHEN SUM(impressions) > 0
                           THEN SUM(position * impressions)::float / SUM(impressions)
                           ELSE NULL END AS position
                 FROM google_search_console
                WHERE id_client = ANY($1::int[])
                  AND date >= $2::date AND date < $3::date
                  AND query IS NOT NULL AND query <> ''
                GROUP BY query, COALESCE(device, '(unknown)')
             ),
             pri AS (
               SELECT query,
                      COALESCE(device, '(unknown)') AS device,
                      SUM(impressions) AS impressions,
                      CASE WHEN SUM(impressions) > 0
                           THEN SUM(position * impressions)::float / SUM(impressions)
                           ELSE NULL END AS position
                 FROM google_search_console
                WHERE id_client = ANY($1::int[])
                  AND date >= $4::date AND date < $5::date
                  AND query IS NOT NULL AND query <> ''
                GROUP BY query, COALESCE(device, '(unknown)')
             )
             SELECT query,
                    device,
                    COALESCE(cur.impressions, 0)::bigint AS impressions,
                    COALESCE(pri.impressions, 0)::bigint AS impressions_prior,
                    cur.position AS position,
                    pri.position AS position_prior
               FROM cur
               FULL OUTER JOIN pri USING (query, device)
              ORDER BY COALESCE(cur.impressions, 0) DESC
              LIMIT 2000`,
            [
              clientIds,
              win.currentStart,
              win.currentEnd,
              win.priorStart,
              win.priorEnd,
            ]
          )
        : Promise.resolve<AnyRow[]>([]),
```

- [ ] **Step 5: Map the rows in the return object**

In the object `gscSection` returns, add after the `cannibalization:` entry:

```ts
    rankCompare: rankCompareEligible
      ? buildRankCompareRows(
          rankCompareRows.map(
            (r): RankCompareFlatRow => ({
              query: str(r.query),
              device: str(r.device),
              impressions: num(r.impressions),
              impressionsPrior: num(r.impressions_prior),
              position: r.position == null ? null : num(r.position),
              positionPrior: r.position_prior == null ? null : num(r.position_prior),
            })
          )
        )
      : null,
```

- [ ] **Step 6: Type-check**

Run: `npx tsc --noEmit`
Expected: no output

- [ ] **Step 7: Verify the full test suite still passes**

Run: `npx jest`
Expected: all suites pass

- [ ] **Step 8: Commit**

```bash
git add src/lib/magnet/detailed-queries.ts
git commit -m "feat(analytics): query GSC rank compare rows per query and device"
```

---

### Task 3: RankCompareCard UI + mount on Overview

**Files:**
- Create: `src/components/analytics/RankCompareCard.tsx`
- Modify: `src/components/analytics/AnalyticsOverviewView.tsx`

**Interfaces:**
- Consumes: `RankCompareRow` / `RankCompareCell` from `@/lib/magnet/detailed-types`; `detailedResult.gsc.rankCompare` (Task 2).
- Produces: `<RankCompareCard rows={...} windowLabel={...} />`.

- [ ] **Step 1: Create the card**

Create `src/components/analytics/RankCompareCard.tsx`:

```tsx
"use client";

// Per-keyword rank + change vs the prior window, split desktop/mobile.
// Single-client only — the Overview gates the mount. Sourced from Search
// Console, so `position` is an impression-weighted AVERAGE, not a live
// pinned rank. The subtitle says so; do not drop that caveat.

import { TableCard, DataTable, Th, Td, fmtNum } from "./source-primitives";
import type { RankCompareCell, RankCompareRow } from "@/lib/magnet/detailed-types";

function posColor(pos: number | null): string {
  if (pos == null) return "var(--text-3, #64748b)";
  if (pos <= 3) return "var(--pos, #36d399)";
  if (pos <= 10) return "var(--warn, #fbbf24)";
  return "var(--neg, #f87171)";
}

/** Rank cell — average position to 1dp, colored by band. */
function RankValue({ cell }: { cell: RankCompareCell }) {
  if (cell.position == null) {
    return <span className="text-[12px] text-muted-foreground">—</span>;
  }
  return (
    <span
      className="inline-flex items-center rounded-full px-2 py-0.5 text-[11.5px] font-bold tabular-nums"
      style={{
        color: posColor(cell.position),
        background: `color-mix(in oklab, ${posColor(cell.position)} 16%, transparent)`,
      }}
    >
      {cell.position.toFixed(1)}
    </span>
  );
}

/** Change cell. delta > 0 means the keyword moved UP the rankings. */
function ChangeValue({ cell }: { cell: RankCompareCell }) {
  if (cell.position != null && cell.positionPrior == null) {
    return (
      <span className="text-[10px] font-bold tracking-wide text-emerald-400">
        NEW
      </span>
    );
  }
  if (cell.position == null && cell.positionPrior != null) {
    return (
      <span className="text-[10px] font-bold tracking-wide text-rose-400">
        LOST
      </span>
    );
  }
  if (cell.delta == null || Math.abs(cell.delta) < 0.05) {
    return <span className="text-[12px] text-muted-foreground">—</span>;
  }
  const up = cell.delta > 0;
  return (
    <span
      className="inline-flex items-center gap-0.5 text-[11.5px] font-semibold tabular-nums"
      style={{ color: up ? "var(--pos, #36d399)" : "var(--neg, #f87171)" }}
    >
      {Math.abs(cell.delta).toFixed(1)}
      <span aria-hidden="true">{up ? "▲" : "▼"}</span>
      <span className="sr-only">{up ? "positions up" : "positions down"}</span>
    </span>
  );
}

export function RankCompareCard({
  rows,
  windowLabel,
}: {
  rows: RankCompareRow[];
  windowLabel: string;
}) {
  return (
    <TableCard
      title="Keyword rankings"
      subtitle={`${windowLabel} vs prior period · average position from Search Console (impression-weighted), not a live pinned rank. GSC data lags ~2–3 days.`}
    >
      {rows.length === 0 ? (
        <div className="px-1 py-8 text-center text-sm text-muted-foreground">
          No Search Console keywords with enough impressions in this window.
        </div>
      ) : (
        <DataTable>
          <thead>
            <tr>
              <Th>Keyword</Th>
              <Th align="right">Desktop</Th>
              <Th align="right">Δ</Th>
              <Th align="right">Mobile</Th>
              <Th align="right">Δ</Th>
              <Th align="right">Impressions</Th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.keyword}>
                <Td>
                  <span style={{ color: "var(--text-0, currentColor)" }}>
                    {r.keyword}
                  </span>
                </Td>
                <Td align="right">
                  <RankValue cell={r.desktop} />
                </Td>
                <Td align="right">
                  <ChangeValue cell={r.desktop} />
                </Td>
                <Td align="right">
                  <RankValue cell={r.mobile} />
                </Td>
                <Td align="right">
                  <ChangeValue cell={r.mobile} />
                </Td>
                <Td align="right" mono>
                  {fmtNum(r.impressions)}
                </Td>
              </tr>
            ))}
          </tbody>
        </DataTable>
      )}
    </TableCard>
  );
}
```

- [ ] **Step 2: Import the card in the Overview**

In `src/components/analytics/AnalyticsOverviewView.tsx`, add to the imports:

```ts
import { RankCompareCard } from "./RankCompareCard";
```

- [ ] **Step 3: Render it on the Overview body**

In `AnalyticsOverviewView.tsx`, insert immediately after the closing `</div>` of the "Leads daily + Conversion funnel" grid (currently line 414) and before the `{/* By Source — 3×3 tile grid */}` section:

```tsx
          {/* Keyword rankings — single-client only; portfolio has no shared
              keyword set. rankCompare is null in portfolio view. */}
          {filteringByClient && detailedResult?.gsc.rankCompare && (
            <RankCompareCard
              rows={detailedResult.gsc.rankCompare}
              windowLabel={data.windowLabel}
            />
          )}
```

`filteringByClient` (line 114), `detailedResult` (line 159) and `data.windowLabel` (already passed to `LeadsDailyCard` on line 409) are all in scope at this point — no new state or props needed.

- [ ] **Step 4: Type-check**

Run: `npx tsc --noEmit`
Expected: no output

- [ ] **Step 5: Lint**

Run: `npm run lint`
Expected: no errors for the two touched files

- [ ] **Step 6: Verify in the browser**

The user runs `npm run dev` themselves. Ask them to open `/analytics`, pick a single client from the filter chip, and confirm:
- The "Keyword rankings" card appears below the Conversion Funnel.
- It is **absent** on "All clients" (portfolio view).
- Δ arrows read correctly: a keyword that improved (e.g. prior 10 → now 4) shows a **green ▲ 6.0**.
- Check both light and dark mode.

- [ ] **Step 7: Commit**

```bash
git add src/components/analytics/RankCompareCard.tsx src/components/analytics/AnalyticsOverviewView.tsx
git commit -m "feat(analytics): keyword rankings compare card on the Overview"
```

---

## Self-Review

**Spec coverage:**
- GSC-only source, $0, no cron/table → Task 2 (query only, no new table) ✅
- Single-client gating → Task 2 (`rankCompareEligible`) + Task 3 (`filteringByClient`) ✅
- FULL OUTER JOIN for gained/lost → Task 2 Step 4 ✅
- Impression-weighted position → Task 2 Step 4 SQL ✅
- Floor 10 / cap 25 → Task 1 constants, tested ✅
- Delta inversion + unit test → Task 1 Steps 2/4 ✅
- New/Lost chips → Task 3 `ChangeValue` ✅
- Window reuse (no new picker) → Task 3 uses `data.windowLabel`; SQL uses existing `win` ✅
- Position to 1dp signalling an average → Task 3 `toFixed(1)` ✅
- Caveat subtitle → Task 3 `subtitle` ✅
- Empty state → Task 3 `rows.length === 0` ✅
- Tablet ignored / empty mobile renders `–` not `0` → Task 1 tests + Task 3 `RankValue` ✅
- Out of scope (Local Pack, competitors, pinned keywords, date picker) → not implemented ✅

**Type consistency:** `RankCompareFlatRow` / `RankCompareCell` / `RankCompareRow` defined in Task 1, consumed with identical field names in Tasks 2 and 3. `buildRankCompareRows` signature matches its call site. `GscSection.rankCompare` is `RankCompareRow[] | null` in Task 1, set in Task 2, read in Task 3.

**Placeholders:** none — every code step carries complete code.
