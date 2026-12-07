# Monthly client report, standing link and monthly email: implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Each client gets:
- a standing report link the agency can copy any time;
- a monthly report that the AI drafts, the agency edits and publishes, and that is emailed with a fresh link;
- live, agency-style analytics on the link.

**Architecture:**
- `ClientReportLink` gains an encrypted token, so the current link can be shown again.
- A new tenant model `ClientMonthlyReport` holds a frozen JSON snapshot per client and month. A drafting service builds it from stored analytics and work, and the sidecar writes its text.
- The client link renders published content in the existing Overview / Work views, and a server-fed read-only copy of the agency's per-client analytics in the Analytics view.
- Email goes through `sendEmail` with the client context. A daily cron drafts reports on each client's report day.

**Tech stack:** Next.js 16 App Router (server components and server actions), Prisma 7 + Postgres, Jest, React Email, node-cron, the Claude Code sidecar (`runSidecarPrompt`).

**Spec:** `docs/superpowers/specs/2026-12-06-monthly-client-report-design.md` (read it with this plan; section numbers below refer to it).

## Global constraints

- **Commands:** run npm, prisma and jest only with `.env` on `platform_dev` and `OUTBOUND_MODE=off` (it is locally). Jest: `npx jest <paths> --forceExit --testPathIgnorePatterns=/node_modules/ --testPathIgnorePatterns=/[.]claude/`.
- **Migrations:** write `migration.sql` with the Write tool (never PowerShell). Create with `npx prisma migrate dev --create-only --name <name>`, then `npx prisma migrate dev`. Never stage `prisma/migrations/migration_lock.toml` or `.claude/rules/.impeccable/`.
- **Commits:** stage specific files only. Lowercase prefix. Trailer `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`. Never push.
- **Portal code** reaches the database only through `tenantDb(agencyId)`. `ClientReportLink` stays platform-only (`@/lib/prisma`, callers authorize first). `ClientMonthlyReport` goes in `TENANT_MODELS` (`src/lib/tenant/model-paths.ts`, path `["clientAccount", "clientAccountId", "ClientAccount"]`) and in retention `src/lib/retention/rules.ts` as `OWNED`.
- **Auth for every new action** (`src/actions/agency-workspace.ts`, a "use server" file: never `export type { X }` without `from`):
  - Writes: `scope: "portal" | "team"`. Portal goes through `requirePortalWrite()`, team through `authorizeAddClients(agencyId, null)` (active ADMIN/MANAGER), via the existing `authorizeForClient`.
  - Reads that preview may do use `portalAuth()` plus a `tenantDb` ownership check (portal) or `authorizeAddClients` (team).
  - Another agency's id → `"Forbidden"`.
- **LLM text** only through `runSidecarPrompt({ runId, skillName: "monthly-report", prompt })`. No API fallback; on failure use the template text.
- **Client email** only through `sendEmail({ …, context: { clientAccountId } })`, without `kind: "requested"`.
- **Client surfaces** never show "Magnet", "MagnetOS", "Reporting CEO", "Agency SEO", `info@team.marketing` or brand red; only `--report-accent`.
- **UI:** semantic tokens, light and dark, sentence case, `min-h-[44px]` tap targets, `app-canvas` is the only scroll container.
- **Copy (exact):**
  - "Report link copied"
  - "New link"
  - "The old link keeps working for 30 days."
  - "Turn off"
  - "Make report link"
  - "Report ready"
  - "Draft report"
  - "Redraft with AI"
  - "Refresh numbers"
  - "Publish"
  - "Publish and email client"
  - "Email client"
  - "Unpublish"
  - "Add the client's email on the Clients page"
  - "Email is off on this server"
  - "Your agency's email starts on {Mon D}"
  - "Your agency's email isn't set up yet"
  - "This report changed. Reload to see the latest."
  - Email subject: "Your {Month} report from {brandName}"
  - Email button: "See your report"
- **Constants:** link grace `ROTATION_GRACE_DAYS = 30`; field limits verdict 140, summary 600, improved line 160 (max 5), work line title 200, coming up 2,000, note 2,000; cron `"0 13 * * *"` UTC.

## Review focus

1. **An old link after its 30 days** (or a turned-off one) opens the same neutral `NotActive` page and never errors. Test in Task 1.
2. **AI output that is invalid JSON, too long, contains a URL or a blocked brand word**, or a sidecar that is down → template text, `aiError` set, never a thrown draft. Test in Task 7.
3. **A month with no stored data or no work** → a draft with empty headline and work, and preview and link render without crashing (no "0" shown for a missing source). Test in Task 6 and Task 9.
4. **Two staff saving the same draft** → the second save with a stale `expectedUpdatedAt` is refused with "This report changed. Reload to see the latest." Test in Task 8.
5. **Junk `?month=` / `?source=` / `?window=` on `/r/`** → falls back to the defaults (latest published, overview source, 30 days), never a 500. Test in Task 4 and Task 9.

