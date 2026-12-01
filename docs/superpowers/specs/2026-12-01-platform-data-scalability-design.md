# Platform data scalability: the main application database

Status: design, 2026-12-01; revision 3 after an independent principal-DBA review and a principal DevOps/database review of the whole system (findings accepted; see "Review changes"). Jom: "apply the same standard not just on analytics but across the grey label system too … scalable and it will not cause too much lag when the data is huge in the future." Companions: `2026-12-01-platform-operations-design.md` (server, deploys, monitoring; wins on operations), `2026-12-01-analytics-store-design.md`, `2026-12-01-grey-client-parity-design.md`.

**Starting point:** `platform_prod` is created empty and Magnet Marketing is onboarded fresh; nothing comes from MagnetOS (CLAUDE.md). Magnet is a regular agency.

## 1. Target and principles

**Target:** 100 agencies, ~2,000 client accounts, ~2,000 active projects, ~100 K tasks a year (~300 K in 3 years), ~50 users online; p95 server time < 500 ms on hot pages; no query that scales with total history.

**Rules every query and table follows:**
1. **Bounded reads:** lists paginate (keyset); dashboards aggregate in SQL; child collections become counts.
2. **Indexed access paths:** every foreign key has a plain index led by its columns; hot-path filters and sorts are covered; retention time columns are indexed.
3. **Set-based work:** no query inside a loop over rows.
4. **Tenant key near hot rows, enforced by the database.**
5. **Every growing table has a retention rule** or a stated reason to keep it.
6. **State, not strings:** completion is a typed column maintained by the database.
7. **Bounded connections and time** per login role.
8. **Measured** at target size before launch.
9. **Built for today's size, designed for the next step:** work that only pays off at a scale we don't have yet (multi-instance, partitioning the main DB) is designed with a trigger, not built.

## 2. Findings (survey, 2026-12-01)

| # | Severity | Finding |
|---|---|---|
| 1 | Critical | `POST /api/notifications/check` (every tab, on mount and every 5 min): unbounded overdue-task query, then one `notification.findFirst` per task on unindexed columns; a new OVERDUE notification per stale task per day. ~1.7 s on a small dev DB. |
| 2 | Critical | Dashboard "Pulse" (`src/app/(dashboard)/dashboard/page.tsx:176-340`) loads every open task, every active project with all tasks, every task completed in 12 months. |
| 3 | Critical | Unindexed FKs on the core path: `ClientAccount.agencyId`, `Task.projectId/columnId/creatorId`, `Column.projectId`, `Comment.taskId` (no index at all), `Subtask.taskId/assigneeId`, `SubtaskLink.subtaskId`, `Overview*.overviewId`, `ProjectMessageAttachment.messageId`, `CallrailLead.clientAccountId`, `VideoProject.clientAccountId`, `SkillRun.clientAccountId`, `Notification/Reminder/EmailQueue/ActivityLog.taskId`; `Task.dueDate` unindexed. |
| 4 | High | "Done" decided by `column.name` text. |
| 5 | High | No retention on GhlWebhookEvent (JSON payloads, 5–20 M rows/yr), Notification, ActivityLog, EmailQueue, MuseAuditLog, AgentMessage, WhatsappMessage, VaultAudit, EmailVerificationCode. |
| 6 | High | One `pg` pool of 10 with default settings (`src/lib/prisma.ts:15`). |
| 7 | High | My Tasks (`src/actions/tasks.ts:539`) unbounded with every comment, subtask and link. |
| 8 | Medium | `Project.agencyId` missing; tenant filters walk 2–4 hops. |
| 9 | Medium | Projects list unpaginated. |
| 10 | Medium | Single-instance assumptions (scheduler flag, in-memory broadcasters, in-process lock, in-memory rate limit). Fine for one instance; blocks a second. |
| 11 | Low | No vector index in the current baseline; `contains` searches without trigram indexes. |

## 3. Design

