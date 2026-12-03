# Operator Console Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Give the platform team a "Platform health" home, an onboarding matrix, agency-first navigation, an agency workspace banner and Discord alerts, so the team view stops feeling like MagnetOS.

**Architecture:** A platform-only `PlatformIssue` table holds every open and resolved problem. One reconcile function rebuilds it from current state with set-based queries. It runs on demand when the data is older than 15 minutes (single-flight), after Fix actions, and from the scheduler in live mode. Pages read only that table plus a few counts. Navigation changes live in the pure `buildSidebarNav`.

**Tech Stack:** Next.js 16 App Router (Server Components + Server Actions), Prisma 7 / PostgreSQL, the analytics store reader (`src/lib/analytics-store/`), node-cron scheduler, Jest.

**Spec:** `docs/superpowers/specs/2026-12-03-operator-console-design.md`

## Global Constraints

- **Who sees what:**
  - Team pages require `auth()` with role ADMIN, MANAGER or MEMBER.
  - **All three roles see and land on Health and Onboarding.** Only ADMIN sees Settings.
  - Fix links to admin-only pages render only for ADMIN.
  - CLIENT and AGENCY users are unaffected.
- **Agency switcher:**
  - It is display scope only: `getAgencyScope()` in `src/lib/agencies/scope.ts` (cookie `agency-scope`). Never access control.
  - With a scope set, Health and Onboarding show only that agency.
- **What's wanted:** health must never read "all clear" while a login, analytics source or automation is failing. Skipped analytics sources count against health.
- **Never on screen:** no team screen shows "Magnet" or "MagnetOS". Magnet is treated like any other agency.
- **Out of scope** (Jom, 2026-12-03): HighLevel and CallRail. No health items, onboarding columns or alerts for them.
- **Onboarding services:**
  - Required for every client: `GOOGLE_GBP`, `GOOGLE_GSC`, `GOOGLE_GA`, website (`ClientAccount.website`), Drive (`ClientAccount.clientDrive`).
  - Only when used: `GOOGLE_ADS`, LSA (Ads id listed in `ClientAccount.lsaCustomerId`, agency has `tool:lsa`).
  - A client can mark Ads or LSA "not used".
- **Alerts:**
  - Discord channel key `platform-health`, env `DISCORD_WEBHOOK_PLATFORM_HEALTH`.
  - At most one digest per hour. A problem re-alerts once it has been unresolved for 24 h (`lastAlertedAt`).
  - Sent only via `notifyDiscord` (which obeys `OUTBOUND_MODE`), so nothing goes out while `OUTBOUND_MODE=off`.
- **Scale:** at 100 agencies × 75 clients the Health page loads in about 1 s or less.
  - Reconcile uses set-based queries, with no per-client loops.
  - Lists are grouped by agency and kind, capped at 10 rows per group with "and N more".
- **No raw data from the magnet DB.** Analytics health reads `analytics_meta` through the store's reader login only.
- **UI:** semantic tokens, works in light and dark mode, `<main className="app-canvas">` stays the only scroll container.
- **Routes:** no route is removed. Old URLs keep working.
- **Migrations:** written with the Write tool (never PowerShell `Set-Content`), applied only to `platform_*` databases. New models go in `PLATFORM_ONLY_MODELS` (`src/lib/tenant/model-paths.ts`).

## Review Focus

1. **One broken login fans out to several analytics sources:** expect exactly one problem row (the login), not one per source. Test in Task 3.
2. **A problem is fixed, then the page is reloaded within 15 minutes:** expect it gone. Fix actions call `reconcileSubject` and pages call `ensureFreshIssues`. Test in Task 3.
3. **Two team members open Health at the same moment when the data is stale:** expect one reconcile run, not two. Single-flight; test in Task 3.
4. **Agency with zero clients or no logins at all:** expect a row in the agencies table and a "not set up" state, not a crash or a green "OK". Test in Task 4.
5. **Every source skipped (e.g. the grey account disconnected):** expect Health to show problems, never "All clear". Test in Task 3.

---

### Task 1: Problem table and "not used" services

**Files:**
- Modify: `prisma/schema.prisma` (new model `PlatformIssue`; `ClientAccount.unusedServices String[] @default([])`)
- Create: `prisma/migrations/20261210000000_operator_console/migration.sql`
- Modify: `src/lib/tenant/model-paths.ts` (add `"PlatformIssue"` to `PLATFORM_ONLY_MODELS`)
- Test: `src/lib/platform-health/__tests__/model.test.ts`