---

### Task 1: Standing link in the links library

**Files:**
- Modify: `prisma/schema.prisma` (`ClientReportLink`: add `tokenEnc String?`)
- Create: `prisma/migrations/<timestamp>_report_link_token_enc/migration.sql`
- Modify: `src/lib/reports/links.ts`
- Test: `src/lib/reports/__tests__/links.test.ts`

**Interfaces:**
- Produces:
  - `ROTATION_GRACE_DAYS = 30`
  - `issueReportLink(clientAccountId: string, agencyId: string, createdById: string): Promise<{ id: string; url: string }>`: stores `tokenEnc = encryptKey(token)` and `expiresAt: null`. The expiry parameter is removed; update callers.
  - `currentReportLink(agencyId: string, clientAccountId: string, now?: Date): Promise<{ id: string; url: string; createdAt: Date } | null>`: the newest row with `tokenEnc` not null, `revokedAt` null, `expiresAt` null; decrypts with `decryptKey`. A decrypt failure returns null and logs without the token.
  - `expireOtherLinks(agencyId: string, clientAccountId: string, keepId: string, now?: Date): Promise<number>`: every row of the client except `keepId` with `revokedAt` null and (`expiresAt` null or > now + grace) gets `expiresAt = now + 30 days`. Legacy rows without `tokenEnc` are included. Returns the count.
  - `revokeLinkNow(linkId: string, now?: Date)`: the existing `revokeReportLinkById`, kept under its current name.
  - `reportUrl(token: string): string`: the base URL + `/r/` + token, factored out of `issueReportLink`.

- [ ] **Step 1: Write failing tests** in `links.test.ts` (prisma mocked as the file already does):
  - `issueReportLink stores tokenEnc that decrypts to the token in the url` (set `AGENT_ENCRYPTION_KEY` to 64 hex chars in the test).
  - `currentReportLink returns the newest active link with tokenEnc and skips rows with expiresAt, revokedAt or no tokenEnc`.
  - `expireOtherLinks sets expiresAt to now+30d on other active links, legacy included, and leaves keepId and an earlier expiry alone`.
  - `resolveReportLink returns null 30 days after rotation` (expiresAt = now+30d; resolve at now+30d+1ms → null; at now+29d → link).
- [ ] **Step 2:** Run `npx jest src/lib/reports/__tests__/links.test.ts …` → FAIL.
- [ ] **Step 3:** Add the column. Create the migration with `--create-only`, check that the SQL is only `ALTER TABLE "ClientReportLink" ADD COLUMN "tokenEnc" TEXT;`, then apply it.
- [ ] **Step 4:** Implement the functions above. `createReportLink` in `src/actions/agency-workspace.ts` is changed in Task 2; for now, drop its expiry argument pass-through so `tsc` passes.
- [ ] **Step 5:** Run the tests → PASS. Run `npx tsc --noEmit` → clean.
- [ ] **Step 6: Commit** `feat(reports): standing report link stored encrypted`.

### Task 2: Link actions and the report link panel

**Files:**
- Modify: `src/actions/agency-workspace.ts`
- Modify: `src/components/agency-workspace/ReportLinkPanel.tsx`
- Modify: `src/app/(portal)/portal/clients/[clientId]/page.tsx` and `src/app/(dashboard)/admin/agencies/[agencyId]/clients/[clientId]/page.tsx` (pass `current`)
- Test: `src/actions/__tests__/report-links-actions.test.ts`

**Interfaces:**
- Consumes: Task 1.
- Produces (actions):
  - `getReportLinkUrl(clientAccountId: string, scope?: Scope): Promise<{ url: string; created: boolean } | { url: null; reason: "preview" }>`:
    - Returns the current link if there is one.
    - Otherwise makes one (needs write) and calls `expireOtherLinks` for the new id.
    - In portal preview with no current link, returns `{ url: null, reason: "preview" }` (copy of an existing link is allowed in preview).
  - `rotateReportLink(clientAccountId: string, scope?: Scope): Promise<{ url: string }>`: issue, then `expireOtherLinks(keep = new id)`.
  - `revokeReportLink`: unchanged.
  - `createReportLink`: removed. Its callers move to `getReportLinkUrl`.
- `ReportLinkPanel` props: `{ clientAccountId; current: { url: string; createdAt: string } | null; links: ReportLinkRow[]; readOnly; readOnlyNote?; scope? }`. The pages compute `current` with `currentReportLink` after their existing auth.

