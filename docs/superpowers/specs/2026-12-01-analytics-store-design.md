# Analytics store: storage, ingestion and operations design

Status: design, 2026-12-01; revision 3 after an independent principal-DBA review and a principal DevOps/database review of the whole system (findings accepted; see "Review changes"). Part of `2026-12-01-grey-client-parity-design.md` (§6.4), which says *what* data clients get; this document says how it is stored, loaded, secured, operated and scaled. On storage this document wins; on operations (`2026-12-01-platform-operations-design.md`) that one wins.

**It holds every client's analytics, Magnet Marketing's included. Nothing is read from or imported out of MagnetOS's databases or the magnet analytics DB (CLAUDE.md); all data comes from the source APIs. Magnet is a regular agency with its own connections.**

Jom's brief: "design it as an expert in the field, not just a quick win setup … scalable, so that when experts review our design they will not look down on us."

## 1. Workload

**What it is.** A multi-tenant, append-mostly, time-series reporting store. Writes are nightly batches per client and source, with a window of late-data rewrites. Reads are "one client, one date range, aggregated", plus portfolio views for the platform team.

**Sizing basis** (3 years out): 100 agencies × ~20 clients = **~2,000 clients**, ~5 sources each.

| Data | Rows / source / day | Rows / year (2,000 clients) | Kept |
|---|---|---|---|
| Search Console query × page detail (top 250 per day, §5) | ≤ 250 | ≤ 183 M | 16 months |
| GA4 detail (channel, source/medium, country, page title, event; top-N each) | ~150 | ~110 M | 16 months |
| Ads / LSA campaign-day; Facebook Ads campaign-day | ~20 | ~15 M | 16 months |
| GBP performance (metric × day) | ~10 per location | ~7 M+ | for good |
| LSA leads and messages, CallRail calls, HighLevel forms and calls (consumer personal data, §7) | varies | ~5 M | metrics for good; personal fields 25 months |
| Daily totals (client × source × day) | ~1 | ~3.7 M | for good |
| Monthly totals (client × source × month) | — | ~120 K | for good |

**Storage estimate.** A detail row is ~60 bytes of heap (28 bytes tuple overhead + integer keys and measures) plus primary-key and one secondary index entry, with btree pages 50–70 % full under non-sequential inserts: **110–150 bytes per row**. Steady-state detail (~400 M rows) ≈ **45–60 GB**; dictionaries ~5–10 GB; totals +1–2 GB a year. **Budget: ~75 GB at 2,000 clients**, flat once retention applies. Year one (Magnet plus a few agencies, ~200 clients) is ~10 % of that.

**Service levels.**
- Freshness: yesterday's data loaded by 09:00 US Eastern. Search Console final data lags ~2–3 days by nature and is labelled as such.
- Read latency: client dashboard and portal report p95 < 300 ms; portfolio views p95 < 2 s.
- Correctness: totals match the source's own UI for the same date range and definition (§5).

## 2. Architecture

```
Google / Meta / HighLevel / CallRail APIs ──► fetch worker (BullMQ; rate-limited per credential)
                                               │ login from resolveClientLogin
                                               ▼
                                TEMP staging (per transaction, COPY)
                                               │ one transaction: dictionaries → replace window → totals → ledger
                                               ▼
       analytics_fact.* (detail, monthly partitions) ──► analytics_agg.* (daily / monthly totals)
                                                            ▲
                  analytics_api.* views (security_invoker) + RLS ─┘◄── reader / tenant reader roles
```

- **Inside each environment's platform database, in its own schemas** (`analytics_meta`, `analytics_dim`, `analytics_fact`, `analytics_agg`, `analytics_api`), not a separate database. One database per environment to create, connect, migrate and back up; client and agency identity is read directly from the app tables (§3), so there is no sync, outbox or drift to manage. Prisma only manages the `public` schema, so it neither sees nor drifts on these schemas. Splitting analytics into its own database or server later is a `pg_dump -n 'analytics_*'` plus connection strings (operations design §2 lists the triggers).
- **Shared server for now** (operations design §1–2): VPS 1's Postgres also serves MagnetOS until switch-over, so no restarts or preload extensions; load is budgeted (§6 backfill throttle) and the scale test runs elsewhere.
- **Prefers PostgreSQL ≥ 15** (security-invoker views; `DETACH … CONCURRENTLY` from 14); a fallback for 13–14 is in §7. Confirm VPS 1's version before Phase C.
- **Migrations:** versioned, forward-only plain SQL in `analytics-db/migrations/`, applied by a small runner after `prisma migrate deploy` in the same `preDeployCommand` (operations design §4); CI applies them to its Postgres container on every push. App access through `pg` with typed functions in `src/lib/analytics-store/`.

