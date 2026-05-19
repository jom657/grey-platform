# LSA Google API Integration — Design Spec

**Date:** 2026-05-19
**Branch target:** `staging`
**Status:** Approved (awaiting plan)

## Goal

Augment the existing **Local Service Ads** card on `/analytics` with a new KPI panel that pulls live data directly from Google's Local Services REST API (`localservices.googleapis.com/v1/accountReports:search`). The panel adds cost, call-volume, message-volume, review, and cost-per-lead metrics that aren't in the magnet DB, while leaving the existing lead-detail sub-cards (lead types, statuses, recent messages) untouched.

## Why

The magnet DB's `lsa_leads` / `lsa_leads_message` tables only capture per-lead detail. Headline marketing KPIs that LSA clients actually care about (Total Cost, Cost Per Lead, Phone Calls, Connected Calls, Missed Calls, Reviews) require the Local Services Account Reports API. Surfacing these alongside the existing per-lead breakdowns gives a complete LSA performance view in one card.

## Scope

### In scope

- New REST client for `localservices.googleapis.com/v1/accountReports:search` with OAuth2 token refresh and in-memory caching.
- New server action `getLsaKpis()` that fans out per LSA customer ID, aggregates, and returns the KPI payload.
- New client component `LsaKpiPanel` rendered at the top of the existing `LsaSection` card **only when the dashboard is filtered to a single client** (i.e. `/analytics?clientId=X`). On the all-clients view the panel is hidden — aggregating LSA spend across the entire portfolio in one API fan-out isn't requested and would multiply call volume.
- Panel owns its own date range (independent of the global window) and account selector (when the filtered client has multiple LSA IDs).
- Support multiple LSA customer IDs per client via comma-separated values in the existing `clients.lsa_customer_id` magnet-DB column. No schema migration.
- Hint text on the LSA Customer ID field in `ClientEditSheet` explaining the comma-separated format.
- New env vars under `GOOGLE_ADS_*` / `GOOGLE_LSA_*` namespace.

### Out of scope

- Writing any LSA data back into the magnet DB.
- Per-account labels / aliases (display raw customer IDs).
- Background sync, scheduled fetch, or persistent (DB) cache.
- Quota / usage dashboard.
- Re-fetch of the existing magnet-DB-driven LSA sub-cards using the new date range (those continue to follow the global window).

## Architecture

```
┌─────────────────────────────────────────────────────────────┐
│ LsaSection (existing card, src/components/analytics/        │
│             sections/LsaSection.tsx)                        │
│  ┌─────────────────────────────────────────────────────┐    │
│  │ LsaKpiPanel  (NEW)                                  │    │
│  │   Account: [All ▾]   From [..] To [..] [Filter][↻] │    │
│  │   ┌────┐┌────┐┌────┐┌────┐┌────┐┌────┐              │    │
│  │   │Chrg││Cost││Call││Conn││Miss││CPL │  + reviews  │    │
│  │   └────┘└────┘└────┘└────┘└────┘└────┘              │    │
│  └─────────────────────────────────────────────────────┘    │
│  ─────────────────────────────────────────                  │
│  Headline metrics  (existing, magnet DB)                    │
│  Daily leads       (existing)                               │
│  By type / status  (existing)                               │
│  Recent messages   (existing)                               │
└─────────────────────────────────────────────────────────────┘

LsaKpiPanel ──> getLsaKpis() server action ──> lib/lsa/api.ts ──> Google REST
                                                     ↑
                                                     └── 15-min in-memory cache
                                                     └── lib/lsa/oauth.ts (token refresh)
```

The KPI panel is structurally a peer of the existing sub-cards but renders **first** inside the same `AnalyticsCard`, so the section retains one visual identity.

## Data flow