- [ ] **Step 1: Write failing tests** in `report-links-actions.test.ts`:
  - `getReportLinkUrl returns the current link without issuing`.
  - `getReportLinkUrl issues and expires others when none is current`.
  - `getReportLinkUrl in preview with no link returns reason preview and issues nothing`.
  - `rotateReportLink issues a new link and expires the rest`.
  - `agency B gets Forbidden for agency A's client on getReportLinkUrl and rotateReportLink`.
  - `team MEMBER is Forbidden; ADMIN works with scope team`.
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Implement the actions.
- [ ] **Step 4:** Rebuild the panel to spec §1:
  - The current link in a read-only `Input` with Copy and Open (`target="_blank" rel="noopener noreferrer"`).
  - "New link" with a confirm dialog that says "The old link keeps working for 30 days."
  - "Turn off" (revoke current).
  - "Make report link" when there is none.
  - "Old links" `<details>` with states "Works until {date}", "Turned off {date}", "Expired {date}".
  - Remove the expiry input and the "shown once" copy.
  - Read-only: Copy and Open still work; the other buttons are disabled with the note.
- [ ] **Step 5:** Run tests → PASS. `npx tsc --noEmit` → clean.
- [ ] **Step 6: Commit** `feat(agency-workspace): see, copy and rotate the client's report link`.

### Task 3: Copy buttons on the Clients table and the team board

**Files:**
- Create: `src/components/agency-workspace/CopyReportLinkButton.tsx`
- Modify: `src/components/analytics/clients/ClientsTable.tsx` (Actions cell, portal host only)
- Modify: `src/components/agency-workspace/ClientBoard.tsx` (row, `scope="team"` when `host === "team"`, else portal)
- Test: `src/components/agency-workspace/__tests__/CopyReportLinkButton.test.tsx`

**Interfaces:**
- Consumes: `getReportLinkUrl` (Task 2).
- Produces: `<CopyReportLinkButton clientAccountId: string; scope: "portal" | "team"; businessName: string />`:
  - Icon button, `aria-label="Copy report link for {businessName}"`, 44×44.
  - On click it writes with `navigator.clipboard.write([new ClipboardItem({ "text/plain": promise-of-Blob })])` when `ClipboardItem` exists, else `writeText` after the await.
  - On success: toast "Report link copied".
  - On a clipboard failure: a `Dialog` with the URL selected and a Copy button.
  - On `reason: "preview"`: toast "No report link yet. Preview is read-only."

- [ ] **Step 1: Write failing tests** (jsdom, `@testing-library/react` as in the sibling tests; mock the action and `sonner`):
  - `copies the url and toasts Report link copied`.
  - `shows the dialog with the url when the clipboard write rejects`.
  - `preview with no link toasts and opens no dialog`.
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Implement and place the button in both tables.
- [ ] **Step 4:** Run the component tests plus `src/components/agency-workspace/__tests__/ClientBoard.test.ts` and `src/components/analytics/clients/__tests__` → PASS.
- [ ] **Step 5: Commit** `feat(agency-workspace): copy report link from the clients table and board`.

### Task 4: Live agency-style analytics on the client link

**Files:**
- Create: `src/lib/reports/live-analytics.ts`
- Create: `src/components/client-report/ClientAnalyticsView.tsx`
- Modify: `src/components/client-report/views.ts` (`LinkFor` gains `source?` and `window?`; `pickSource`, `pickWindow`)
- Modify: `ClientReportView.tsx` (the analytics view uses `ClientAnalyticsView`; `AnalyticsView.tsx` is deleted once unused)
- Modify: the agency components that need a client-facing switch: `SourceHeader.tsx`, the source views and `OverviewOneClient.tsx`. Add `clientFacing?: boolean`, which hides subtitles, "Open in" links, CTAs and re-run buttons. Spend stays visible (Jom).
- Modify: `src/app/r/[token]/page.tsx`, `src/app/(client)/my-report/page.tsx`, and both preview pages (`…/clients/[clientId]/report/page.tsx`) to pass `source` and `window`.
- Test: `src/lib/reports/__tests__/live-analytics.test.ts`, `src/components/client-report/__tests__/views.test.ts`; extend `src/app/r/__tests__/no-platform-brand.test.ts`.

**Interfaces:**
- Produces:
  - `type ClientSource = "overview" | "gsc" | "ga" | "gbp" | "google" | "fb" | "lsa" | "calls" | "ghl"`
  - `type ClientWindow = "7d" | "30d" | "mtd"`
  - `pickSource(v: unknown, available: ClientSource[]): ClientSource`: junk or unavailable → `"overview"`.
  - `pickWindow(v: unknown): ClientWindow`: junk → `"30d"`.
  - `getClientLiveAnalytics(agencyId: string, clientAccountId: string, window: ClientWindow, now?: Date): Promise<ClientLiveAnalytics | null>`:
    - Returns `{ windowLabel; kpis: OverviewKpis; detailed: DetailedAnalytics; highlights: ClientHighlights; links: PlatformLinks; sources: ClientSource[] }`.
    - null when the store is unset or the client isn't the agency's.
    - Built from `loadPortalStoreClients(agencyId, { clientId })`, `storeAccessFor([c], { team: false })`, `readKpis`, `readDetailed(q, [c], win, name, { live: false })`, `readClientHighlights(c, access, now)`, `platformLinks(c)`, and `resolveWindow` from `@/lib/analytics/window`.
    - `sources` is derived from links, plus `calls` when `detailed.ghlCalls` has rows, plus `ghl` only when `highLevelAvailable()`.
  - `<ClientAnalyticsView data: ClientLiveAnalytics | null; source: ClientSource; window: ClientWindow; linkFor: LinkFor />`:
    - Source tabs and window chips as links (`linkFor({ view: "analytics", source, window })`).
    - The body is `OneClientBody` (overview) or the matching source view with `clientFacing`. `LsaView` gets `customerIds: []`.
    - null data → "No data yet".
    - No verdict, no explanation text.