## 3. Tenancy and source model

- **Integer keys live on the app tables** so analytics never copies identity:
  - `Agency.analyticsKey Int @unique @default(autoincrement())`
  - `ClientAccount.analyticsKey Int @unique @default(autoincrement())`
  - `ClientDataSourceId.analyticsKey Int @unique @default(autoincrement())` plus `timeZone`, `currency`, `searchType`, `active` (the parity design's per-client id table; one row per connected property).
- **`analytics_meta.client`** and **`analytics_meta.source`** are `security_barrier` views over those tables selecting explicit columns only (`client_key`, `agency_key`, `source_id`, `kind`, `external_id`, …), owned by the migration role. The writer and team reader may read them; **the tenant role gets only `USAGE` on `analytics_meta` (needed to call the tenancy function) and no `SELECT` on anything in it** (it would otherwise see every agency's keys and property ids). Tenancy for the tenant role comes from one function (§7). Moving a client to another agency (one `UPDATE "ClientAccount"`) changes visibility immediately; there is nothing to sync.
- **Prisma migrations and these views:** Postgres refuses to alter or drop a column a view depends on, and Prisma migrations run first at deploy. So `deploy-migrate` drops the `analytics_meta` views, runs `prisma migrate deploy`, then recreates the views idempotently from `analytics-db/views/*.sql` before running the analytics migrations.
- **Sources are immutable identities:** a `ClientDataSourceId` row is never hard-deleted (set `active = false`) and never moved to another client; a trigger on the app table rejects both, since fact rows keep the source's `client_key`.
- **Source key = one connected property.** A client can have several sources of a kind (two Search Console properties, two GA4 properties, several GBP locations, several Ads accounts). **Every fact and aggregate row carries `source_id`**, so properties never double-count or overwrite; changing a property starts a new source. Client-level views sum the client's *active* sources of a kind.
- **One place for fetch status:** configuration (which ids, pinned login) lives in the app tables; fetch state lives in `analytics_meta.fetch_run`, `analytics_meta.source_watermark` and `analytics_meta.source_day_status` (real tables, keyed by `source_id`). The client page reads both.
- **Co-location readiness:** every primary key and main index leads with `client_key`, then `source_id` (Citus's requirement for a tenant distribution column, should it ever be needed).

## 4. Physical design

### 4.1 Partitioning
- `analytics_fact.*`: `PARTITION BY RANGE (day)`, one partition per month (reports cover 7–90 days → 1–4 partitions; retention is a partition drop).
- `analytics_agg.*`: not partitioned (single-digit millions of rows a year).
- **No DEFAULT partition** (it blocks `DETACH … CONCURRENTLY` and absorbs bad dates). `analytics_meta.ensure_partitions()` creates the current month plus 3 ahead, daily and idempotently, and sets per-leaf storage parameters (`fillfactor = 100`, insert-tuned autovacuum), since they can't be set on a partitioned parent. An insert outside existing partitions fails loudly; a dead-man check alerts if the monitor stops (operations design §7).
- Weekly `ANALYZE` of partitioned parents (autovacuum never analyzes them).

### 4.2 Keys and indexes
- Primary keys include the partition key, e.g. `analytics_fact.gsc_query_page_day PRIMARY KEY (client_key, source_id, day, query_id, page_id)`; the primary key is the main access path.
- Secondary indexes only where a measured query needs them (e.g. `(client_key, source_id, page_id, day)` for SEO Fixes).

### 4.3 Column types and metric semantics
- `day date`: the source's reporting day in the source's time zone (GA4 property, Ads account, Search Console Pacific Time, Meta ad account), stored on the source.
- **Additive measures stored; ratios and averages derived at read time:**
  - Search Console: `clicks int`, `impressions int`, `position_x_impr double precision`. Average position = Σ`position_x_impr` / Σ`impressions`; CTR = Σclicks / Σimpressions.
  - Google Ads / Facebook Ads: `cost_micros bigint` (Facebook spend converted to micros at load), `clicks bigint`, `impressions bigint`, `conversions numeric(18,4)`, `conversions_value numeric(18,4)`.
  - GA4 counts as `bigint`.
- **Non-additive measures** (GA4 `totalUsers`, `activeUsers`, `newUsers`, any distinct count) are stored only at the grain fetched (day total, month total from a month-range request, per-dimension rows), named `*_distinct`, flagged `additive = false` in `analytics_meta.metric`, and the read layer refuses to sum them across that grain.
- `NOT NULL DEFAULT 0` on measures; "no data" is the absence of a loaded day (§5), never zero.

### 4.4 Dictionary encoding
Search queries, page URLs, GA page titles, source/medium, event names and campaign names are stored once per client in `analytics_dim.*` and referenced by `bigint`:

```sql
CREATE TABLE analytics_dim.gsc_query (
  client_key int    NOT NULL,
  query_id   bigint GENERATED ALWAYS AS IDENTITY,
  query_text text   NOT NULL,
  text_hash  bytea  NOT NULL,          -- 16 bytes: first half of sha256(query_text)
  last_seen  date   NOT NULL,
  PRIMARY KEY (client_key, query_id),
  UNIQUE (client_key, text_hash)
);
```
- **Insert only new texts** (anti-join staging against the dictionary first; `ON CONFLICT DO NOTHING` alone burns an identity value per conflicting row); `bigint` as the second guard.
- Pruned monthly: entries whose `last_seen` is older than the oldest retained partition and unreferenced by aggregates.

### 4.5 Tables (initial set)

| Table | Grain (PK after `client_key, source_id, day`) | Notes |
|---|---|---|
| `analytics_fact.gsc_query_page_day` | `query_id, page_id` | top 250 per day, web search only |
| `analytics_fact.ga_channel_day` | `channel_id` | sessions, key events; users as `*_distinct` at this grain only |
| `analytics_fact.ga_source_medium_day`, `ga_country_day`, `ga_page_title_day`, `ga_event_day` | dimension id | top N |
| `analytics_fact.ads_campaign_day` | `campaign_id` | Google Ads |
| `analytics_fact.fb_campaign_day` | `campaign_id` | Facebook Ads |
| `analytics_fact.gbp_metric_day` | `metric_id` | one source per GBP location |
| `analytics_fact.lsa_lead`, `lsa_lead_message` | `lead_id[, message_id]` (partitioned by lead day) | personal fields per §7 |
| `analytics_fact.callrail_call`, `ghl_call`, `ghl_form` | `call_id` / `submission_id` | personal fields per §7 |
| `analytics_agg.gsc_day` | — | **property totals from a date-only request** (includes anonymized queries; never the sum of detail) |
| `analytics_agg.ga_day`, `ads_day`, `fb_day`, `lsa_day`, `gbp_day`, `calls_day`, `forms_day` | — | daily totals per source |
| `analytics_agg.source_month` | `client_key, source_id, month` | additive totals per source and month; GA users from a month-range request |
| `analytics_api.client_month` (view) | `client_key, month` | sums active sources; what reports, health score and portfolio views read |

Rows carry source quality flags (GA4 `sampled`, `thresholded`, `(other)` row returned). Exact column lists follow the shapes the existing analytics pages consume (from `src/lib/magnet/detailed-queries.ts`, whose code is being replaced, not its data), so the pages change little.

## 5. Correctness rules
- **Totals from the source's own totals**, never from summing capped detail (Search Console date-only request; GA4 no-dimension request).
- **Search Console property vs page aggregation differ by definition**; the UI never equates them.
- **Search Console scope pinned:** `searchType = web`, `dataState = final`.
- **Top-N per day:** one day per request (a multi-day request with `rowLimit 250` returns the top 250 of the whole window).
- **Deterministic cap:** request `rowLimit = 1000`, cap to 250 ordered by clicks desc, impressions desc, query text, page text, so re-pulls of unchanged data are identical.
- **Re-pull windows:**

  | Source | Nightly | Weekly |
  |---|---|---|
  | Search Console | 4 days | — |
  | GA4 | 3 days | — |
  | Google Ads, Facebook Ads | 30 days | 90 days (conversion windows, invalid-click credits) |
  | LSA leads | 7 days | — |
  | GBP performance | 7 days | 30 days |
  | CallRail, HighLevel | 2 days | — |
- **Missing vs zero:** `analytics_meta.source_day_status` records loaded days; unloaded days report "no data"; a loaded day with no activity has explicit zeros.

## 6. Ingestion
- **Unit of work:** one job per (source, date window), queue `analytics-fetch`, BullMQ job id `source_id:window`.
- **Load (one transaction per job):** `pg_advisory_xact_lock(source_id)` → `CREATE TEMP TABLE … ON COMMIT DROP` + `COPY` → insert new dictionary texts (anti-join) → delete the window for `(client_key, source_id)` and insert from staging (replace-window, so rows that left the top N disappear) → recompute that source's `analytics_agg.*_day` and `analytics_agg.source_month` for the affected months → `source_day_status`, `fetch_run`, watermark.
- **Rate limits per credential** (`credentialKey` from the login resolver), not per API: every grey-account client fetches as the same Google user; GA4 also per property, with `returnPropertyQuota`; exponential backoff with jitter.
- **Backfill on first connect:** Search Console 16 months (one request per day), GA4 / Ads / Facebook 13 months, low priority, **max 2 concurrent, off-hours**, paused when the VPS 1 disk/I/O check is red. For Magnet's go-live, the backfill runs in prod before switch-over (operations design §11).
- **Failures:** auth errors mark the login BROKEN through the resolver (no fallback); other errors retry then record on `fetch_run`; the nightly run pings a dead-man check (operations design §7).
- **Safe mode:** fetches only read from the source APIs. Scheduled fetches run when background jobs run; `ANALYTICS_FETCH=on` lets only this queue run while `OUTBOUND_MODE=off` (pre-launch backfill); the team's "Fetch now" works in any mode. Nothing is sent from this pipeline.

## 7. Security and privacy
- **Roles:** NOLOGIN group roles `analytics_writer` (fetch worker: write on fact/agg/dim and the meta status tables), `analytics_reader` (platform team reads), `analytics_tenant` (anything an agency user can trigger; **subject to RLS**), `analytics_backup` (`BYPASSRLS`, read-only, for `pg_dump`). Grants and policies are written against these group roles, so the same migrations work in every environment; per-environment login roles (`platform_<env>_analytics_writer`, …) are members. The migration role owns the schemas. Grants on parent tables only, never partitions; default privileges reviewed so new partitions get no grants.
- **RLS works through `analytics_api` because the views are `security_invoker = true`** (permissions and policies checked as the caller). Tenancy comes from one function, evaluated once per query:
  ```sql
  CREATE FUNCTION analytics_meta.tenant_client_keys() RETURNS int[]
    LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
      SELECT coalesce(array_agg(c."analyticsKey"), '{}')
      FROM public."ClientAccount" c JOIN public."Agency" a ON a.id = c."agencyId"
      WHERE a."analyticsKey" = current_setting('app.agency_key')::int $$;
  REVOKE ALL ON FUNCTION analytics_meta.tenant_client_keys() FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION analytics_meta.tenant_client_keys() TO analytics_tenant;

  CREATE POLICY tenant_read ON analytics_fact.gsc_query_page_day FOR SELECT TO analytics_tenant
    USING (client_key = ANY ((SELECT analytics_meta.tenant_client_keys())::int[]));
  ```
  (the scalar subquery makes Postgres evaluate the function once per query, not once per row; the `::int[]` cast is required, because without it Postgres reads `ANY ((SELECT …))` as the subquery form of `ANY` and fails with "operator does not exist: integer = integer[]", corrected after Task C2) plus permissive policies for the reader, writer and backup roles. `BYPASSRLS` isn't inherited through role membership, so the backup **login** role itself is created `BYPASSRLS` by a superuser. The function returns only the current agency's keys; the tenant role can call it but can't read the identity views or app tables.
- **PostgreSQL version:** security-invoker views need PG ≥ 15; VPS 1 can't be upgraded while shared. Confirm `select version();` before Phase C. If it's 13 or 14, the `analytics_api` views become owner-rights `security_barrier` views that filter on `client_key = ANY ((SELECT analytics_meta.tenant_client_keys())::int[])` themselves, and the tenant role is granted only those views (same isolation, enforced in the view). Because owner-rights views run as the table owner, those tables keep RLS enabled but **not forced**, so the owner isn't filtered to zero rows; the tenant role has no direct grant on them.
- **Tenant context** only through `withTenantRead(agencyKey, fn)` (BEGIN; `set_config('app.agency_key', $1, true)`; COMMIT); the tenant pool isn't exported. An unset value reads as `''` on a reused connection and `''::int` raises, so a missing context fails closed.
- **RLS is the backstop:** the app filters by client in every query and portal code checks ownership through `tenantDb` first.
- **No credentials in analytics tables.**
- **Consumer personal data** (LSA leads/messages, CallRail and HighLevel calls/forms): personal fields in separate columns, nulled after **25 months** (counts and categories kept); erasure on request by lead/call id or client; backups rotate within 30 days.
- **Client deletion:** a job deletes the client's analytics rows by `client_key`, logged in `fetch_run`.

## 8. Operations
- **Vacuum:** per-leaf autovacuum settings; `VACUUM (FREEZE, ANALYZE)` once when a month closes; weekly parent `ANALYZE`.
- **Retention:** monthly `DETACH PARTITION … CONCURRENTLY` (outside a transaction; possible without a default partition) and drop of detail older than 16 months; dictionary prune; personal-field nulling.
- **Monitoring** (operations design §7): dead-man pings for the nightly fetch, retention and partition monitor; slow-query log on the analytics roles; size vs §1 budget in the monthly capacity check.
- **Backups:** part of the platform database backup (operations design §6), dumped by a role in `analytics_backup` (`BYPASSRLS`; `pg_dump` fails on forced-RLS tables otherwise); no separate scheme. Closed months older than what the sources return can only be restored from backups, which is one more reason the backup target must be set before go-live.

## 9. Scaling path (no redesign at any step)

| Trigger | Step |
|---|---|
| Operations design §2 move triggers | Platform databases to a dedicated server; then preload extensions and pgBackRest. |
| Analytics load competes with the app on one database | Move `analytics_*` schemas to their own database (identity views become a small synced table or `postgres_fdw`). |
| Reads compete with nightly loads | Streaming read replica for readers. |
| Own server | TimescaleDB or pg_partman's worker; native compression of closed months. |
| Detail > ~1 B rows or p95 over SLO after tuning | Citus by `client_key`, or detail to a columnar store (ClickHouse) with totals staying in Postgres. |

## 10. Testing
- `ensure_partitions()` creates exactly the expected leaves with their settings, idempotently; out-of-range insert fails; retention drops only detail older than 16 months.
- Replace-window load is idempotent; rows absent from a new pull disappear; two sources of one client load concurrently without overlap; existing dictionary texts consume no identity values.
- Metric rules: weighted position and CTR; `agg.gsc_day` from totals, not detail sums; non-additive sums refused.
- RLS through `analytics_api`: agency A's context can't read agency B's client; missing context raises; reader sees all; partitions not directly readable; moving a client changes visibility immediately.
- Personal-field nulling at 25 months.
- Load test on a local Docker Postgres with a 1/10 sample (~40 M detail rows), extrapolated: client dashboard p95 < 300 ms; nightly load inside its window.

## Review changes
- Revision 2 (principal DBA): security-invoker views for RLS; dictionary identity burn; `source_id` in every key; per-source monthly totals; GA4 users non-additive; per-day top-N with a deterministic cap; Ads/GBP re-pull windows; corrected sizing; shared-cluster budgeting; restart-free monitoring; per-leaf settings; TEMP staging; per-credential rate limits; personal-data retention; quality flags.
- Revision 3 (principal DevOps/DB, whole system): analytics moved from a separate `platform_analytics` database into schemas of each environment's platform database, with identity read from app tables via views (removes the outbox, sync job and drift class); one place for fetch status; roles cut to writer / reader / tenant; weekly reconciliation deferred; freshness SLO in one time zone; backups folded into the platform backup; scale test moved off VPS 1 to a 1/10 local sample; Facebook Ads and HighLevel sources added (they replace what the magnet DB used to hold); Magnet is a regular agency, so no house path; pre-launch fetch exception (`ANALYTICS_FETCH`).