1. `LsaSection` receives `customerIds: string[]` from upstream (parsed from comma-separated `clients.lsa_customer_id`).
2. `LsaSection` renders `<LsaKpiPanel customerIds={customerIds} />` above its existing sub-cards.
3. `LsaKpiPanel` mounts with default date range = last 30 days, mode = `"all"`. Calls `getLsaKpis({ customerIds, startDate, endDate, mode: "all" })` via `useTransition`.
4. Server action loops over `customerIds` (or filters to one when `mode !== "all"`), calls `fetchAccountReport(customerId, start, end)` for each. Cache hits return instantly; misses hit the Google API.
5. Returns `{ kpis: AggregatedKpis, perAccount: PerAccountReport[], errors: AccountError[] }`. Panel renders tiles; failed accounts surface as inline banners.
6. User changes date → clicks **Filter** → `useTransition` re-invokes action. User changes account dropdown → re-invokes immediately (no Filter click needed since it's a single field). User clicks ↻ → re-invokes with `bypassCache: true`.

## File layout

### New files

| Path | Purpose |
|---|---|
| `src/lib/lsa/oauth.ts` | Refreshes OAuth access token using `GOOGLE_ADS_CLIENT_ID`, `GOOGLE_ADS_CLIENT_SECRET`, `GOOGLE_ADS_REFRESH_TOKEN`. Module-level cached token, refreshed when within 5 min of expiry. Export: `getAccessToken(): Promise<string>`. |
| `src/lib/lsa/api.ts` | `fetchAccountReport(customerId, startDate, endDate, opts?)`. Builds the URL with `manager_customer_id:${env.GOOGLE_LSA_MANAGER_CUSTOMER_ID};customer_id:${customerId}` query, calls API with `Authorization: Bearer ...` + `developer-token: ${env.GOOGLE_ADS_DEVELOPER_TOKEN}` headers. 15-min `Map<string,{data,expiresAt}>` cache keyed by `${customerId}\|${startDate}\|${endDate}`. `opts.bypassCache` skips cache read but still writes the result. Optional `fetchDetailedLeads(customerId, startDate, endDate, leadType)` for the SMS message count. |
| `src/lib/lsa/types.ts` | Raw API types: `AccountReport`, `MoneyAmount`. Aggregated UI types: `LsaKpis`, `LsaPerAccountReport`, `LsaAccountError`. |
| `src/actions/lsa.ts` | Server action `getLsaKpis({ customerIds, startDate, endDate, mode, bypassCache? })`. Gated by `requireAdminOrManager()`. Returns `{ kpis, perAccount, errors, configured }`. When env vars are missing, returns `{ configured: false }`. |
| `src/components/analytics/sections/LsaKpiPanel.tsx` | Client component. State: `startDate`, `endDate`, `mode`, plus `data`, `loading`, `error`. Calls `getLsaKpis` via `useTransition`. Renders the panel UI defined in the [UX section](#ux). |

### Modified files

| Path | Change |
|---|---|
| `src/lib/magnet/queries.ts` | Around line 1011: replace `c.lsa_customer_id` single-string mapping with `splitCustomerIds(c.lsa_customer_id)` helper that splits on comma, trims, and filters empties. Pass the **flattened** array to `lsaSection()` for the existing magnet-DB queries (unchanged behavior — the SQL already accepts an `IN` list). Additionally, pass `customerIds` through to the `LsaSection` payload: when the dashboard is filtered to a single client (`magnetClientId` set), populate with that client's IDs; when on the all-clients view, populate with `[]` so the KPI panel renders nothing. |
| `src/lib/magnet/detailed-types.ts` | `LsaSection` type gains `customerIds: string[]`. |
| `src/components/analytics/sections/LsaSection.tsx` | Add `<LsaKpiPanel customerIds={data.customerIds} />` as the first child of the `AnalyticsCard`, above the existing `Subsection` for "Headline metrics". `LsaKpiPanel` internally checks `customerIds.length` — when called from the all-clients view (where upstream passes `customerIds: []` deliberately), the panel returns `null`. |
| `src/components/analytics/clients/ClientEditSheet.tsx` | Add hint text under the LSA Customer ID field: *"Multiple LSA accounts? Separate IDs with commas (e.g. `1705360921,1234567890`)."* |
| `CLAUDE.md` | Document the new env vars and the LSA API integration under the Analytics Module section. |

## KPI mapping

From a single `accountReports:search` response per customer:

| KPI tile | Source field |
|---|---|
| Charged Leads | `currentPeriodChargedLeads` |
| Total Cost | `currentPeriodTotalCost` (Money: `currencyCode` + `units` + `nanos`) |
| Phone Calls | `currentPeriodPhoneCalls` |
| Connected Calls | `currentPeriodConnectedCalls` |
| Missed Calls | `currentPeriodPhoneCalls - currentPeriodConnectedCalls` |
| Cost Per Lead | `currentPeriodTotalCost / currentPeriodChargedLeads` (computed; render `—` when chargedLeads = 0) |
| Total Reviews | `totalReview` |
| Avg Rating | `averageFiveStarRating` |

The API also returns `previousPeriod*` fields covering the same length as the requested range — used directly for delta arrows; no second API call needed.

**Messages tile** requires a second endpoint: `detailedLeadReports:search` filtered on `lead_type:SMS`, counting rows. Implemented as a best-effort second call inside `getLsaKpis` — if it fails or returns nothing, the tile renders `—` and the rest of the panel still works.

### Aggregation (`mode = "all"`)

- Numeric fields → sum.
- Monetary fields → sum, keep first non-null `currencyCode` (assumes a single client's accounts share currency — reasonable for Magnet's US-based clients).
- Cost Per Lead → recompute from aggregated cost / aggregated chargedLeads (not an average of per-account CPLs).
- Reviews → sum.
- Avg Rating → weighted average by `totalReview` per account.

## UX

```
┌──────────────────────────────────────────────────────────────────────┐
│ Account: [All accounts ▾]   From [📅 Apr 19] To [📅 May 19]  [Filter][↻]│
│                                                                      │
│  ┌────────┐ ┌────────┐ ┌────────┐ ┌────────┐ ┌────────┐ ┌────────┐   │
│  │Charged │ │ Total  │ │ Phone  │ │ Conn.  │ │ Missed │ │ Cost / │   │
│  │ Leads  │ │  Cost  │ │ Calls  │ │ Calls  │ │ Calls  │ │  Lead  │   │
│  │   42   │ │ $1,820 │ │   97   │ │   78   │ │   19   │ │  $43   │   │
│  │ ▲ +12% │ │ ▲ +8%  │ │ ▲ +20% │ │ ▼ -3%  │ │ ▲ +60% │ │ ▼ -4%  │   │
│  └────────┘ └────────┘ └────────┘ └────────┘ └────────┘ └────────┘   │
│                                                                      │
│  Reviews: 124   ⭐ 4.8                                               │
└──────────────────────────────────────────────────────────────────────┘
```

Components:
- **Account dropdown** — `select` element. Options: `"All accounts"` + each customer ID (rendered as `"#1705360921"`). When `customerIds.length === 1`, dropdown is hidden and panel runs in single-account mode.
- **Date pickers** — `<input type="date">` for From and To. Default: last 30 days (today - 30, today).
- **[Filter] button** — primary CTA. Triggers refetch with current date/account values. Disabled when `loading`.
- **[↻] button** — icon button. Triggers refetch with `bypassCache: true`.
- **Tiles** — reuse `MetricTile` from `src/components/analytics/primitives.tsx` for visual consistency with the rest of the section. Six tiles in a 6-column grid (sm:3, md:6).
- **Reviews row** — small text row below the tiles. `Reviews: <n>   ⭐ <rating>`.

States:
- **Loading** — six skeleton tiles + greyed-out reviews row. The Filter button shows a spinner.
- **Per-account error** — small inline banner above the tiles: *"Couldn't load account #1234567890. Other accounts shown."* with retry icon.
- **All accounts failed** — full-panel error state: *"Couldn't reach Google LSA API. [Retry]"*.
- **Not configured** — replaces the whole panel: *"LSA API not configured. Add `GOOGLE_ADS_*` env vars to enable."*

## Env vars (new)

```env
GOOGLE_ADS_CLIENT_ID="..."
GOOGLE_ADS_CLIENT_SECRET="..."
GOOGLE_ADS_REFRESH_TOKEN="..."           # must include adwords scope
GOOGLE_ADS_DEVELOPER_TOKEN="..."         # Google Ads developer token
GOOGLE_LSA_MANAGER_CUSTOMER_ID="6530692280"
```

The `oauth.ts` and `api.ts` modules check for these at first call. If any are missing, `getLsaKpis` returns `{ configured: false }` and `LsaKpiPanel` renders the "Not configured" state. Existing magnet-DB sub-cards continue to work either way — feature is fully degradable.

## Caching

- **In-memory `Map`** in `lib/lsa/api.ts`. Key: `${customerId}|${startDate}|${endDate}`. Value: `{ data: AccountReport, expiresAt: number }`. TTL: 15 min.
- **OAuth token cache** in `lib/lsa/oauth.ts`. Key: none (single module-level var). Refresh when `now > expiresAt - 5min`.
- **No eviction policy** — at projected scale (≤50 clients × ~3 accounts × ~5 distinct date ranges per session) the cache stays well under 1000 entries.
- **Bust cache** — Refresh button (↻) sends `bypassCache: true` to the action, which passes through to `fetchAccountReport`.

## Auth

`getLsaKpis` is gated by `requireAdminOrManager()` — matches the rest of the analytics module. The Project-scoped analytics tab (`ProjectAnalyticsTab`) doesn't get the new panel in this iteration (no project-level requirement was asked for); only the main `/analytics` route surfaces it.

## Error handling

- **Token refresh failure** — `getAccessToken()` throws; `fetchAccountReport` propagates; `getLsaKpis` catches per-account and returns the error in `errors[]`.
- **API HTTP errors** — `fetchAccountReport` reads `response.status` and throws with a typed `LsaApiError { code, message, customerId }`.
- **Empty results** — API may return `{ accountReports: [] }` when the customer ID is wrong or has no data. Treated as a zero-result success; tiles show `0`.
- **Currency mismatch in aggregation** — first non-null `currencyCode` wins; rare in practice.

## Testing

Manual verification only for this iteration (no automated tests in this codebase for analytics):

1. With a known client that has one LSA ID set, `/analytics?clientId=X` should show the new KPI panel with realistic values matching what's visible in the Magnet Marketing reporting dashboard.
2. Switching the account dropdown should refetch (visible loading state).
3. Changing date range + clicking Filter should refetch.
4. ↻ should refetch ignoring cache; consecutive Filter clicks within 15 min should hit cache (no network call — verify in browser devtools or by adding a temp console.log).
5. Add a second LSA customer ID via the Clients admin sheet (comma-separated). Confirm the dropdown now shows both accounts and "All accounts" aggregates correctly.
6. Remove all `GOOGLE_ADS_*` env vars locally; panel should render the "Not configured" state and the existing magnet-DB sub-cards should still work.
7. Verify in both light and dark modes per the project's design quality bar.
8. `npx tsc --noEmit` + `npm run lint` pass.

## Open questions / risks

- **`accountReports:search` response shape** is documented but I haven't hit it from this codebase before. The first implementation pass will need to log a raw response to confirm field names match the spec. If Google uses camelCase vs snake_case differently than expected, types in `lib/lsa/types.ts` get a quick fix-up.
- **Messages endpoint** — the spec assumes `detailedLeadReports:search` is the right call for SMS counts. If it's not, the Messages tile gracefully degrades to `—`; no blocker.
- **Multi-instance deploys** — current architecture is single-Railway-instance. In-memory cache works fine. If MagnetOS ever runs replicas, cache becomes per-replica (each replica's first request misses). Acceptable for now; documented in `CLAUDE.md` along with the existing single-instance caveats for the scheduler.