- [ ] **Step 1: Write failing tests:**
  - `pickSource falls back to overview for junk and unavailable sources`; `pickWindow falls back to 30d`.
  - `getClientLiveAnalytics returns null for another agency's client` (mock `loadPortalStoreClients` → []).
  - `getClientLiveAnalytics lists calls only when ghlCalls has rows and ghl only when HighLevel is available`.
  - `getClientLiveAnalytics passes live:false to readDetailed`.
  - `no-platform-brand` covers `ClientAnalyticsView.tsx` and the new copy.
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Implement the lib, the view and the `clientFacing` props.
- [ ] **Step 4:** Wire the pages. In `view=all` (PDF), render the analytics overview at 30 days.
- [ ] **Step 5:** Run the tests and `npx tsc --noEmit` → PASS / clean.
- [ ] **Step 6: Commit** `feat(client-report): live agency-style analytics on the client link`.

### Task 5: The monthly report model and store

**Files:**
- Modify: `prisma/schema.prisma`:
  - `enum MonthlyReportStatus { DRAFT PUBLISHED }`
  - `model ClientMonthlyReport` with the fields in spec §2, `@@unique([clientAccountId, month])`, `@@index([clientAccountId, status])`, relation on `ClientAccount`.
- Create: the migration (Write tool).
- Modify: `src/lib/tenant/model-paths.ts`, `src/lib/retention/rules.ts`.
- Create: `src/lib/reports/monthly/content.ts`, `src/lib/reports/monthly/store.ts`.
- Test: `src/lib/reports/monthly/__tests__/content.test.ts`, `store.integration.test.ts` (pattern: `src/lib/reports/__tests__/work-items.integration.test.ts`).

**Interfaces:**
- Produces in `content.ts`:
  - `type ReportContentV1 = { v: 1; headline: { key: HeadlineKey; label: string; value: number; prev: number | null; shown: boolean }[]; verdict: string; summary: string; improved: string[]; work: { kind: WorkKind | "MANUAL"; title: string; url: string | null; doneOn: string; hidden: boolean }[]; comingUp: string; note: string; goals: ReportGoals | null }`
  - `parseContent(json: unknown): ReportContentV1`: a zod schema with the limits in Global constraints; throws on a bad shape.
  - `cleanEdits(input: unknown, current: ReportContentV1): ReportContentV1`:
    - Accepts the editable fields only (verdict, summary, improved, headline `shown`, work `hidden` and added MANUAL lines, comingUp, note).
    - Trims and enforces limits; `http(s)` URLs only, max 2,000 characters.
    - Numbers and goals always come from `current`.
- Produces in `store.ts` (all through `tenantDb(agencyId)`):
  - `getMonthlyReport(agencyId, clientAccountId, month): Promise<MonthlyReportRow | null>`
  - `listMonthlyReports(agencyId, clientAccountId, months: string[])`
  - `createDraft(agencyId, clientAccountId, month, period: { start: string; end: string }, content, meta: { aiDraftedAt: Date | null; aiError: string | null; userId: string | null })`
  - `saveDraftContent(agencyId, id, content, userId, expectedUpdatedAt: string)`: throws `ReportConflictError` when stale.
  - `publish(agencyId, id, userId)`
  - `unpublish(agencyId, id)`: throws when `sentAt` is set.
  - `markSent(agencyId, id, to: string[])`
  - `markSendError(agencyId, id, reason)`
  - `latestPublished(agencyId, clientAccountId): Promise<{ month: string } | null>`
  - `getPublishedContent(agencyId, clientAccountId, month): Promise<{ content: ReportContentV1; publishedAt: Date; periodStart: string; periodEnd: string } | null>`
  - `MonthlyReportRow` = the row with `content: ReportContentV1` and dates as ISO strings.

