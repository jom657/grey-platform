# Portal Analytics Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Agency owners/staff see their own clients' analytics (portfolio KPIs, per-client headlines, per-client source tabs) at `/portal`, in their brand.

**Architecture:** A tenantDb-based loader builds `StoreClient`s for the agency (shared mapper with `loadStoreClients`); portal libs call the existing store readers on the tenant login; portal pages render a KPI strip, an extended client list and a client Analytics section reusing the team's presentational source views. Reports performance moves from the magnet DB to `readTrends`.

**Tech Stack:** Next.js 16 server components, Prisma via `tenantDb`, analytics store (`src/lib/analytics-store/read.ts`), Jest.

**Spec:** `docs/superpowers/specs/2026-12-03-portal-analytics-design.md`

## Global Constraints

- Portal files (`src/app/(portal)/**`, `src/lib/portal/**`, `src/components/portal/**`) never import `@/lib/prisma`; app DB through `tenantDb(agencyId)`, Agency fields through `src/lib/platform/agency-info.ts`.
- Store reads only via `withStore(storeAccessFor(clients, { team: false }), …)`.
- `tool:analytics` (`ANALYTICS_FEATURE`) required, same rule as `loadStoreClients` (no HOUSE shortcut).
- Missing → "—", unconnected → "Not connected", HighLevel/CallRail → "Not available yet". No "Magnet" on screen.
- Don't edit `src/lib/auth.ts`, `src/proxy.ts`, `PreviewBanner`, `write-guard.ts`.

## Review Focus

- Agency B passes agency A's client id in the URL → `notFound()`, no store query (test in Task 2).
- Agency has no `tool:analytics` → no analytics, no store query (Task 2).
- Store env missing (`ANALYTICS_TENANT_URL` unset) → portal renders like today, no crash (Task 2).
- Client with no sources → home row shows "—" per metric, client page tabs show "Not connected" (Task 2 test on nulling).
- Archived (CANCELLED) clients → excluded from the portfolio KPIs but their page still opens (Task 2).

---

### Task 1: Shared StoreClient mapper + agency analytics helper

**Files:**
- Modify: `src/lib/analytics-store/read.ts` (extract `STORE_CLIENT_SELECT`, `toStoreClient(row, agencyKey)`; `loadStoreClients` uses them)
- Modify: `src/lib/platform/agency-info.ts` (add `getAgencyAnalytics`)

**Interfaces:**
- Produces: `STORE_CLIENT_SELECT` (Prisma select without `agency`), `toStoreClient(row: StoreClientRow, agencyKey: number): StoreClient`, `getAgencyAnalytics(agencyId): Promise<{ analyticsKey: number; enabled: boolean } | null>` (`enabled` = features include `tool:analytics`).

- [ ] Refactor, run existing `src/lib/analytics-store/__tests__` → PASS.

### Task 2: Portal analytics lib

**Files:**
- Create: `src/lib/portal/analytics.ts`
- Test: `src/lib/portal/__tests__/analytics.test.ts`

**Interfaces:**
- `parsePortalWindow(v?: string): "7d" | "30d" | "mtd"`
- `loadPortalStoreClients(agencyId, opts: { clientId?: string; activeOnly?: boolean }): Promise<StoreClient[] | null>` — null when analytics off / store unconfigured.
- `getPortalAnalyticsHome(agencyId, window) → { windowLabel, kpis: PortalKpis, rows: Map<clientId, PortalClientHeadline> } | null`; `PortalKpis` = `OverviewKpis` cells with `null` where no client has that source; headline = `{ leads, spend, sessions, gscClicks: number | null, links: PlatformLinks }` (null when the source isn't connected).
- `getPortalClientAnalytics(agencyId, clientId, window) → { windowLabel, links, kpis, detailed: DetailedAnalytics, trends: ClientTrends } | null`.

Tests (mock tenantDb, agency-info, store `withTenantRead`/readers): two agencies; B asking for A's client id → null and no `withStore` call; no `tool:analytics` → null; store unconfigured → null; access passed is `{ kind: "tenant", agencyKey }`; headline nulls for unconnected sources; `activeOnly` filters status ACTIVE.

### Task 3: Reports performance from the store

**Files:** Modify `src/lib/portal/reports.ts`, `src/lib/portal/__tests__/reports.test.ts`.
Performance uses `loadPortalStoreClients(agencyId, { clientId })` + `readTrends` on tenant login; metric shown when its source is connected (leads: LSA or GHL; calls: never until HighLevel; profile*: GBP; gsc*/position: GSC; sessions: GA; spend: Ads/FB). Highlights still from `approvedHighlights(magnetClientId)` (platform DB). Drop all `@/lib/magnet/*` imports. Tests updated.

### Task 4: Portal UI

**Files:**
- Create: `src/components/portal/PortalKpiStrip.tsx`, `src/components/portal/PortalWindowToggle.tsx`, `src/components/portal/PortalAnalytics.tsx` (client: tabs Overview/GSC/GA4/Google Ads/LSA/GBP via `?source=`, "Not connected" card, HighLevel/CallRail "Not available yet" note)
- Modify: `src/app/(portal)/portal/page.tsx`, `src/app/(portal)/portal/clients/[clientId]/page.tsx`

- [ ] `npx tsc --noEmit`, `npm run lint` (baseline 46), `npx jest`; browser check light + dark; commit.