**Interfaces:**
- Produces:
  - Prisma model `PlatformIssue { id String @id @default(cuid()); kind String; agencyId String?; clientAccountId String?; subjectKey String @unique; message String; fixHref String?; adminOnlyFix Boolean @default(false); firstSeenAt DateTime @default(now()); lastSeenAt DateTime; resolvedAt DateTime?; lastAlertedAt DateTime? }`, with `@@index([resolvedAt, agencyId])`.
  - `kind` is one of `LOGIN_BROKEN | GREY_NOT_CONNECTED | ANALYTICS_FAILING | ANALYTICS_STALE | AUTOMATION_FAILED | CLIENT_EMAIL_OFF`.
  - `ClientAccount.unusedServices` (values `GOOGLE_ADS`, `LSA`).

- [ ] **Step 1: Write the failing test.** `model.test.ts` asserts:
  - `PLATFORM_ONLY_MODELS` contains `"PlatformIssue"`;
  - the Prisma DMMF has `PlatformIssue` with a unique `subjectKey`;
  - `ClientAccount.unusedServices` is a scalar list defaulting to `[]`.
- [ ] **Step 2: Run** `npx jest src/lib/platform-health/__tests__/model.test.ts`. Expected: FAIL.
- [ ] **Step 3: Add** the model, the field and the migration SQL. Apply with `npx prisma migrate deploy`, only after confirming `.env` points at `platform_dev`. Then run `npx prisma generate`.
- [ ] **Step 4: Run** the test plus `npm run test:fk-indexes` through the analytics test runner. Expected: PASS. Every FK gets an index if the retention or FK test demands it.
- [ ] **Step 5: Commit** `feat(health): problem table and unused services`.

### Task 2: One sender rule without network (`senderState`)

**Files:**
- Modify: `src/lib/platform/sender.ts`
- Test: `src/lib/platform/__tests__/sender-state.test.ts`

**Interfaces:**
- Produces:
  - `senderStateFromRows(input: { replyToEmail: string | null; agencyGmail: { status: string; oauthClientIdOk: boolean } | null; greyConnected: boolean }): { kind: "AGENCY_GMAIL" | "GREY_AS_AGENCY" | "NONE"; reason?: string }`. Pure.
  - `senderStatesForAgencies(agencyIds: string[]): Promise<Map<string, ReturnType<typeof senderStateFromRows>>>`. Three set-based queries, no network.
- `pickSender` must decide its kind with `senderStateFromRows` before doing any network work, so there is one rule. The existing `pickSender` tests must still pass unchanged.

- [ ] **Step 1: Write failing tests.**
  - Own Gmail CONNECTED → `AGENCY_GMAIL`.
  - Own Gmail BROKEN → `NONE` with reason "Agency Gmail is broken: reconnect it". No grey fallback.
  - No own Gmail, grey connected, `replyToEmail` set → `GREY_AS_AGENCY`.
  - Grey connected, no `replyToEmail` → `NONE`, "Agency has no reply-to address for client email".
  - Nothing connected → `NONE`, "Agency sender not connected".
  - Old OAuth client (`oauthClientIdOk:false`) → treated as BROKEN.
  - `senderStatesForAgencies` issues a constant number of queries for 3 agencies vs 30 (counting Prisma mock).
- [ ] **Step 2: Run** `npx jest src/lib/platform/__tests__/sender-state.test.ts src/lib/platform/__tests__/sender*.test.ts`. Expected: new tests FAIL, old tests PASS.
- [ ] **Step 3: Implement** both functions and refactor `pickSender` to use `senderStateFromRows`.
- [ ] **Step 4: Run** the same command. Expected: all PASS.
- [ ] **Step 5: Commit** `refactor(sender): pure sender state shared by pickSender and health`.

### Task 3: Reconcile engine

**Files:**
- Create: `src/lib/platform-health/reconcile.ts`, `src/lib/platform-health/collect.ts`
- Test: `src/lib/platform-health/__tests__/reconcile.test.ts`, `src/lib/platform-health/__tests__/reconcile.integration.test.ts` (npm script `test:health`, added to CI after "Retention rules")

**Interfaces:**
- Consumes: `PlatformIssue` (Task 1); `senderStatesForAgencies` (Task 2); `freshnessReport` / store reader from `src/lib/analytics-store/jobs.ts`.
- Produces:
  - `type IssueDraft = { kind: string; agencyId: string | null; clientAccountId: string | null; subjectKey: string; message: string; fixHref: string | null; adminOnlyFix: boolean }`
  - `collectIssues(): Promise<IssueDraft[]>` (in `collect.ts`)
  - `reconcileIssues(now?: Date): Promise<{ opened: number; resolved: number; open: number }>`
  - `reconcileSubject(subjectKey: string): Promise<void>`
  - `ensureFreshIssues(maxAgeMs = 15 * 60_000): Promise<void>`, single-flight per process.