- [ ] **Step 1: Write failing tests:**
  - content: `cleanEdits keeps numbers and goals from current`; `cleanEdits clips verdict to 140 and drops a 6th improved line`; `cleanEdits rejects a javascript: url`; `parseContent rejects v:2`.
  - store (integration, two agencies): `agency B cannot read or publish agency A's report`; `saveDraftContent with a stale expectedUpdatedAt throws ReportConflictError`; `unpublish refuses a sent report`; `latestPublished ignores drafts`.
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Schema, migration, tenant paths, retention, then implementation.
- [ ] **Step 4:** Run → PASS; `npx tsc --noEmit` clean; also run `src/lib/tenant/__tests__` and `src/lib/retention/__tests__` (they check that every model is listed).
- [ ] **Step 5: Commit** `feat(reports): ClientMonthlyReport model and store`.

### Task 6: Period snapshot (numbers and work for a chosen period)

**Files:**
- Create: `src/lib/reports/monthly/snapshot.ts`
- Modify: `src/lib/reports/work-done.ts` (add the range variant; `readWorkDone` calls it for its month)
- Test: `src/lib/reports/monthly/__tests__/snapshot.test.ts`, extend `src/lib/reports/__tests__/work-done.test.ts`

**Interfaces:**
- Produces:
  - `readWorkDoneRange(agencyId, clientAccountId, from: string, to: string, opts?)`: same output and options as `readWorkDone`, inclusive dates.
  - `periodWindow(start: string, end: string): WindowRange`: current = start..end+1, prior = the same number of days just before.
  - `buildSnapshot(agencyId: string, clientAccountId: string, period: { start: string; end: string }, now?: Date): Promise<{ headline: ReportContentV1["headline"]; improvedCandidates: string[]; work: ReportContentV1["work"]; comingUp: string; notesSeed: string; goals: ReportGoals | null; clientName: string; brandName: string }>`
    - Headline from `readKpis` + GBP calls over `periodWindow`, the same five keys and labels as `buildHeadline` (`calls`, `leads`, `gscClicks`, `sessions`, `gbpActions`), max 4. A key whose source isn't linked or has no stored rows is left out (never 0).
    - `improvedCandidates` from `buildImprovements` with the `FLOORS` in `live-report.ts` (export them).
    - Work from `readWorkDoneRange(…, { includeHidden: true })`, with hidden items as `hidden: true`.
    - `comingUp` from `getPlan`.
    - `notesSeed` from that month's `ClientReportNote` bodies, newest first, joined by a blank line.
    - `goals` from `readGoals`.
    - Each part goes through `section()`: a failure gives an empty part, never a throw.
  - Period validation `validPeriod(start, end, month, now)`: start ≤ end, end ≤ today, both within `month` or the month before it. Else throws `"Pick dates in this month or the one before"`.

- [ ] **Step 1: Write failing tests:**
  - `periodWindow for Nov 1–30 has a 30-day prior Oct 2–31`.
  - `buildSnapshot leaves out sources that aren't linked and never returns a 0 for them`.
  - `buildSnapshot with no data and no work returns empty headline and work`.
  - `buildSnapshot marks hidden work items hidden`.
  - `readWorkDoneRange returns only items between from and to`.
  - `validPeriod rejects an end after today and a start two months back`.
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Implement (mock store readers as in `live-window.test.ts` / `client-report.test.ts`).
- [ ] **Step 4:** Run → PASS.
- [ ] **Step 5: Commit** `feat(reports): period snapshot for monthly reports`.

### Task 7: AI draft through the sidecar

**Files:**
- Create: `src/lib/reports/monthly/draft.ts`
- Test: `src/lib/reports/monthly/__tests__/draft.test.ts`

**Interfaces:**
- Consumes: `buildSnapshot`, `createDraft`, `getMonthlyReport`, `saveDraftContent` (Tasks 5–6).
- Produces:
  - `buildPrompt(s: Snapshot, period): string`: business name, goal and strategy, the headline with prior values, improvement candidates, up to 30 work titles, the plan.
    - Rules in the prompt: plain words to the business owner, second person, the agency speaking as "we", no platform, tool or vendor names, no URLs.
    - Output only JSON `{"verdict": string, "summary": string, "improved": string[], "comingUp": string}`.
  - `parseAiText(raw: string): { verdict; summary; improved; comingUp } | { error: string }`:
    - Takes the first `{…}` block, then zod.
    - Rejects a URL (`/https?:\/\//i`) or a blocked word: case-insensitive `magnet`, `magnetos`, `reporting ceo`, `agency seo`, `team.marketing`, `claude`, `anthropic`, `openai`, `chatgpt`, `semrush`, `dataforseo`.
    - Clips to the limits.
  - `templateText(s: Snapshot, month: string)`: `buildVerdict({ live: false, month, headline })`, summary `""`, improved = first 5 candidates, comingUp = `s.comingUp`.
  - `draftMonthlyReport(agencyId: string, clientAccountId: string, month: string, opts?: { period?: { start: string; end: string }; userId?: string | null; now?: Date }): Promise<{ id: string; aiError: string | null }>`:
    - Creates, or replaces the AI text of, a DRAFT. On replace, keeps hidden flags and added MANUAL lines.
    - Refuses a PUBLISHED row ("Unpublish first").
    - The default period is the whole `month`.
    - Never throws for an AI failure.