### 3.1 Indexes
- An index for every FK in finding 3, the hot-path composites in §3.4, and retention time columns (`GhlWebhookEvent(processedAt)`, `WhatsappMessage(timestamp)`, `MuseAuditLog(createdAt)`, `Notification(createdAt)`, `EmailVerificationCode(expiresAt)`).
- **A test fails when any FK lacks a covering plain index** (`pg_constraint` vs `pg_index`, excluding partial and expression indexes). Runs in CI.
- `pg_trgm` GIN on `Project.name` and template names (trusted extension, no restart; opclass `extensions.gin_trgm_ops` if installed in `extensions`).
- Before launch these are plain transactional migrations (prod is empty). After launch, the conventions in §3.9 apply.

### 3.2 Tenant key: `Project.agencyId`
- `Project.agencyId` (NOT NULL, indexed), **kept equal to its client's agency by a composite foreign key**: `ClientAccount UNIQUE (id, agencyId)`; `Project (clientAccountId, agencyId) → ClientAccount (id, agencyId) ON UPDATE CASCADE ON DELETE RESTRICT`. Moving a client cascades to its projects in the same statement; the FK check locks the parent row, so a concurrently created project can't keep the old agency.
- Projects without a client (an agency's internal projects) must carry an explicit `agencyId`; there is no default agency.
- Deleting a client archives it and its projects (no re-homing, no cascade delete).
- Tasks, columns, subtasks, comments and activity reach `Project.agencyId` in one hop (`project: { agencyId }`); the tenant layer gains a "nearest carrier" notion (`TENANT_MODELS[m].carrier`). `Task.agencyId` is **not** added: at ~300 K tasks a one-hop join on an indexed `projectId` is cheap. Trigger to add it: a measured hot query over budget because of that join.

### 3.3 Completion as state, maintained by the database
- `Column.isDone boolean`; `Task.completedAt timestamptz` set/cleared by a `BEFORE INSERT OR UPDATE OF "columnId"` trigger on Task, and an `AFTER UPDATE OF "isDone"` trigger on Column updates its tasks. Every code path (kanban, bulk, REST, MCP, WhatsApp, templates) gets it for free.
- Partial index `Task (dueDate, id) WHERE completedAt IS NULL`; index `Task (projectId, completedAt)`.
- Name-based "done" checks are removed.

### 3.4 Hot paths
- **Overdue notifications:** one scheduled job every 15 min with set-based SQL. `Notification.dueDate` added; partial unique index `(userId, taskId, dueDate) WHERE type = 'OVERDUE'`; raw `INSERT … SELECT … ON CONFLICT ("userId","taskId","dueDate") WHERE type = 'OVERDUE' DO NOTHING`. A changed due date notifies again; the same due date never does. `/api/notifications/check` becomes a read (unread count + newest 20). Reminders move into the same job.
- **Dashboard:** Pulse numbers and the 12-month completed trend come from aggregate SQL on indexed columns (`GROUP BY date_trunc('week', completedAt)` scoped by agency/project). No rollup table: at this size the aggregate takes milliseconds. Trigger for a rollup: the aggregate over budget on the scale dataset.
- **My Tasks:** keyset pagination on `(coalesce(dueDate, 'infinity'), id)` with an encoded cursor (not Prisma's id cursor), 50 per page, counts instead of collections, open tasks by default.
- **Projects list:** keyset on `(name, id)`, trigram search, per-column counts by one `groupBy` over the page's ids.
- **Query budget tests** per hot page (Prisma query events), tenant-layer queries included.

### 3.5 Retention
Code-defined rules, nightly, batched (`DELETE … WHERE id IN (SELECT id … ORDER BY <time> LIMIT 5000)`, short pauses, `lock_timeout` set):

| Table | Rule |
|---|---|
| GhlWebhookEvent | `payload` nulled 30 days after `processedAt`; row deleted after 90 days |
| EmailQueue | sent/failed deleted after 90 days |
| EmailVerificationCode, PasswordResetToken | deleted 1 day after expiry |
| Notification | read: 90 days; unread: 365 days; OVERDUE kept while its task is open |
| MuseAuditLog | `responseBody` nulled after 30 days; row deleted after 180 days |
| AgentMessage | with its conversation; AGENTS_TAB conversations idle 2 years deleted |
| WhatsappMessage, ActivityLog | 24 months |
| VaultAudit | 2 years |
| SkillRun, BlogContentRun, VideoRun, SeoScan, MapGridRun | large JSON/log fields nulled after 180 days; rows kept |

- Main-database partitioning is deferred: Prisma needs the partition key in the primary key; batched retention keeps every table bounded. Trigger: a table > 50 M rows or retention > 30 min a night.
- Per-table autovacuum tuning on delete-heavy tables; `fillfactor 90` on Task and Notification for HOT updates.

### 3.6 Connections and timeouts
- Timeouts per login role (`ALTER ROLE … SET statement_timeout`, `idle_in_transaction_session_timeout = '60s'`): web 15 s, jobs 5 min, migrations 0. Budget in the operations design §5.3.
- `src/lib/prisma.ts`: `max` from `DB_POOL_MAX` (default 10), `idleTimeoutMillis 30000`, `connectionTimeoutMillis 5000`.

### 3.7 Single instance now; multi-instance designed
One app process runs web, workers and schedules (as today). The second-instance design, built only when the operations design §12 trigger fires: separate worker service (`PROCESS_ROLE=web|worker`), schedules as BullMQ job schedulers (Redis guarantees one run per tick), Redis pub/sub for live updates, Redis/lease-based locks and rate limits, PgBouncer in transaction mode (timeouts already per role; tenant settings transaction-local), uploads moved to object storage first.

### 3.8 Vector search
Exact per-client search while every client has < 100 K chunks; HNSW with pgvector ≥ 0.8 `hnsw.iterative_scan` beyond that (a server package change, planned with the server move).

### 3.9 Migration conventions after launch
Expand → migrate → contract; `SET lock_timeout = '5s'` in every DDL migration; batched backfills (5–10 K rows) then `VACUUM (ANALYZE)`; constraints `NOT VALID` then `VALIDATE`; `SET NOT NULL` after a validated CHECK; large-table indexes as single-statement `CREATE INDEX CONCURRENTLY` migration files followed by an `indisvalid` check; partial indexes and triggers listed in `prisma/raw-objects.ts` so the CI drift check allows them. Rollback = redeploy the previous image and fix forward; data recovery is the backups' job.

### 3.10 Measurement
- Synthetic dataset `prisma/seed-scale.ts` (100 agencies, 2,000 clients, 2,000 projects, 300 K tasks, 1 M activity rows, 2 M notifications, 3 M WhatsApp messages), loaded **into a local Docker Postgres**, never VPS 1 (operations design §8).
- Evidence: slow-query log, `auto_explain` via `LOAD` per session, `EXPLAIN (ANALYZE, BUFFERS)` on the hot queries.
- Budgets: hot pages p95 < 500 ms server time, ≤ 15 queries per request.

## 4. Upstream (MagnetOS) note
These changes touch inherited code (dashboard, tasks, notifications, scheduler), so `git merge upstream/staging` conflicts more there. Accepted (my call): MagnetOS stops at switch-over. If MagnetOS slows before then, the notification-check fix is the one to port to `mm-tracker` first.

## 5. White label
Performance changes only; isolation gets stronger (database-enforced `Project.agencyId`, one-hop filters). Magnet is a regular agency, so there is no house exception in tenant paths. No new sends; no Magnet server-setting logins.

## Review changes
- Revision 2 (principal DBA): one `CONCURRENTLY` index per file with validity checks; composite FKs instead of propagation triggers; no re-homing on client delete; exactly-once ticks; per-role timeouts; written connection budget; OVERDUE keyed by due date; completion triggers; null-safe keyset; retention indexes; fillfactor; migration safety; raw-SQL drift allow-list.
- Revision 3 (principal DevOps/DB, whole system): prod starts empty, so pre-launch migrations are plain and the online-migration machinery applies only after launch; `Task.agencyId`, `TaskDailyStat`, the worker split, PgBouncer, pub/sub, leases and claim rows deferred with triggers; the `agency_magnet` CHECK removed (Magnet is a regular agency); scale test moved off VPS 1; `PROCESS_ROLE` naming aligned with the infra spec.
