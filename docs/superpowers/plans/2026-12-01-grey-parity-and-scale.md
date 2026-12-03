# Client parity and platform scale: implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Every agency's clients (Magnet Marketing's included, as a regular agency) get LSA/Ads, GBP, Analytics, SEO Fixes, Content and client email on their own, their agency's or the grey account's logins; the platform runs and scales safely at 100 agencies / 2,000 clients with one part-time engineer.

**Architecture:** Phase O sets up CI, deploy migrations, health and monitoring hooks, database network/roles and secrets. Phase A fixes the main database's hot paths and growth. Phase B makes Magnet a regular agency and adds one per-client login resolver and grey Ads. Phase C builds the partitioned analytics schemas and fetchers inside the platform database. Phases D–F move SEO Fixes/Content, client email and social apps onto them. Phase G checks it at scale locally.

**Tech Stack:** Next.js 16, TypeScript strict, Prisma 7 + `pg`, PostgreSQL ≥ 15 (VPS 1's server), BullMQ + Redis (Railway), Jest, GitHub Actions; analytics schemas via plain SQL migrations (`node-pg-migrate` or `dbmate`).

**Specs:**
- `docs/superpowers/specs/2026-12-01-grey-client-parity-design.md` (features)
- `docs/superpowers/specs/2026-12-01-analytics-store-design.md` (analytics storage)
- `docs/superpowers/specs/2026-12-01-platform-data-scalability-design.md` (main database)
- `docs/superpowers/specs/2026-12-01-platform-operations-design.md` (server, CI, network, secrets, monitoring, backups; wins on operations)

## Global Constraints

- **No MagnetOS data, ever:** no task reads from or writes to MagnetOS's database or the magnet analytics DB, at runtime or as an import. Databases are `platform_*` only, on VPS 1's existing Postgres server.
- **Magnet Marketing is a regular agency:** no server-setting logins, no house-only code paths; app code reads none of `GMAIL_*`, `GOOGLE_GBP_*`, `GOOGLE_ADS_*`, `GOOGLE_AGENCY_*`, `GOOGLE_DRIVE_*` (house), `META_APP_*`, `GOOGLE_YOUTUBE_CLIENT_*`, `MAGNET_DATABASE_URL*`, or branches on `HOUSE_AGENCY_ID` to choose credentials.
- Login order: pinned → client's own → agency's own → grey → `ClientLoginError("not_connected")`; a BROKEN login stops the walk (`"broken"`); never another agency's login.
- PostgreSQL ≥ 15; no server restarts or `shared_preload_libraries` changes while VPS 1 is shared with MagnetOS.
- Before launch (prod empty): plain transactional migrations. After launch: scalability design §3.9 conventions.
- Search Console detail: top 250 query × page rows per source per day, ordered clicks desc, impressions desc, query text, page text; one day per request, `rowLimit = 1000`, `searchType = web`, `dataState = final`.
- Re-pull windows: GSC 4 d; GA4 3 d; Google/Facebook Ads 30 d nightly + 90 d weekly; LSA leads 7 d; GBP 7 d nightly + 30 d weekly; CallRail and HighLevel 2 d.
- Retention: analytics detail 16 months, analytics personal fields nulled at 25 months; main DB per scalability design §3.5.
- Client email: all automatic client email, sent as the agency (agency Gmail → grey Gmail with `Agency.brandName` and Reply-To `Agency.replyToEmail` → not sent); 7-day notice before an agency's first client email.
- Every send respects `OUTBOUND_MODE`; `ANALYTICS_FETCH=on` is the only exception and only runs the analytics fetch queue (reads).
- No text shown to another agency or its clients contains "Magnet".
- Budgets: hot pages p95 < 500 ms server time and ≤ 15 queries per request; analytics client dashboard p95 < 300 ms.
- Tests that need Postgres run against the CI service container or a local Docker Postgres, never VPS 1.
- Commits: lowercase prefixes, trailer `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`; stage specific files; never push without approval.

## Review Focus

1. A client moved to another agency while a project is being created for it: the project ends with the new agency (or the insert fails); the old agency loses portal and analytics access immediately. Tests in A2 and C2.
2. A client with two Search Console properties or several GBP locations: no double counting, no overwrites. Tests in B1 and C4.
3. A re-pulled day returning fewer rows: stored rows shrink; totals come from source totals. Test in C3.
4. An agency's own Google login breaks while the grey account works: fail and alert, never fall to grey. Test in B2.
5. Magnet's clients after the house paths are removed: every feature works through Magnet's agency connections, and nothing reads a removed env name. Tests in B0.

---

## Phase O: Operations foundation

### Task O1: CI pipeline and deploy migrations

**Files:**
- Create: `.github/workflows/ci.yml` (Postgres 17 service container; `npx tsc --noEmit`, `npm run lint`, `npm test`, `npm run build`, `prisma migrate deploy` + `prisma migrate diff` drift check against `prisma/raw-objects.ts`, analytics migrations applied, tenant/RLS integration suites with `TENANT_TEST_DATABASE_URL` / `ANALYTICS_TEST_DATABASE_URL` pointed at the container)
- Create: `scripts/deploy-migrate.ts` (advisory lock → `prisma migrate deploy` → analytics runner), `prisma/raw-objects.ts`
- Modify: `railway.json` / `railway.toml` (`preDeployCommand: npx tsx scripts/deploy-migrate.ts`; healthcheck `/api/health`)
- Create: `docs/runbooks/failed-migration.md`

- [ ] **Step 1:** push a branch with a deliberately failing type error; Expected: CI red. Remove it; Expected: CI green.
- [ ] **Step 2:** add a migration that fails on purpose in a scratch branch; Expected: `deploy-migrate` exits non-zero and leaves `_prisma_migrations` with a failed row; follow the runbook to resolve; delete the branch.
- [ ] **Step 3: Commit** `chore(ci): ci pipeline and deploy-time migrations`. (Turning on Railway "wait for CI" is Jom's, in O4.)

### Task O2: Health endpoint, dead-man pings, Redis required

**Files:**
- Create: `src/app/api/health/route.ts` (DB `select 1`, Redis `PING`; 200/503; no auth, no data), `src/lib/platform/heartbeat.ts` (`heartbeat(name)` pings `HEARTBEAT_URL_<NAME>` if set; never throws)
- Modify: `src/instrumentation.ts` (in `NODE_ENV=production`, missing `REDIS_URL` → health 503 and no inline fallback), `docs/environment-variables.md`, `.env.example`
- Test: `src/app/api/health/__tests__/route.test.ts`, `src/lib/platform/__tests__/heartbeat.test.ts`

- [ ] **Step 1: Failing tests:** health 503 when DB or Redis down, 200 when both up; heartbeat no-ops without a URL and swallows network errors; production without Redis reports unhealthy.
- [ ] **Step 2–4:** run (FAIL), implement, run (PASS).
- [ ] **Step 5: Commit** `feat(ops): health endpoint, heartbeats, redis required in prod`.

### Task O3: Database roles, network and secrets runbooks; key versioning

**Files:**
- Create: `docs/runbooks/db-roles-and-network.md` (per-environment roles from operations design §5.1 with `statement_timeout` / `idle_in_transaction_session_timeout`; `ufw` with Railway static egress IPs; private CA + `verify-full`; `pg_hba` `hostssl … scram-sha-256` lines; SSH tunnel for development; connection budget table), `docs/runbooks/secret-rotation.md`
- Modify: `src/lib/agents/security/crypto.ts` (ciphertext prefix `k<n>:`; `AGENT_ENCRYPTION_KEYS` = `k1:<key>,k2:<key>`; decrypt by id, encrypt with the newest), `src/lib/prisma.ts` (`ssl` from `PGSSLROOTCERT` with `rejectUnauthorized: true`; pool settings from scalability §3.6)
- Test: `src/lib/agents/security/__tests__/crypto-keys.test.ts`

- [ ] **Step 1: Failing tests:** a `k1` ciphertext decrypts after `k2` is added; new writes use `k2`; legacy unprefixed ciphertext still decrypts with `k1`; unknown key id throws.
- [ ] **Step 2–4:** run, implement, run.
- [ ] **Step 5: Commit** `feat(ops): versioned encryption keys, tls verification, runbooks`.

### Task O4: Go-live checklist (document; gates switch-over)

**Files:**
- Create: `docs/superpowers/plans/2026-12-01-go-live-checklist.md`: backup target chosen and one restore tested; secrets escrowed in Vaultwarden (`AGENT_ENCRYPTION_KEYS`, DB passwords, `AUTH_SECRET`); `ufw`/`pg_hba`/TLS applied per O3; Railway "wait for CI" on; Redis `noeviction` + AOF verified; uptime check, Healthchecks dead-man checks, Sentry, VPS disk alerts at 80/90 %; grey account hardened (operations §10); Ads Basic-access limit checked; Google OAuth app published to production and verified, GBP API access approved, restricted Gmail scopes verified (or inbox reading kept off for agencies), Meta app approved (operations §11a); `pg_hba` dev-tunnel rule and `REVOKE CONNECT … FROM PUBLIC` applied; no real team work in prod before backups run (operations §6); HighLevel connected in prod only at switch-over; Magnet's accounts connected in prod and analytics backfill complete (`ANALYTICS_FETCH=on`); webhooks/domains/OAuth redirect URIs repointed.

- [ ] **Step 1:** write it; **Step 2: Commit** `docs: go-live checklist`.

---

## Phase A: Main database

### Task A1: Index every foreign key, hot path and retention column

**Files:**
- Modify: `prisma/schema.prisma` (scalability design §3.1); Create: migration; `prisma/migrations/…_trgm/migration.sql`
- Test: `src/lib/__tests__/fk-index-coverage.test.ts`

- [ ] **Step 1: Failing test** `every foreign key has a plain index led by its columns` (`pg_constraint` vs `pg_index` with `indpred IS NULL AND indexprs IS NULL`; expect `[]`).
- [ ] **Step 2: Run.** Expected: FAIL listing `ClientAccount.agencyId`, `Task.projectId`, `Comment.taskId`, …
- [ ] **Step 3: Add** the `@@index` lines and generate the migration (opclass `extensions.gin_trgm_ops` if `pg_trgm` is in `extensions`).
- [ ] **Step 4: Run.** Expected: PASS.
- [ ] **Step 5: Commit** `perf(db): index every foreign key, hot path and retention column`.

### Task A2: `Project.agencyId` enforced by a composite foreign key

**Files:**
- Modify: `prisma/schema.prisma` (ClientAccount `@@unique([id, agencyId])`; Project `agencyId String`, compound relation `fields: [clientAccountId, agencyId] references: [id, agencyId] onUpdate: Cascade onDelete: Restrict`, `@@index([agencyId, status])`)
- Create: migration (backfill from ClientAccount; projects without a client require an explicit `agencyId`)
- Modify: client delete action (archive client and projects), `src/lib/tenant/model-paths.ts` (`carrier`), `src/lib/tenant/scope.ts`, `src/lib/agencies/scope.ts`
- Test: `src/lib/tenant/__tests__/project-agency.integration.test.ts`, `npm run test:tenant`

**Interfaces:** `TENANT_MODELS[m] = { path: string[]; carrier: 'ClientAccount' | 'Project' }`; Task, Column, Subtask, Comment, ActivityLog filter via `project: { agencyId }` (≤ 1 hop).

- [ ] **Step 1: Failing tests:** moving a client cascades to its projects in one statement; a project inserted concurrently during the move ends with the new agency or fails; mismatched `agencyId` rejected; deleting a client archives instead; hot-path depth ≤ 1.
- [ ] **Step 2–4:** run, implement, run (+ `npm run test:tenant`).
- [ ] **Step 5: Commit** `feat(tenant): database-enforced agencyId on project`.

### Task A3: Completion as database-maintained state

**Files:**
- Modify: `prisma/schema.prisma` (`Column.isDone`, `Task.completedAt`); Create: migration with triggers `trg_task_completed_at`, `trg_column_is_done`, partial index `Task(dueDate, id) WHERE completedAt IS NULL`, index `Task(projectId, completedAt)`, backfill; register in `prisma/raw-objects.ts`
- Modify: every name-based "done" check
- Test: `src/lib/__tests__/task-completion.integration.test.ts`

- [ ] **Step 1: Failing tests:** moving into a done column (Prisma, raw SQL, bulk) sets `completedAt`; moving out clears it; toggling `isDone` updates its tasks; no source file matches `/column\.name.*(done|completed)/i` outside migrations.
- [ ] **Step 2–4:** run, implement, run (+ `npm test`).
- [ ] **Step 5: Commit** `refactor(tasks): completion maintained by the database`.

### Task A4: Overdue and reminders as one job; cheap notification check

**Files:**
- Create: `src/lib/notifications/overdue-job.ts`; Modify: `prisma/schema.prisma` (`Notification.dueDate`), `src/app/api/notifications/check/route.ts`, `src/lib/scheduler.ts` (every 15 min; `heartbeat("overdue")`)
- Create: migration: partial unique index `(userId, taskId, dueDate) WHERE type = 'OVERDUE'` (raw-objects entry)
- Test: `src/lib/notifications/__tests__/overdue-job.integration.test.ts`, `src/app/api/notifications/__tests__/check-budget.test.ts`

**Interfaces:** `runOverdueJob(now: Date): Promise<{ created: number; reminders: number }>`; route returns `{ unread: number; latest: NotificationDTO[] }` (≤ 20).

- [ ] **Step 1: Failing tests:** 5 daily runs → one OVERDUE per (user, task, dueDate); a new past due date → one more; completed tasks/projects → none; job ≤ 5 queries regardless of task count; route ≤ 3 queries and writes nothing.
- [ ] **Step 2–4:** run, implement (raw `INSERT … SELECT … ON CONFLICT ("userId","taskId","dueDate") WHERE type = 'OVERDUE' DO NOTHING`), run.
- [ ] **Step 5: Commit** `perf(notifications): overdue as one set-based job, check is a read`.

### Task A5: Dashboard Pulse on aggregates

**Files:**
- Create: `src/lib/dashboard/pulse.ts`; Modify: `src/app/(dashboard)/dashboard/page.tsx:176-340`
- Test: `src/lib/dashboard/__tests__/pulse.test.ts`

**Interfaces:** `getPulse(scope: AgencyScope): Promise<PulseData>` (shape the page renders today).

- [ ] **Step 1: Failing tests:** equals the old computation on a fixture; ≤ 8 queries for 500 projects × 100 tasks; 12-month trend from `GROUP BY date_trunc('week', "completedAt")`.
- [ ] **Step 2–4:** run, implement, run.
- [ ] **Step 5: Commit** `perf(dashboard): pulse from aggregates`.

### Task A6: Bounded lists (My Tasks, Projects)

**Files:**
- Create: `src/lib/pagination/keyset.ts`; Modify: `src/actions/tasks.ts:539`, `src/app/(dashboard)/projects/page.tsx:34` and its data function, both UIs (load more; light and dark)
- Test: `src/lib/pagination/__tests__/keyset.test.ts`, `src/actions/__tests__/my-tasks-budget.test.ts`

**Interfaces:** `encodeCursor(values: (string | number | null)[]): string`, `decodeCursor(c: string)`; `getMyTasks({ cursor?, includeCompleted? })` → `{ items, nextCursor }` with counts, ordered by `(coalesce(dueDate, 'infinity'), id)` in raw SQL.

- [ ] **Step 1: Failing tests:** undated tasks appear last and aren't skipped; equal due dates page stably; deleting the cursor row doesn't empty the next page; ≤ 4 queries, ≤ 50 items; projects list ≤ 5 queries for 2,000 projects with trigram search.
- [ ] **Step 2–4:** run, implement, run; browser check light and dark.
- [ ] **Step 5: Commit** `perf: paginate my tasks and projects`.

### Task A7: Retention jobs and table storage settings

**Files:**
- Create: `src/lib/retention/{rules.ts,run.ts}`; Modify: `src/lib/scheduler.ts` (nightly; `heartbeat("retention")`); Create: migration (autovacuum settings; `fillfactor = 90` on Task and Notification)
- Test: `src/lib/retention/__tests__/run.integration.test.ts`

**Interfaces:** `RETENTION_RULES: RetentionRule[]` (`{ table, action: 'delete' | 'null', columns?, olderThan: { column, days }, extraWhere?, batch: 5000 }`) with scalability §3.5 values; `runRetention(now: Date): Promise<Record<string, number>>`.

- [ ] **Step 1: Failing tests:** each rule hits age+1 day and spares age−1 day; batches ≤ 5000 with `lock_timeout`; OVERDUE of open tasks kept; every growing model has a rule or `keptForGood` reason.
- [ ] **Step 2–4:** run, implement, run.
- [ ] **Step 5: Commit** `feat(db): retention for growing tables`.

---

## Phase B: Magnet as a regular agency; per-client logins; grey Ads

### Task B0: Remove the house paths

**Files:**
- Modify: `src/lib/platform/sender.ts`, `src/lib/gmail.ts` (`getGmailClient` env path removed; sender always passed), `src/lib/platform/client-drive.ts` and `src/lib/google-drive.ts` (house → env Drive removed; Magnet uses its agency Google connection's Drive), `src/lib/agencies/google.ts`, `src/lib/gbp/api.ts`, `src/lib/lsa/{ads-api,api}.ts`, `src/lib/whatsapp/provider/index.ts` (house number becomes Magnet's agency WhatsApp connection), `src/lib/meta/oauth.ts`, `src/lib/youtube/oauth.ts`, `src/lib/agencies/google-oauth.ts`, every `HOUSE_AGENCY_ID` credential branch; `docs/environment-variables.md`, `.env.example`, `.claude/rules/white-label.md`
- Create: `src/lib/__tests__/no-server-logins.test.ts`
- Test: update existing house/agency tests (`email-guard`, `sender`, `drive-folders-platform`, `linkage-agency`, `lsa-agency-paths`, …) so the Magnet agency is tested through its agency connections

- [ ] **Step 1: Failing tests:** `no-server-logins.test.ts` fails if any app source reads an env name marked `removed` in `docs/environment-variables.md` (the doc is the source of truth; B0 marks every credential env name being removed, incl. Gmail, Google, Ads, Drive, Meta, YouTube, house WhatsApp/Whapi, GHL, CallRail and Discord credentials that belonged to Magnet); Magnet's client email goes through Magnet's `GOOGLE_GMAIL` agency connection, else grey-as-Magnet, else not sent; **team email (notifications, digests, team sign-in codes) goes from the grey `PlatformConnection`, else isn't sent and the break-glass sign-in still works**; Magnet's Drive, GBP, LSA (incl. portal sync via its `LSA_PORTAL` connection) and WhatsApp (`FULL` mode) resolve through its agency connections; another agency's WhatsApp stays `READ_ONLY` by default.
- [ ] **Step 2: Run.** Expected: FAIL (env reads present).
- [ ] **Step 3: Implement**; the HOUSE agency row stays (Magnet's agency) but carries no credential meaning.
- [ ] **Step 4: Run** plus `npm test`, `npm run test:tenant`. Expected: PASS.
- [ ] **Step 5: Commit** `refactor(platform): magnet is a regular agency, server-setting logins removed`.

### Task B1: Data model (`ClientConnection`, `ClientDataSource`, `ClientDataSourceId`)

**Files:**
- Modify: `prisma/schema.prisma` (models per parity §6.1, incl. `ClientDataSourceId.analyticsKey Int @unique @default(autoincrement())`, `timeZone`, `currency`, `searchType`, `active`; `Agency.analyticsKey`, `ClientAccount.analyticsKey`), `src/lib/tenant/model-paths.ts`
- Create: migration incl. backfill from `ClientAccount.gbpLocationIds`, `lsaCustomerId` and GBP linkage
- Test: `src/lib/platform/__tests__/data-sources.model.test.ts`

- [ ] **Step 1: Failing tests:** an external id belongs to one client; backfill moves every comma-separated id; cross-agency read by id returns null via `tenantDb`.
- [ ] **Step 2–4:** run, implement, run.
- [ ] **Step 5: Commit** `feat(platform): per-client data sources and connections`.

### Task B2: `resolveClientLogin`

**Files:**
- Create: `src/lib/platform/client-login.ts`; Modify: `src/lib/platform/google.ts` (scopes `analytics.readonly`, `adwords`; `PlatformConnection` `GOOGLE_ADS` with `managerCustomerId`), `src/lib/agencies/google.ts` (delegates; id lookups via `ClientDataSourceId`)
- Test: `src/lib/platform/__tests__/client-login.test.ts`

**Interfaces:** `resolveClientLogin(clientAccountId: string, service: GoogleService): Promise<ResolvedLogin>`; `ResolvedLogin = { kind: 'CLIENT'|'AGENCY'|'GREY'; auth: OAuth2Client; developerToken?: string; managerCustomerId?: string; credentialKey: string }`; throws `ClientLoginError` `code: 'not_connected'|'broken'|'feature_off'`.

- [ ] **Step 1: Failing tests** per service: client own → CLIENT; agency own (Magnet and another agency) → AGENCY; neither → GREY; nothing → `not_connected`; agency own BROKEN + grey CONNECTED → `broken`; pinned GREY skips agency; feature off → `feature_off`; Ads always uses `PLATFORM_GOOGLE_ADS_DEVELOPER_TOKEN`; agency B's client never receives agency A's login.
- [ ] **Step 2–4:** run, implement, run.
- [ ] **Step 5: Commit** `feat(platform): one per-client login resolver`.

### Task B3: GBP and LSA on the resolver; grey Ads linking

**Files:**
- Modify: `src/lib/gbp/api.ts`, `src/lib/gbp/linkage.ts`, `src/lib/lsa/ads-api.ts`, `src/lib/lsa/api.ts`, `src/lib/lsa/clients.ts`, `src/lib/blog/channels/gbp.ts`
- Create: `src/lib/platform/ads-link.ts` (`sendAdsLinkRequest`, `getAdsLinkStatus` via `CustomerClientLink`)
- Test: updated `lsa-agency-paths`, `linkage-agency`; new `ads-link.test.ts`

- [ ] **Step 1: Failing tests:** a grey-only agency's client runs LSA through the grey manager id and platform token; GBP resolves by `ClientDataSourceId`; LSA portal sync stays off.
- [ ] **Step 2–4:** run, implement, run (+ `npm run test:tenant`).
- [ ] **Step 5: Commit** `feat(lsa,gbp): run on the per-client resolver and grey ads`.

### Task B4: Neutral OAuth for agency and client sign-ins

**Files:**
- Modify: `src/lib/agencies/google-oauth.ts` (every agency → `PLATFORM_GOOGLE_CLIENT_*`), `src/lib/agencies/sign-in-links.ts` (+ `clientAccountId`, `service`), `/connect/google/[token]`, `/api/integrations/google/*` callback, agency page Google cards (`reconnectNeeded` when `oauthClientId` isn't the platform client); agency page gains Gmail, Meta and HighLevel connect cards for every agency
- Test: `src/lib/agencies/__tests__/google-oauth-neutral.test.ts`

- [ ] **Step 1: Failing tests:** connect URLs use the platform client id; a connection from another OAuth client is flagged `reconnectNeeded`; a per-client link stores a `ClientConnection` and can't overwrite a CONNECTED one.
- [ ] **Step 2–4:** run, implement, run.
- [ ] **Step 5: Commit** `feat(platform): neutral google oauth for agencies and clients`.

### Task B5: Data sources card and intake access steps

**Files:**
- Create: `src/components/clients/DataSourcesCard.tsx`, `src/actions/data-sources.ts` (`listVisibleProperties`, `setDataSourceIds`, `setPinned`, `sendClientSignInLink`; team roles only)
- Modify: client page (team), `src/components/intake/IntakeForm.tsx` (four access steps; `PLATFORM_ACCESS_EMAIL`)
- Test: `src/actions/__tests__/data-sources.test.ts`

- [ ] **Step 1: Failing tests:** actions refuse AGENCY/CLIENT roles; `listVisibleProperties` uses the resolved login; an id owned by another client is refused.
- [ ] **Step 2–4:** run, implement, run; browser check light and dark.
- [ ] **Step 5: Commit** `feat(clients): data sources card and access steps`.

---

## Phase C: Analytics schemas in the platform database

### Task C1: Schemas, roles, migration runner, access helpers

**Files:**
- Create: `analytics-db/migrations/0001_schemas.sql` (schemas `analytics_meta`, `analytics_dim`, `analytics_fact`, `analytics_agg`, `analytics_api`; NOLOGIN group roles `analytics_writer`, `analytics_reader`, `analytics_tenant` (`USAGE` on `analytics_meta`, no `SELECT` there), `analytics_backup`; the backup **login** role is created `BYPASSRLS` by a superuser (not inherited); grants against the group roles only; default privileges so partitions get no grants), `analytics-db/README.md` (per-environment login roles as members of the group roles)
- Create: `scripts/analytics-migrate.ts` (refuses non-`platform_*` DB and `server_version_num` < 150000; own migrations table `analytics_meta.migrations`), wired into `scripts/deploy-migrate.ts` (O1)
- Create: `src/lib/analytics-store/db.ts` (`withWriter`, `withReader`, `withTenantRead(agencyKey, fn)`; tenant pool not exported)
- Modify: env docs (`ANALYTICS_WRITER_URL`, `ANALYTICS_READER_URL`, `ANALYTICS_TENANT_URL`, `ANALYTICS_TEST_DATABASE_URL`, `ANALYTICS_FETCH`)
- Test: `src/lib/analytics-store/__tests__/roles.integration.test.ts`

**Interfaces:** `withTenantRead<T>(agencyKey: number, fn: (q: Queryable) => Promise<T>): Promise<T>` (BEGIN; `set_config('app.agency_key', $1, true)`; COMMIT).

- [ ] **Step 1: Failing tests:** runner refuses wrong DB name and PG < 15; writer can't read `analytics_api`; tenant role can't select a partition directly; Prisma `migrate diff` ignores the analytics schemas.
- [ ] **Step 2–4:** run, implement, run.
- [ ] **Step 5: Commit** `feat(analytics): schemas, roles and migration runner`.

### Task C2: Identity views, tables, partitions, RLS, api views

**Files:**
- Create: `analytics-db/views/{client,source}.sql` (`security_barrier` views over `"ClientAccount"`, `"Agency"`, `"ClientDataSourceId"`, explicit columns; granted to writer and reader only), `analytics-db/migrations/0002_meta.sql` (tables `metric`, `fetch_run`, `source_watermark`, `source_day_status`; function `analytics_meta.tenant_client_keys()` `STABLE SECURITY DEFINER` with pinned `search_path`, executable by `analytics_tenant` only), `0003_dim.sql`, `0004_fact.sql`, `0005_agg.sql`, `0006_rls.sql` (policies `client_key = ANY ((SELECT analytics_meta.tenant_client_keys()))` for `analytics_tenant`; in the PG 13–14 fallback, RLS not forced on tables read through owner-rights views; permissive for reader/writer/backup), `0007_partitions.sql` (`analytics_meta.ensure_partitions()`), `0008_api_views.sql` (`security_invoker = true`; if VPS 1 is PG 13–14, the fallback views of analytics design §7)
- Create: main-DB migration: trigger on `"ClientDataSourceId"` rejecting DELETE and any change of its client
- Modify: `scripts/deploy-migrate.ts` (drop `analytics_meta` views → `prisma migrate deploy` → recreate views → analytics migrations)
- Test: `src/lib/analytics-store/__tests__/schema.integration.test.ts`

- [ ] **Step 1: Failing tests:** `ensure_partitions()` creates current + 3 months idempotently with leaf settings; out-of-range insert fails; no DEFAULT partition; tenant context A can't read agency B through any `analytics_api` view; **the tenant role can't select `analytics_meta.client`/`source` or the app tables**; missing context raises; reader sees all; `UPDATE "ClientAccount" SET "agencyId"` changes visibility immediately (Review Focus 1); deleting or re-assigning a `ClientDataSourceId` is rejected; a Prisma migration that alters a column the views use deploys cleanly through `deploy-migrate`; `pg_dump` as the backup role succeeds.
- [ ] **Step 2–4:** run, implement, run.
- [ ] **Step 5: Commit** `feat(analytics): identity views, partitioned tables, rls and api views`.

### Task C3: Load engine

**Files:** Create: `src/lib/analytics-store/load.ts`; Test: `src/lib/analytics-store/__tests__/load.integration.test.ts`

**Interfaces:** `loadWindow(input: { sourceId: number; table: FactTable; from: string; to: string; rows: FactRow[]; totals: TotalsRow[] }): Promise<{ rows: number }>` (analytics design §6 transaction).

- [ ] **Step 1: Failing tests:** same window twice → identical rows; fewer rows → missing ones removed and `analytics_agg.gsc_day` equals supplied totals (Review Focus 3); existing dictionary texts consume no identity values; two sources of one client load concurrently without overlap; `*_distinct` never summed.
- [ ] **Step 2–4:** run, implement, run.
- [ ] **Step 5: Commit** `feat(analytics): idempotent window loader with rollups`.

### Task C4: Fetchers

**Files:**
- Create: `src/lib/analytics-store/fetch/{gsc,ga4,ads,lsa,gbp,callrail,fb-ads,ghl}.ts`, `src/lib/analytics-store/fetch/rate-limit.ts` (bucket per API × `credentialKey`; GA4 per property with `returnPropertyQuota`)
- Test: `src/lib/analytics-store/fetch/__tests__/*.test.ts` (recorded fixtures)

**Interfaces:** each `fetchDay(source: SourceRow, day: string, login: ResolvedLogin | AgencyConnectionLogin): Promise<{ rows: FactRow[]; totals: TotalsRow[]; flags: QualityFlags }>`.

- [ ] **Step 1: Failing tests:** GSC parameters and deterministic cap; totals from a date-only request; position stored as `position × impressions`; `cost_micros` bigint, `conversions` numeric, Facebook spend converted to micros; two GSC properties → two sources (Review Focus 2); a 401 marks the login BROKEN; grey-account clients share one bucket.
- [ ] **Step 2–4:** run, implement, run.
- [ ] **Step 5: Commit** `feat(analytics): fetchers for all sources`.

### Task C5: Scheduling, backfill, retention, pre-launch fetch mode

**Files:**
- Create: `src/lib/analytics-store/jobs.ts` (nightly plan per re-pull windows; backfill max 2 concurrent, off-hours, paused when the disk/IO check is red; monthly detach-concurrently + drop + dictionary prune; personal fields nulled at 25 months; month-close `VACUUM (FREEZE, ANALYZE)`; weekly parent `ANALYZE`; partition monitor; `heartbeat()` per job)
- Modify: `src/instrumentation.ts` (with `OUTBOUND_MODE=off` and `ANALYTICS_FETCH=on`, start only the `analytics-fetch` worker and its planner), `CLAUDE.md` safe-mode line
- Test: `src/lib/analytics-store/__tests__/jobs.test.ts`, `src/__tests__/instrumentation-fetch-mode.test.ts`

- [ ] **Step 1: Failing tests:** nightly plan emits the exact windows; a third backfill waits; retention drops only partitions older than 16 months; personal fields nulled at 25 months with counts kept; `off` + `ANALYTICS_FETCH=on` starts only the fetch worker and no sender; HighLevel fetch is skipped unless `OUTBOUND_MODE=live` (its tokens are connected only at switch-over); a send refused in `off` leaves no queued email/job behind.
- [ ] **Step 2–4:** run, implement, run.
- [ ] **Step 5: Commit** `feat(analytics): scheduling, backfill, retention, pre-launch fetch mode`.

### Task C6: All clients read the store; magnet code removed

**Files:**
- Create: `src/lib/analytics-store/read.ts` (same return shapes the analytics pages consume today)
- Modify: analytics pages/components, Home KPIs, Monthly highlights, `src/lib/portal/reports.ts` (key on client), health score (skip absent sources)
- Delete: `src/lib/magnet/*` readers, `src/lib/magnet/clients-admin.ts` (`magnetExecute`), `src/lib/clients/sync-magnet.ts`, `tools/gbp-ingest/`; `magnetClientId` columns (Prisma migration); `MAGNET_DATABASE_URL*` from docs
- Test: `src/lib/analytics-store/__tests__/read.test.ts`, `src/lib/__tests__/no-magnet-db.test.ts`, portal report tests

- [ ] **Step 1: Failing tests:** every client's dashboard (Magnet's and a grey one) reads the store; `no-magnet-db.test.ts` fails on any import of the removed modules or reference to `MAGNET_DATABASE_URL`; "not connected" renders as such; health score ignores absent sources; agency B can't read agency A's report.
- [ ] **Step 2–4:** run, implement, run; browser check light and dark.
- [ ] **Step 5: Commit** `feat(analytics): all clients on the analytics store, magnet code removed`.

---

## Phase D: SEO Fixes and Content on the store

### Task D1: Search Console for SEO Fixes and Content topics

**Files:** Modify: `src/lib/seo-autopilot/gsc.ts`, `src/lib/seo-autopilot/fanout.ts`, `src/lib/blog/topics.ts`; Test: `gsc-store.test.ts`, `topics-store.test.ts`

- [ ] **Step 1: Failing tests:** any client with store data gets striking-distance queries and page metrics; feature gates enforced.
- [ ] **Step 2–4:** run, implement, run.
- [ ] **Step 5: Commit** `feat(seo,content): search console from the analytics store`.

---

## Phase E: Client email in the agency's name

### Task E1: Agency sender

**Files:** Modify: `prisma/schema.prisma` (`Agency.replyToEmail`, `Agency.clientEmailStartsAt`; `AgencyConnection.service` adds `GOOGLE_GMAIL`), `src/lib/platform/sender.ts`, `src/lib/gmail.ts` (Reply-To), `src/lib/email.ts` (`context` required for client-facing sends); Test: `src/lib/platform/__tests__/sender-agency.test.ts`

**Interfaces:** `pickSender(ctx: { clientAccountId?: string; projectId?: string; agencyId?: string }): Promise<{ kind: 'AGENCY_GMAIL'|'GREY_AS_AGENCY'; sender: GmailSender; fromName: string; replyTo?: string } | { kind: 'NONE'; reason: string }>`.

- [ ] **Step 1: Failing tests:** agency Gmail → AGENCY_GMAIL (Magnet included); else grey + `replyToEmail` → GREY_AS_AGENCY; no `replyToEmail` → NONE; grey not connected → NONE; `OUTBOUND_MODE=off` refuses.
- [ ] **Step 2–4:** run, implement, run.
- [ ] **Step 5: Commit** `feat(email): send client email as the agency`.

### Task E2: Lift the client silence; branded templates and client portal

**Files:** Modify: `src/lib/email.ts`, `src/lib/email-replies/{send,draft}.ts`, `src/actions/agents/project-invocation.ts:71`, `src/actions/task-emails.ts:72`, `src/actions/projects.ts`, `src/actions/invitations.ts:324`, `src/lib/onboarding/assign-client.ts:80`, `src/lib/agencies/portal-access.ts`, `src/components/emails/*`, client portal layout; `.claude/rules/white-label.md`, `CLAUDE.md` grey-label rule 3, 2026-11-28 spec §6.5; Create: `src/lib/agencies/client-email-notice.ts`; Test: rewrite `email-guard.test.ts`, extend `no-magnet-strings.test.ts`

- [ ] **Step 1: Failing tests:** a grey client receives task email, client update, email reply, report, portal invite and sign-in code, agency-branded with no "Magnet"; nothing before `clientEmailStartsAt`; every send passes `context`; agency B's client never uses agency A's sender; safe-mode refusal per send.
- [ ] **Step 2–4:** run, implement, run; browser check client portal light and dark.
- [ ] **Step 5: Commit** `feat(clients): client email and portal in the agency's name`.

---

## Phase F: Neutral social and video apps

### Task F1: Meta and YouTube on platform apps

**Files:** Modify: `src/lib/meta/oauth.ts`, `src/lib/meta/*` publish paths, `src/lib/youtube/oauth.ts`, `src/lib/youtube/upload.ts`, connect/callback routes (`PLATFORM_META_APP_*`, `PLATFORM_YOUTUBE_CLIENT_*`; unset → refuse; connections store `appId`; other-app connections flagged reconnect and refused for publishing); Test: `neutral-app.test.ts` (meta, youtube)

- [ ] **Step 1: Failing tests:** connect URLs use the platform app; unset → refused; an old-app connection refused with "reconnect needed".
- [ ] **Step 2–4:** run, implement, run.
- [ ] **Step 5: Commit** `feat(social): meta and youtube on neutral platform apps`.

---

## Phase G: Scale check (local)

### Task G1: Synthetic dataset and budgets

**Files:** Create: `prisma/seed-scale.ts` (scalability §3.10 volumes), `analytics-db/seed-scale.ts` (1/10 sample, ~40 M detail rows), `scripts/scale-check.ts` (server time and query count per hot page; `LOAD 'auto_explain'`; `EXPLAIN (ANALYZE, BUFFERS)`), `docs/superpowers/plans/2026-12-01-scale-checklist.md`

- [ ] **Step 1:** start a local Docker `postgres:17`; seed both; `ANALYZE`. (Never on VPS 1.)
- [ ] **Step 2: Run** `scripts/scale-check.ts`. Expected: hot pages p95 < 500 ms and ≤ 15 queries; analytics client dashboard p95 < 300 ms; nightly load extrapolated inside its window; retention < 30 min.
- [ ] **Step 3:** fix any miss with a failing budget test first; record results with the extrapolation.
- [ ] **Step 4: Commit** `docs: scale checklist results`.

## Jom's setup (parallel; slow approvals first)

1. Grey Google Ads manager account under team.marketing; apply for the platform's Ads API developer token.
2. Meta developer app under team.marketing (submit for review); YouTube OAuth client in the team.marketing Google Cloud project; publish the team.marketing OAuth app to production and start Google verification and the GBP API access request (operations §11a).
3. VPS 1, **before Phase C**: confirm the PostgreSQL version (`psql -c "select version();"`; ≥ 15 uses the main RLS design, 13–14 the fallback views), `max_connections` (`psql -c "show max_connections;"`), free disk (`df -h`); create `platform_staging` and later `platform_prod` (empty) and the roles per `docs/runbooks/db-roles-and-network.md`.
4. Choose a backup target (operations design §6); until then nothing is backed up.
5. Harden `info@team.marketing`; escrow secrets in Vaultwarden.
6. In prod, before go-live: Magnet connects its own Google, Ads manager, Gmail, Meta, HighLevel and CallRail on its agency page; analytics backfill runs with `ANALYTICS_FETCH=on`.