- [ ] **Step 1: Write failing tests** (mock `@/lib/agents/skills/sidecar`):
  - `parseAiText accepts valid JSON wrapped in prose`.
  - `parseAiText rejects invalid JSON, a URL, and the word Magnet`.
  - `draft uses template text and sets aiError when the sidecar throws`.
  - `draft uses template text when the sidecar returns too-long text` (clipped, not rejected: assert verdict length ≤ 140).
  - `redraft keeps hidden work and added manual lines`.
  - `redraft of a published report throws Unpublish first`.
  - `prompt contains no agency-internal ids and names the business`.
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Implement. `runId` is `monthly-report:{clientAccountId}:{month}:{Date.now()}`.
- [ ] **Step 4:** Run → PASS.
- [ ] **Step 5: Commit** `feat(reports): AI-drafted monthly report through the sidecar`.

### Task 8: Report actions

**Files:**
- Modify: `src/actions/agency-workspace.ts`
- Test: `src/actions/__tests__/monthly-report-actions.test.ts`

**Interfaces:**
- Consumes: Tasks 5–7.
- Produces (all take `scope: Scope = "portal"` last):
  - `draftReport(clientAccountId, month, period?)` → `{ id, aiError }`
  - `saveReport(clientAccountId, id, edits: unknown, expectedUpdatedAt: string)` → `{ updatedAt }`.
    - Works on DRAFT and on PUBLISHED reports. A published one is edited in place: same month, `sentAt` kept, no email.
    - A conflict throws the exact copy "This report changed. Reload to see the latest."
  - `refreshReportNumbers(clientAccountId, id)`: replaces headline values, work items and goals from a new snapshot; keeps text, `shown` flags by key, `hidden` flags by kind + title + date, and MANUAL lines.
  - `publishReport(clientAccountId, id)`
  - `unpublishReport(clientAccountId, id)`
  - Each calls `revalidateClientPages`. Email actions come in Task 11.

- [ ] **Step 1: Write failing tests:**
  - `agency B gets Forbidden on every action for agency A's client`.
  - `preview gets Preview is read-only`.
  - `saveReport maps ReportConflictError to the reload copy`.
  - `refreshReportNumbers keeps the verdict and hidden flags`.
  - `unpublishReport refuses a sent report`.
  - Add the new exports to `use-server-exports.test.ts` if it lists them.
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run → PASS.
- [ ] **Step 5: Commit** `feat(agency-workspace): monthly report actions`.

### Task 9: Published reports on the client link

**Files:**
- Create: `src/lib/reports/monthly/to-report.ts`
- Modify: `OverviewView.tsx`, `WorkView.tsx`, `ReportHeader.tsx`, `views.ts`, `src/lib/reports/client-report.ts` (new loader), `src/app/r/[token]/page.tsx`, `src/app/(client)/my-report/page.tsx`, both preview pages
- Test: `src/lib/reports/monthly/__tests__/to-report.test.ts`, `src/components/client-report/__tests__/published-views.test.tsx`, `src/lib/reports/__tests__/client-report.test.ts`

**Interfaces:**
- Consumes: `getPublishedContent`, `latestPublished`, `listMonthlyReports` (Task 5).
- Produces:
  - `ClientReport` gains `published: { summary: string; improved: string[]; comingUp: string; note: string; publishedAt: string; periodLabel: string } | null` and `publishedMonths: string[]`.
  - `publishedToReport(base: ClientReport, row): ClientReport`:
    - Sets `headline` = shown headline items, `verdict`, `workDone.items` from non-hidden work, `goals`, and `published`.
    - Sets `live` and `liveFallback` to null and `notes` to `[]`.
  - `loadClientLinkReport(agencyId, clientAccountId, monthParam: string | undefined, now?): Promise<ClientReport>`:
    - No param → latest published, else live.
    - `"now"` → live.
    - A valid month (`pickMonth` against `lastMonths()`) → published if it exists, else `getClientReport`.
    - Junk → same as no param.
  - `reportLink` always writes `month` when one is given, `"now"` included. With no month it writes none (= default).
  - In published mode:
    - `OverviewView` shows the period line ("{periodLabel}"), verdict, headline, summary paragraph, What improved (`published.improved`, subtitle "Compared with the period before"), What we did, goal progress, Coming up (`published.comingUp`), and A note from your team (`published.note`, signed "{brandName}, {publishedAt date}").
    - `WorkView` shows the same comingUp and note.
  - `ReportHeader` marks published months in the picker; the label is the month name.