**Collectors and subject keys** (one set-based query each):

| Kind | Source | Subject key |
|---|---|---|
| LOGIN_BROKEN | `ClientConnection`, `AgencyConnection`, `PlatformConnection` with `status = "BROKEN"`, or a Google `oauthClientId` that isn't the platform client | `login:<table>:<id>` |
| GREY_NOT_CONNECTED | no `PlatformConnection` for service `GOOGLE` | `grey:GOOGLE` |
| ANALYTICS_FAILING | watermark `lastError` set on the latest run, excluding sources whose login is already a LOGIN_BROKEN subject | `analytics:<sourceKey>` |
| ANALYTICS_STALE | `loadedThrough` older than the expected date by more than 2 days (C5 freshness) | `stale:<sourceKey>` |
| AUTOMATION_FAILED | latest `SkillRun` per (clientAccountId, automationId) in the last 7 days is `FAILED` or `TIMEOUT` | `run:<clientAccountId or none>:<automationId>` |
| CLIENT_EMAIL_OFF | `senderStatesForAgencies` kind `NONE` | `sender:<agencyId>` |

- Skip HighLevel and CallRail sources.
- Messages are plain words, e.g. "Google login broken: refresh refused", "GA4 failing since 3 Dec: permission denied".

**Upsert rules:**
- New subject → create.
- Present → `lastSeenAt = now`, clear `resolvedAt`.
- Open but absent → `resolvedAt = now`.
- A reopened subject keeps `firstSeenAt` only if it was resolved less than 1 h ago. Otherwise reset `firstSeenAt` and `lastAlertedAt`.

**Steps:**
- [ ] **Step 1: Write failing unit tests** in `reconcile.test.ts`, with mocked collectors and Prisma:
  - a new draft opens one row;
  - a missing draft resolves it;
  - a reappearing draft within 1 h keeps `firstSeenAt`;
  - two concurrent `ensureFreshIssues()` calls run `reconcileIssues` once;
  - `ensureFreshIssues` does nothing when the last reconcile is under 15 min old.
- [ ] **Step 2: Write failing integration tests** in `reconcile.integration.test.ts`, on a real database with two agencies (A, B):
  - a client in A with a BROKEN `ClientConnection` and 3 GA/GSC sources skipped → exactly one LOGIN_BROKEN row, no ANALYTICS rows for those sources;
  - B's agency Gmail BROKEN → CLIENT_EMAIL_OFF for B;
  - no grey row → GREY_NOT_CONNECTED;
  - a later COMPLETED `SkillRun` resolves an earlier FAILED one;
  - every source skipped → open count > 0;
  - query count constant for 2 vs 20 clients.
- [ ] **Step 3: Run** both tests. Expected: FAIL.
- [ ] **Step 4: Implement** `collect.ts` and `reconcile.ts`.
  - Track the last reconcile time in memory per process. Fall back to `max(lastSeenAt)` on boot.
  - Register `reconcileIssues` in `src/lib/scheduler.ts` every 15 minutes. It only runs where schedulers run (live). Off mode relies on `ensureFreshIssues`.
- [ ] **Step 5: Run** both tests plus `npx tsc --noEmit`. Expected: PASS.
- [ ] **Step 6: Commit** `feat(health): problem reconcile engine`.

### Task 4: Platform health page

**Files:**
- Create: `src/app/(dashboard)/health/page.tsx`, `src/lib/platform-health/read.ts`, `src/components/health/NeedsAttention.tsx`, `src/components/health/AgenciesHealthTable.tsx`, `src/components/health/OnboardingSummary.tsx`
- Modify: `src/app/(dashboard)/dashboard/page.tsx` (redirect ADMIN, MANAGER and MEMBER to `/health`; CLIENT unchanged)
- Test: `src/lib/platform-health/__tests__/read.test.ts`, `src/app/(dashboard)/health/__tests__/page.test.tsx`

