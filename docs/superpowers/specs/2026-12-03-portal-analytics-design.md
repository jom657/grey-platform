# Portal analytics (agency portal) — design

Approved by Jom, 2026-12-03.

## Intent

Agency owners and staff (role AGENCY) see their own clients' analytics at `/portal`, in their own brand.
Bryce's first grey-label agency (Agency SEO) tests the platform with analytics first.

## Goals

- **Portal home:** a portfolio KPI strip for the agency (leads, calls, ad spend, search clicks, profile actions; current vs prior window) with a 7d / 30d / month-to-date toggle, and the client list extended with each client's headline numbers and per-source connection chips.
- **Client page:** an Analytics section with tabs Overview (KPIs + trends) · Search Console · GA4 · Google Ads · LSA · Business Profile, reusing the team's presentational source views (`src/components/analytics/source-views/*`).
- **Reports performance** on the client page reads the analytics store (`readTrends`) instead of the magnet DB.

## Non-goals / anti-goals

- No team-only widgets: health score, AI insight, funnel, snapshots, top movers, rank tracker, site health, backlinks, LLM visibility, Bing, Facebook Ads tab (not in scope for portal v1).
- HighLevel and CallRail: shown as "Not available yet", never fetched for the portal.
- Never "Magnet"/platform internals on screen. Never 0 for missing data ("—"), never a zero for a source that isn't connected ("Not connected").
- No edits to `src/lib/auth.ts`, `src/proxy.ts`, the preview banner or write guard, or the team console.

## Constraints (grey-label rules)

- Portal code reads the app DB only through `tenantDb(agencyId)`; the agency's `analyticsKey` and features come from a dedicated helper in `src/lib/platform/agency-info.ts` (Agency is platform-only).
- Analytics reads run on the tenant login (`withStore(storeAccessFor(clients, { team: false }))`) so row-level security backs the app check.
- `tool:analytics` checked server-side in the portal loader; without it the portal shows no analytics (home looks like today, no Analytics section).
- Every read starts from a client the agency owns (tenantDb); another agency's client id gives `notFound()`.
- Cache keys (none added) would include `agencyId`.

## Approaches

1. **Reuse source views, new portal loader (chosen).** A tenantDb-based `loadPortalStoreClients(agencyId, ids?)` maps rows to `StoreClient`; pages call existing `readKpis` / `readClientRows` / `readDetailed` / `readTrends`. Same numbers as the team pages, little new UI.
2. Reuse `AnalyticsOverviewView` wholesale with flags — rejected: it calls team server actions and bundles team-only widgets; risk of leaking internals.
3. New bespoke portal charts — rejected: duplicates the views and diverges from the team numbers.

## Design

- `src/lib/analytics-store/read.ts`: extract the row → `StoreClient` mapping (`toStoreClient`) so both loaders share it; select shape exported.
- `src/lib/platform/agency-info.ts`: `getAgencyAnalytics(agencyId) → { analyticsKey, enabled }`.
- `src/lib/portal/analytics.ts`: `loadPortalStoreClients`, `getPortalAnalyticsHome(agencyId, window)`, `getPortalClientAnalytics(agencyId, clientId, window)`; returns null when analytics is off or the store isn't configured.
- `src/lib/portal/reports.ts`: performance from `readTrends` on the tenant login; highlights stay (they're keyed on the legacy magnet id and fall away with it — not read from the magnet DB).
- Portal UI: `PortalKpiStrip`, client-list headline columns + source chips, `PortalAnalytics` (client component, tabs via `?source=`), window toggle via `?window=`.

## Tests

Two agencies: A sees only A's clients and KPIs; B asking for A's client id gets null; agency without `tool:analytics` gets null; disconnected source renders "Not connected"; tenant access is used (not the reader login).

## Left to the builder

Exact layout, labels, empty states, and which KPIs show on narrow screens.