- [ ] **Step 1: Write failing tests:**
  - `loadClientLinkReport with no month opens the latest published report`.
  - `with month=now opens live`.
  - `with a past month without a published report uses getClientReport`.
  - `with junk month behaves like no month`.
  - `publishedToReport hides headline items with shown false and hidden work`.
  - `OverviewView in published mode renders summary, improved, coming up and the note signed with the brand` (renderToStaticMarkup).
  - `published view with empty headline and no work renders without a 0`.
  - `reportLink keeps month=now`.
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Implement and wire the four pages to `loadClientLinkReport`.
- [ ] **Step 4:** Run these tests plus `src/components/client-report/__tests__` and `src/app/r/__tests__` → PASS.
- [ ] **Step 5: Commit** `feat(client-report): the link shows the latest published monthly report`.

### Task 10: Report tab on the client pages

**Files:**
- Create: `src/components/agency-workspace/MonthlyReportEditor.tsx` (client component), `src/lib/reports/monthly/tab-data.ts`
- Modify:
  - `src/lib/agency-workspace/client-setup.ts` (`ClientTab` adds `"report"`)
  - `ClientPageTabs.tsx`
  - both client pages: add the tab after This month; remove `ReportNotes` from This month; remove `PortalReports` / `getPortalReport` from Results; delete files left unused
  - `src/actions/portal-clients.ts` (`listPortalClientAccounts` rows gain `reportReady: boolean`)
  - `ClientsTable.tsx` (pill)
  - `src/lib/agency-workspace/board.ts` + `ClientBoard.tsx` (`reportReady` on rows, pill)
- Test: `src/lib/reports/monthly/__tests__/tab-data.test.ts`, `src/components/agency-workspace/__tests__/MonthlyReportEditor.test.tsx`, update `client-page-tabs.test.ts`

**Interfaces:**
- Consumes: Tasks 8–9.
- Produces:
  - `loadReportTab(agencyId, clientAccountId, monthParam: string | undefined, now?)`: returns `{ month; months: { month: string; state: "none" | "draft" | "published" | "sent"; at: string | null }[]; row: MonthlyReportRow | null; preview: ClientReport | null; defaultPeriod: { start; end } }`.
    - Months are the last 6 complete months, newest first. The default month is last month.
    - `preview` = `publishedToReport` of the row (draft or published).
  - `reportReady` = last month's row exists with status DRAFT.
  - `<MonthlyReportEditor scope clientAccountId data readOnly hasContactEmail />`:
    - Month chips with state labels ("Draft", "Published {Mon D}", "Sent {Mon D}").
    - With no row: "Draft report" + period date inputs.
    - Otherwise the editor (fields in spec §2) and the preview, using `OverviewView` / `WorkView` with `embedded` inside a bordered card. Side by side at ≥1024px; a "Preview" toggle below that.
    - Explicit "Save" with an unsaved-changes `beforeunload` guard.
    - When `row.aiError` is set, a muted line: "Written from a template; the AI draft wasn't available".
    - Buttons per state as in spec §2. "Publish and email client" and "Email client" call Task 11's actions (render them disabled until Task 11 lands, then wire them).
  - Tab badge "Draft ready"; Clients table and board pill "Report ready".

- [ ] **Step 1: Write failing tests:**
  - `loadReportTab defaults to last month and labels states`.
  - `pickClientTab accepts report`.
  - `editor save sends expectedUpdatedAt and shows the reload copy on conflict`.
  - `read-only editor disables every action`.
  - `email button disabled with the contact-email copy when hasContactEmail is false`.
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run the tests above plus `src/components/agency-workspace/__tests__` and `src/actions/__tests__/portal-clients.test.ts` → PASS. `npx tsc --noEmit`, `npm run lint` → clean.
- [ ] **Step 5: Commit** `feat(agency-workspace): Report tab to draft, edit and publish the monthly report`.

### Task 11: Monthly report email with link rotation

**Files:**
- Create: `src/lib/email-templates/monthly-report.tsx`, `src/lib/reports/monthly/send.ts`
- Modify: `src/actions/agency-workspace.ts` (`publishAndEmailReport`, `emailReport`), `MonthlyReportEditor.tsx` (wire the buttons and the recipients dialog)
- Test: `src/lib/reports/monthly/__tests__/send.test.ts`; extend `src/actions/__tests__/white-label-sends.test.ts` and `src/app/r/__tests__/no-platform-brand.test.ts` (the template)