**Interfaces:**
- Consumes: `ensureFreshIssues` (Task 3); `onboardingSummary` (Task 5, see below). Until Task 5 lands, Task 4 renders the onboarding block from `onboardingSummary` imported from `src/lib/platform-health/onboarding.ts`. Build Task 5 before Task 4 if executing strictly in order.
- Produces:
  - `readHealth(scope: { agencyId: string | null; role: "ADMIN" | "MANAGER" | "MEMBER" }): Promise<{ needsAttention: Array<{ agencyId: string | null; agencyName: string; kind: string; items: Array<{ id: string; message: string; clientName: string | null; since: Date; fixHref: string | null }>; more: number }>; agencies: Array<{ id: string; name: string; clients: number; logins: number; analytics: number; automations: number; clientEmail: "ON" | "NOTICE" | "OFF"; noticeEndsAt: Date | null; setUp: boolean }> }>`
  - `fixHref` is null when `adminOnlyFix` is set and the role isn't ADMIN.

**Steps:**
- [ ] **Step 1: Write failing tests.**
  - `readHealth` groups by agency and kind and caps 10 per group with `more`.
  - A MEMBER gets `fixHref: null` on admin-only items.
  - Scope `agencyId` limits rows to that agency.
  - An agency with zero clients appears with `setUp: false` and counts 0, not "OK".
  - The page shows "All clear" only when `needsAttention` is empty and the open count is 0.
  - The `/dashboard` redirect for MEMBER goes to `/health`.
- [ ] **Step 2: Run** `npx jest src/lib/platform-health src/app/(dashboard)/health`. Expected: FAIL.
- [ ] **Step 3: Implement** the page, laid out as spec §5.2:
  - page title "Platform health";
  - Needs attention, then Onboarding, then Agencies;
  - `since` shown as "since 3 Dec";
  - the page calls `ensureFreshIssues()` before `readHealth`.
- [ ] **Step 4: Run** the tests. Expected: PASS. Check `/health` in a browser in light and dark mode on platform_dev.
- [ ] **Step 5: Commit** `feat(health): platform health home`.

### Task 5: Onboarding matrix

**Files:**
- Create: `src/lib/platform-health/onboarding.ts`, `src/app/(dashboard)/health/onboarding/page.tsx`, `src/components/health/OnboardingMatrix.tsx`, `src/actions/onboarding-services.ts`
- Test: `src/lib/platform-health/__tests__/onboarding.test.ts`, `src/actions/__tests__/onboarding-services.test.ts`

**Interfaces:**
- Produces:
  - `type CellState = "CONNECTED" | "MISSING" | "BROKEN" | "NOT_USED" | "NOT_APPLICABLE"`
  - `onboardingMatrix(scope: { agencyId: string | null }): Promise<Array<{ agencyId: string; agencyName: string; clients: Array<{ id: string; name: string; cells: Record<"GOOGLE_GBP"|"GOOGLE_GSC"|"GOOGLE_GA"|"WEBSITE"|"DRIVE"|"GOOGLE_ADS"|"LSA", CellState>; complete: boolean }> }>>`
  - `onboardingSummary(scope): Promise<Array<{ agencyId: string; agencyName: string; complete: number; total: number }>>`
  - Server action `setServiceUnused(clientAccountId: string, service: "GOOGLE_ADS" | "LSA", unused: boolean): Promise<{ ok: true } | { ok: false; error: string }>`. ADMIN or MANAGER only. Validates input. `revalidatePath("/health/onboarding")`.

**Cell rules:**

| Service | CONNECTED | BROKEN | MISSING | Other |
|---|---|---|---|---|
| GBP / GSC / GA | an active, unreleased `ClientDataSourceId` exists for the service | its resolved login is BROKEN | no id | |
| WEBSITE | `website` set | | otherwise | |
| DRIVE | `clientDrive` set | | otherwise | |
| GOOGLE_ADS | as GBP | as GBP | as GBP | NOT_USED if in `unusedServices` |
| LSA | an Ads id listed in `lsaCustomerId` | | otherwise | NOT_USED if in `unusedServices`; NOT_APPLICABLE when the agency lacks `tool:lsa` |

- "BROKEN" for GBP, GSC and GA comes from open LOGIN_BROKEN problems.
- `complete` = all five required cells CONNECTED.

**Steps:**
- [ ] **Step 1: Write failing tests.**
  - A client with GBP, GSC and GA ids, a website and Drive is complete. Ads MISSING doesn't affect it.
  - A client missing Drive is incomplete.
  - LSA is NOT_APPLICABLE without `tool:lsa`.
  - `setServiceUnused` refuses MEMBER and refuses a service other than GOOGLE_ADS or LSA.
  - The summary counts 61/75-style totals per agency.
  - Scope filters to one agency.
