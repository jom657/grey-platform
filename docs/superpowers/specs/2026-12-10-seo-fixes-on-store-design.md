# SEO Fixes and Content topics on the analytics store (short design)

Status: approved by Jom, 2026-12-10. Implements Task D1 of `docs/superpowers/plans/2026-12-01-grey-parity-and-scale.md` (spec `2026-12-01-grey-client-parity-design.md` §6.5).

## Intent

Every agency's clients get SEO Fixes, because it is one of the non-negotiable parity services. Today SEO Fixes does nothing for any client created on the platform. Its scan, scheduled runs and before/after numbers read Search Console from MagnetOS's "magnet" database through `magnetClientId`. The platform never uses that database, and platform clients have no `magnetClientId`. Content's topic ideas have the same problem. Once they read the platform's own analytics store, the agency portal can turn SEO scans back on: ruling R13 of the tool-pages plan refused them until now.

## Goals

- **Scan detection** in `src/lib/seo-autopilot/gsc.ts` reads `analytics_api.gsc_query_page_day`, keyed by the client's store `client_key` and its linked Search Console `source_id` (`loadStoreClients` / `StoreClient`). This covers top pages, CTR outliers and decaying pages. Thresholds, windows and maths stay the same.
- **Before/after page metrics** read the store too: the baseline when a fix is marked done (`src/actions/seo-fixes.ts` around line 178) and the follow-up reads (`followups.ts` around line 79).
- **Scheduled fan-out** (`fanout.ts` `autopilotClients`): every ACTIVE client with `tool:seo-fixes`, SEO Fixes enabled and a linked Search Console source. The `magnetClientId` filter and the magnet "client_status" read are dropped.
- **Content topics** (`src/lib/blog/topics.ts`: `fetchStrikingQueries`, `fetchAreaQueries`, `fetchQueryPositions`, and the caller in `context.ts`) read the store the same way.
- **The CTR curve** (`src/lib/magnet/ctr-curve.ts`) moves out of `src/lib/magnet/` into `src/lib/seo-autopilot/`. It is pure maths with no database.
- **Portal Run now for SEO scans comes back:**
  - Remove R13's refusal in `runPortalSeoScanNow`.
  - Set `canRunNow` from `portalMayRunNow`.
  - Use the normal order: refusals, then `takeAgencyRunNow`, then `startSeoScan`.
  - Refuse up front with "Search Console isn't linked for this client yet." when no Search Console source is linked.
  - Update `.claude/rules/agency-tool-pages.md` and `agency-portal-settings.md`.
- **Guard test:** a test fails if any file in `src/lib/seo-autopilot/**`, `src/lib/blog/topics.ts`, `src/lib/blog/context.ts` or `src/actions/seo-fixes.ts` imports `@/lib/magnet/*`.

## Non-goals

- Removing the rest of `src/lib/magnet/*`. That is other parity tasks.
- New detectors or changed thresholds.
- Fetching Search Console data. The nightly analytics fetch and backfill already fill the store.

## Constraints

- Reads go through the store reader's access path (`withStore` / `storeAccessFor`). Never raw cross-tenant SQL. (Built: every SEO / Content read covers one client and runs on the tenant login of the client's agency, `withTenantRead`.)
- One client's scan only reads its own `client_key`.
- No magnet database, ever (CLAUDE.md).
- A client with no store data yet gets "No Search Console data yet" (status `no-gsc`), not an error.
- Grey-label rules:
  - No sends are added.
  - Feature gates (`tool:seo-fixes`, `automation:seo-autopilot`) stay enforced server-side.
  - Tests use two agencies, and one agency's scan never reads another's `client_key`.

## Approaches

1. **Chosen: read the existing store table directly** with the same SQL shapes, ported to `gsc_query_page_day`. The table and its index were built for this, so no new data or migration is needed.
2. A new aggregate table per page and day. Faster at scale, but it is a migration plus a loader, and nothing shows it's needed yet.
3. Call the Search Console API live on each scan. It duplicates the fetcher, burns quota, and is slow.

## White label

- **Accounts:** none; the scan reads stored data only.
- **Sends:** none added.
- **Reaches the client:** no, the change is internal.
- **Tenant isolation:**
  - Reads are scoped to the client's own `client_key` through the store access path.
  - The portal scan keeps `requirePortalWrite`, then `tenantDb` ownership, then the features check.
- **Feature keys:** unchanged.
- **Data:** the store only, never the magnet database.

## Known limits

- **Decay ramp-up:** the store backfills 60 days of Search Console on link, so decay (REFRESH / Check indexing) is skipped until a client has about 6 months of history; the scan result says "Content refresh checks start once there are 6 months of Search Console data."

## Left to the builder

- **Exact SQL ports:** URL variant matching for `page_url` mirrors the old `variants` logic.
- **Source selection:** which linked Search Console source to use when a client has more than one. Use the active, non-released one, as the analytics page does.
- **Test fixtures:** the store test setup follows the existing `analytics-store` tests.