**Interfaces:**
- Consumes: Task 1 (`issueReportLink`, `expireOtherLinks`, `revokeLinkNow`), Task 5 (`markSent`, `markSendError`), `sendEmail`, `OutboundBlockedError`, `getAgencyClientEmailNotice` (or whatever `src/lib/agencies/client-email-notice.ts` exports for the start date).
- Produces:
  - `sendMonthlyReport(agencyId, clientAccountId, reportId, userId, now?): Promise<{ ok: true; to: string[] } | { ok: false; reason: string }>`:
    1. Report must be PUBLISHED and unsent; client `contactEmail` required (else the reason "Add the client's email on the Clients page").
    2. `issueReportLink`.
    3. `sendEmail({ to: contactEmail, cc: ccEmails, subject, react: MonthlyReportEmail, text, context: { clientAccountId } })`.
    4. Success → `expireOtherLinks(keep = new)` and `markSent`.
    5. `{ success: false }` or a thrown `OutboundBlockedError` → `revokeLinkNow(new)` and `markSendError`. Reasons: `OutboundBlockedError` → "Email is off on this server"; `noSender` → "Your agency's email isn't set up yet"; the notice not over → "Your agency's email starts on {Mon D}"; `blocked` → "This email address can't receive this agency's mail"; else "Couldn't send the email".
  - `MonthlyReportEmail({ brand, month, verdict, headline, work, url })`: `withEmailBrand`; the button "See your report"; plain-text twin `monthlyReportText(...)`.
  - Actions: `publishAndEmailReport(clientAccountId, id, scope)` publishes then sends; `emailReport(clientAccountId, id, scope)` sends only. Both return the send result; they never throw for a refusal.

- [ ] **Step 1: Write failing tests:**
  - `OUTBOUND_MODE=off refuses: no email, new link revoked, old link untouched, reason Email is off on this server`.
  - `noSender revokes the new link and returns the setup copy`.
  - `success expires the old links with 30 days and records sentTo`.
  - `missing contactEmail sends nothing and issues no link`.
  - `a sent report cannot be sent again`.
  - white-label: `agency A's report email uses context clientAccountId of A's client` and `agency B cannot email agency A's report`.
  - The template contains the brand name, the url, and none of the blocked words.
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Implement, then wire the editor (the recipients dialog lists `contactEmail` + `ccEmails` before sending; a refusal shows the reason inline).
- [ ] **Step 4:** Run → PASS.
- [ ] **Step 5: Commit** `feat(reports): email the published monthly report with a fresh link`.

### Task 12: Draft on the report day

**Files:**
- Create: `src/lib/reports/monthly/schedule.ts`
- Modify: `src/lib/scheduler.ts`
- Test: `src/lib/reports/monthly/__tests__/schedule.test.ts`

**Interfaces:**
- Produces:
  - `isReportDay(reportDay: number | null, today: Date): boolean`: UTC; a day past month end counts on the last day.
  - `draftDueReports(now?: Date): Promise<{ drafted: number; failed: number }>`:
    - Finds active clients (`status: "ACTIVE"`, `agencyId` set) with `isReportDay` true and no `ClientMonthlyReport` for last month.
    - Drafts each with `draftMonthlyReport(agencyId, id, lastMonth, { userId: null, now })`, through `createLimiter(2)`.
    - Each failure is logged and counted, never thrown. A system job, so it reads prisma directly like the other jobs and writes through the store.
  - Cron `"0 13 * * *"` with `{ timezone: "UTC" }`, logging `[Scheduler] monthly report drafts: drafted=… failed=…`.

- [ ] **Step 1: Write failing tests:**
  - `isReportDay 31 is true on Feb 28 2027 and false on Feb 27`.
  - `isReportDay null is false`.
  - `draftDueReports skips clients that already have last month's report`.
  - `draftDueReports counts a failure and keeps going`.
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Implement and register the cron.
- [ ] **Step 4:** Run → PASS.
- [ ] **Step 5: Commit** `feat(reports): draft monthly reports on each client's report day`.

### Task 13: Docs and full verification

**Files:**
- Modify: `.claude/rules/agency-workspace.md` (replace the shared-link "shown once" text; add the Report tab, the monthly report, the standing link, the live client analytics and the email; stay under 40,000 characters), `.claude/rules/email.md` (one line for the monthly report email).

- [ ] **Step 1:** Update the docs.
- [ ] **Step 2:** Run `npx tsc --noEmit`, `npm run lint`, and jest over `src/lib/reports src/components/client-report src/components/agency-workspace src/actions src/app/r src/lib/tenant src/lib/retention`. All clean and passing; failures that already exist on `staging` are listed, not hidden.
- [ ] **Step 3:** Browser check with `npm run dev` (via `.claude/launch.json`), light and dark, desktop and phone (375px):
  - Portal Clients table copy button.
  - Client page Setup link panel (copy, new link, old links).
  - Report tab: draft (sidecar unset locally → template draft with `aiError` shown as "Written from a template; the AI draft wasn't available"), edit, save, publish, "Publish and email client" refused with "Email is off on this server".
  - `/r/<token>`: opens the published report, month picker, Analytics tabs and windows, Save as PDF.
  - Team agency board copy button.
- [ ] **Step 4: Commit** `docs: monthly client report rules`.