- [ ] **Step 2: Run** `npx jest src/lib/platform-health/__tests__/onboarding.test.ts src/actions/__tests__/onboarding-services.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** the library, the page (filter "only clients with something missing", agency checklist header per spec §5.3) and the action.
- [ ] **Step 4: Run** the tests. Expected: PASS. Check in a browser in light and dark mode.
- [ ] **Step 5: Commit** `feat(health): onboarding matrix`.

### Task 6: Agency-first navigation, workspace banner, agency health summary

**Files:**
- Modify: `src/components/shared/sidebar-nav.ts`, `src/components/shared/sidebar.tsx`, `src/app/(dashboard)/layout.tsx`, `src/components/admin/agencies/AgencyDetail.tsx`
- Create: `src/components/shared/AgencyWorkspaceBanner.tsx`
- Test: `src/components/shared/__tests__/sidebar-nav.test.ts` (extend), `src/components/shared/__tests__/agency-workspace-banner.test.tsx`

**Interfaces:**
- Consumes: `readHealth` (Task 4), `getAgencyScope()`.
- Produces: `buildSidebarNav` returns the groups in this order for team roles: `primary` (Health `/health`, Agencies `/admin/agencies`, Onboarding `/health/onboarding`, Clients `/analytics/clients`, Analytics `/analytics`), `troubleshoot` (Content `/tools/content`, GBP `/tools/gbp`, SEO Fixes `/tools/seo-fixes`, LSA `/tools/lsa`, Projects `/projects`, Templates `/templates`, My Tasks `/my-tasks`), `settings` (ADMIN only: Users, System, WhatsApp, Onboarding templates `/admin/onboarding`, plus anything not hidden by `src/lib/platform/modules.ts`).

**Steps:**
- [ ] **Step 1: Write failing tests.**
  - MEMBER sees Health, Agencies and Onboarding first, and no `settings` group.
  - ADMIN sees `settings`.
  - Hidden modules stay hidden.
  - CLIENT nav is unchanged (snapshot of the current CLIENT output).
  - The banner renders "You're working in <name>" with Preview as agency (ADMIN only) and Back to all agencies, only when a scope is set.
  - The agency page shows the health rows for that agency.
- [ ] **Step 2: Run** `npx jest src/components/shared`. Expected: FAIL.
- [ ] **Step 3: Implement.**
  - The banner sits in the dashboard layout above `<main>` content, inside the scroll container.
  - "Back to all agencies" calls `setAgencyScope(null)`.
- [ ] **Step 4: Run** the tests. Expected: PASS. Check in a browser in light and dark mode with and without a scope.
- [ ] **Step 5: Commit** `feat(console): agency-first navigation and workspace banner`.

### Task 7: Discord alerts digest

**Files:**
- Modify: `src/lib/notifications/discord.ts` (channel key `platform-health` → `DISCORD_WEBHOOK_PLATFORM_HEALTH`), `src/lib/scheduler.ts`, `docs/environment-variables.md`
- Create: `src/lib/platform-health/alerts.ts`
- Test: `src/lib/platform-health/__tests__/alerts.test.ts`

**Interfaces:**
- Consumes: `PlatformIssue`, `notifyDiscord`.
- Produces: `sendHealthDigest(now?: Date): Promise<{ sent: boolean; count: number }>`.
  - Picks open issues with `lastAlertedAt` null, or with `lastAlertedAt < now − 24h` and `firstSeenAt < now − 24h`.
  - Sends one message grouped by agency, max 25 lines plus "and N more".
  - Sets `lastAlertedAt = now` only on a successful send.
  - Scheduled hourly at minute 20 (`20 * * * *`).

**Steps:**
- [ ] **Step 1: Write failing tests.**
  - New issues are sent once.
  - The same issues an hour later are not resent.
  - An issue unresolved past 24 h is resent once.
  - Resolved issues are never sent.
  - With `OUTBOUND_MODE=off`, `notifyDiscord` refuses: `sent:false`, `lastAlertedAt` unchanged.
  - The message never contains "Magnet" unless it is an agency's name.
- [ ] **Step 2: Run** `npx jest src/lib/platform-health/__tests__/alerts.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement**, add the cron and document the env var in `docs/environment-variables.md`.
- [ ] **Step 4: Run** the tests, `npx tsc --noEmit`, `npm run lint` (baseline 46) and full `npx jest`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(health): Discord alert digest`.
- [ ] **Step 6:** Update `CLAUDE.md`'s feature index with a rules section (e.g. `.claude/rules/platform-health.md` with `paths:` frontmatter). Commit `docs: platform health rules`.

**Execution order:** 1 → 2 → 3 → 5 → 4 → 6 → 7.
