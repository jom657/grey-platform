# Agency client page tabs: implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Regroup the agency's client page, and the team's client page, into three tabs (This month, Results, Setup). The page gets a setup checklist line, an adaptive starting tab, a portal report-day action and a "See what the client sees" preview.

**Architecture:**
- A pure `clientSetupSteps()` computes the checklist. A pure `pickClientTab()` chooses the tab. Both are rendered by small server components (`SetupChecklist`, `ClientPageTabs`).
- Both pages load the same data as today plus a few counts, then render only the open tab's sections.
- Two preview routes render the existing `ClientReportView` for the agency.

**Tech stack:** Next.js 16 App Router server components, Prisma via `tenantDb`, Tailwind 4 semantic tokens, Jest with `renderToStaticMarkup`.

**Spec:** `docs/superpowers/specs/2026-12-06-client-page-tabs-design.md`

## Global constraints

- Portal code reaches the database only through `tenantDb(agencyId)`, never `@/lib/prisma`.
- Semantic tokens only (`bg-card`, `text-foreground`, `text-muted-foreground`, `border-border`, `text-primary`). Both light and dark modes. Sentence case.
- Tap targets: `min-h-[44px]`. The root font is 15px, so `min-h-11` is only 41px.
- No platform brand on agency-facing pages ("Magnet", "MagnetOS", "Reporting CEO", "Agency SEO", "team.marketing").
- `<main className="app-canvas">` stays the only scroll container: no `overflow-auto` on page wrappers.
- Commits: lowercase prefix (`feat(agency-workspace): …`), stage specific files, trailer `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`. Never stage `prisma/migrations/migration_lock.toml` or `.claude/rules/.impeccable/`.
- Jest: `npx jest <paths> --forceExit --testPathIgnorePatterns=/node_modules/ --testPathIgnorePatterns=/[.]claude/`

## Review focus

1. **Junk or array `?tab=` values** (`?tab=<script>`, `?tab=a&tab=b`) should fall back to the adaptive default. Covered by Task 1's `pickClientTab` test.
2. **A tab link drops other params.** Switching tabs on November's work (`?workMonth=2026-11&window=7d`) should keep both. Covered by Task 2's `clientTabHref` test.
3. **A client with no onboarding form, on the team page.** "Setup N of M" should count only steps that apply. Covered by Task 1's test.
4. **An expired link counts as active.** An expired-but-not-revoked link must not tick "Report link". Covered by Task 1's test.
5. **The preview route opened with another agency's client id.** It must return 404, not render. Covered by Task 5's test.

---

### Task 1: Setup steps, starting tab, portal report-day action

**Files:**
- Create: `src/lib/agency-workspace/client-setup.ts`
- Create: `src/lib/agency-workspace/__tests__/client-setup.test.ts`
- Modify: `src/actions/client-report-day.ts`. Add the portal action. Update the header comment, which today says agencies set the day elsewhere; they don't.
- Test: `src/actions/__tests__/client-report-day-portal.test.ts`

**Interfaces (produces):**
- `type SetupStepKey = "accounts" | "report-day" | "report-link" | "goal" | "onboarding"`
- `type SetupStep = { key: SetupStepKey; label: string; done: boolean }`
- `clientSetupSteps(input: { linkedIds: number; reportDay: number | null; links: { revokedAt: string | null; expired: boolean }[]; goal: string | null; onboardingPct: number | null }): SetupStep[]`
  - `onboardingPct: null` means there's no form, so that step is left out.
  - Labels, in this order:
    - done: "Accounts linked", "Report day: the {ordinal}", "Report link sent", "Goal written", "Onboarding form done"
    - to do: "Link accounts", "Set the report day", "Create a report link", "Write the goal", "Finish the onboarding form"
  - Use the existing ordinal helper if `src/lib/clients/report-day.ts` has one; otherwise add `ordinal(n)` there.
- `type ClientTab = "this-month" | "results" | "setup"`
- `pickClientTab(raw: unknown, steps: SetupStep[], tabs: ClientTab[]): ClientTab`
  - A valid string in `tabs` wins.
  - Otherwise: "setup" if any step isn't done, else "this-month".
- `countLinkedIds(agencyId: string, clientAccountId: string): Promise<number>`. Counts `ClientDataSourceId` rows for the client's data sources through `tenantDb(agencyId)`.
- `setPortalClientReportDay(clientAccountId: string, day: string): Promise<{ ok: true; reportDay: number | null } | { ok: false; error: string }>`
  - `requirePortalWrite()` first.
  - Ownership: `tenantDb(me.agencyId).clientAccount.findFirst({ where: { id } })`. If none is found, return `{ ok: false, error: "Forbidden" }`.
  - Then `parseReportDay`, update, and `revalidatePath("/portal/clients/" + id)`.

- [ ] **Step 1: Write the failing tests.**
  - `clientSetupSteps`:
    - all done with no form → 4 steps, all `done`.
    - `linkedIds: 0` → accounts step not done, label "Link accounts".
    - Links `[{revokedAt: null, expired: true}]` → report link not done. `[{revokedAt: "2026-12-01", expired: false}]` → not done.
    - `reportDay: 5` → label "Report day: the 5th". `reportDay: 22` → "the 22nd".
    - `goal: "  "` → not done.
    - `onboardingPct: 60` → 5 steps, the last one not done. `100` → done.
  - `pickClientTab`:
    - `("results", steps, all3)` → "results".
    - `("<script>", openSteps, all3)` → "setup".
    - `(["work"], doneSteps, all3)` → "this-month".
    - `("results", steps, ["this-month","setup"])` falls back.
  - Portal action:
    - agency B on agency A's client → `{ ok:false, error:"Forbidden" }` and no update.
    - preview member → the write-guard error.
    - `"32"` → error.
    - `""` clears the day to null.
    - success on own client.
- [ ] **Step 2: Run the tests and see them fail.**
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run the tests; they pass. Run `npx tsc --noEmit` and eslint on the changed files.**
- [ ] **Step 5: Commit** `feat(agency-workspace): client setup steps and portal report day`

### Task 2: Tabs, checklist line and old links folded

**Files:**
- Create: `src/components/agency-workspace/ClientPageTabs.tsx` (server component)
- Create: `src/components/agency-workspace/SetupChecklist.tsx`
- Modify: `src/components/agency-workspace/ReportLinkPanel.tsx`. Active links are listed. Revoked and expired links go in a `<details>` with the summary "Show {n} old link(s)", left out when n = 0.
- Modify: `src/components/agency-workspace/ReportDayCard.tsx`. Add a `scope?: "team" | "portal"` prop (default "team"). Portal calls `setPortalClientReportDay(clientAccountId, day)`; team keeps today's call.
- Test: `src/components/agency-workspace/__tests__/client-page-tabs.test.ts`

**Interfaces:**
- Consumes: `SetupStep`, `ClientTab` (Task 1).
- Produces:
  - `clientTabHref(base: string, tab: ClientTab, keep: Record<string, string | undefined>): string`. It keeps defined `keep` params, always writes `tab=`, and escapes values with `URLSearchParams`.
  - `<ClientPageTabs tabs={{ key: ClientTab; label: string; badge?: string }[]} active={ClientTab} hrefFor={(t: ClientTab) => string} />`
    - Underlined row. Active: `text-foreground`, 2px `border-primary`, `aria-current="page"`.
    - Sideways scroll with the scrollbar hidden. Each tab `min-h-[44px]`.
  - `<SetupChecklist steps={SetupStep[]} setupHref={string} />`
    - "Setup {done} of {total}", then each step: a tick in a filled circle when done; a dashed ring plus a link to `setupHref` when not.
    - When all steps are done it shows one quiet line, "Setup complete", with a link to the Setup tab.

- [ ] **Step 1: Write the failing tests.**
  - `clientTabHref("/portal/clients/c1", "results", { workMonth: "2026-11", window: "7d", period: undefined })` → `/portal/clients/c1?workMonth=2026-11&window=7d&tab=results`.
  - The tabs markup has 3 links, one `aria-current`, and badges rendered.
  - Checklist with 3 of 5 done → "Setup 3 of 5" and 2 links to the setup href. All done → "Setup complete".
  - Link panel with 2 active and 2 old links → the old ones only inside `<details>`, with summary "Show 2 old links". No old links → no `<details>`.
  - ReportDayCard with `scope="portal"` imports and uses the portal action. Mock both actions and assert which one is called on submit, or assert the bound prop, depending on how the card is tested today.
- [ ] **Step 2: Run the tests and see them fail.**
- [ ] **Step 3: Implement to the mockup**: the tabs row under the checklist; the checklist line on `bg-card`, `border-border`, `rounded-2xl`.
- [ ] **Step 4: Run the tests, tsc and eslint; they pass.**
- [ ] **Step 5: Commit** `feat(agency-workspace): client page tabs and setup checklist`

### Task 3: Portal client page in three tabs

**Files:**
- Modify: `src/app/(portal)/portal/clients/[clientId]/page.tsx`
- Create: `src/components/portal/PortalAccountsCard.tsx`. Lists the sources (Search Console, Google Analytics 4, Google Ads, Local Services Ads, Business Profile, Facebook Ads) as Linked / Not linked from the analytics summary's `links`. Ends with a "Change accounts" link to `/portal?client={id}`; if the Clients page has no deep link, use `/portal` and note it in the report.
- Test: `src/app/(portal)/portal/__tests__/client-page-tabs.test.ts`. Mock the loaders as the existing preview-pages test does.

**Interfaces:** consumes Tasks 1 and 2. Search params add `tab`.

- Header:
  - Back link, name, website, Drive folder.
  - A primary "See what the client sees" link to `/portal/clients/{id}/report`.
  - Then `SetupChecklist`, then `ClientPageTabs`.
- Steps:
  - `linkedIds` from `countLinkedIds`.
  - `reportDay` from the client. Add `reportDay` to `getPortalClient`'s select if it's missing.
  - Links from `toLinkRows`.
  - `goal` from `getGoals`.
  - `onboardingPct = forms?.completion.pct ?? null`.
- Tabs and badges:
  - This month: badge "{n} done", where n is the work panel's visible items for the current month (`work.items` not hidden, plus `work.manual`). No badge when 0.
  - Results: no badge.
  - Setup: badge "{n} to do", left out when 0.
- Tab bodies. Load only what the open tab needs: skip the analytics, report, automations and onboarding loaders when their tab isn't open. The checklist still needs `forms` for the onboarding step and `analytics` links only on Setup. Use the light summary read for `links`, which is cheap.
  - **This month:** `ClientWorkPanel`, then `ReportNotes`.
  - **Results:** the analytics summary block with the window toggle (or `PortalAnalyticsUnavailable`), then Reports. When neither exists, show the muted line "Results show here once this client's accounts are linked." plus a link to the Setup tab.
  - **Setup:** two columns at `lg`, stacked below.
    - Left: `ClientGoalsCard`, then Onboarding (the existing form or its empty line).
    - Right: `PortalAccountsCard`, `ReportDayCard scope="portal"`, `ReportLinkPanel`, then Automations.
  - Preview mode (`me.preview`) stays read-only everywhere, as today.
- Check that `PortalWindowToggle` and the report period toggle keep `tab=results` in their links. If they build their own URLs, pass `tab` through.

- [ ] **Step 1: Write the failing tests.**
  - No `?tab` with open steps → the Setup body renders (the goals card heading) and not the work panel.
  - All steps done → the This month body (the work panel) renders.
  - `?tab=results` → the analytics summary, not the work panel.
  - The checklist and tabs render on every tab.
  - Agency B's id on agency A's client → `notFound` (as today).
- [ ] **Step 2: Run the tests and see them fail.**
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run the tests (this test plus `src/app/(portal)` and `src/components/portal`), tsc and eslint; they pass.**
- [ ] **Step 5: Commit** `feat(portal): client page in three tabs`

### Task 4: Team client page in the same tabs

**Files:**
- Modify: `src/app/(dashboard)/admin/agencies/[agencyId]/clients/[clientId]/page.tsx`
- Test: `src/app/(dashboard)/admin/agencies/__tests__/client-page-tabs.test.ts`. Use the existing team page test if there is one; otherwise mock the loaders.

**Interfaces:** consumes Tasks 1 and 2.

- Tabs: This month and Setup only, since the team page has no Results content today (spec). `pickClientTab(raw, steps, ["this-month","setup"])`.
- Steps:
  - `linkedIds` through `countLinkedIds(agencyId, id)`.
  - `reportDay`, links, goal.
  - `onboardingPct: null`, so there's no onboarding step on the team page.
- Header: as today, plus a "See what the client sees" link to `/admin/agencies/{agencyId}/clients/{id}/report`.
- **This month:** `ClientWorkPanel`, then `ReportNotes`.
- **Setup:**
  - Left: `ClientGoalsCard`, then `ReportDayCard`.
  - Right: Data sources (`DataSourcesCard`), then `ReportLinkPanel`.
- `?focus=<GOOGLE_*>` and `?focus=report-day` (links from the agency page) must open the Setup tab, so focus implies `tab=setup` when there's no explicit tab.

- [ ] **Step 1: Write the failing tests.**
  - `?focus=report-day` with all steps done → Setup renders.
  - No params with open steps → Setup. All done → This month.
  - A client of another agency → `notFound`.
- [ ] **Step 2: Run the tests and see them fail.**
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run the tests, tsc and eslint; they pass.**
- [ ] **Step 5: Commit** `feat(agency-workspace): team client page in tabs`

### Task 5: "See what the client sees" preview routes and docs

**Files:**
- Create: `src/app/(portal)/portal/clients/[clientId]/report/page.tsx`
- Create: `src/app/(dashboard)/admin/agencies/[agencyId]/clients/[clientId]/report/page.tsx`
- Create: `src/components/agency-workspace/ReportPreviewBar.tsx`. A slim bar with a "Back to {client}" link (`min-h-[44px]`) and a muted "This is the live report your client sees." line.
- Modify: `.claude/rules/agency-workspace.md`. Replace the "Client page" bullet with the tabs, checklist, starting tab, portal report day and preview routes, and keep the file under 40,000 characters. Add a row to the CLAUDE.md feature index only if a new rules file is created (it shouldn't be).
- Test: `src/app/(portal)/portal/__tests__/report-preview.test.ts`

**Interfaces:**
- Consumes: `ClientReportView`, `pickView`, `reportLink`, `getClientReport`, `getLiveClientReport`, `lastMonths`, `pickMonth` (as in `src/app/r/[token]/page.tsx`).
- Portal page:
  - `portalAuth()` (redirect to `/client-login` when null).
  - `getPortalClient(me.agencyId, clientId)`; if null, `notFound()`.
  - Month: `"now"`/none → live; otherwise `getClientReport` for `pickMonth`.
  - `linkFor = (p) => "/portal/clients/{id}/report" + reportLink(p)`.
  - Render `ReportPreviewBar`, then `ClientReportView`.
- Team page:
  - `requireAdminOrManager()`.
  - `prisma.clientAccount.findFirst({ where: { id, agencyId } })`; if none, `notFound()`.
  - The rest is the same, with base `/admin/agencies/{agencyId}/clients/{id}/report`.
- The theme toggle inside `ClientReportView` is the app's theme, which is fine.

- [ ] **Step 1: Write the failing tests.**
  - Portal preview for an own client renders the client name, "Back to", and the Overview verdict h1.
  - Another agency's client → `notFound` called.
  - `?view=work` renders the work view.
  - The month picker links keep the preview base path (`/portal/clients/c1/report?month=…`).
  - No platform brand strings in the markup.
- [ ] **Step 2: Run the tests and see them fail.**
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run every test touched by Tasks 1–5, plus `src/app/r/__tests__`, tsc and eslint; they pass.**
- [ ] **Step 5: Commit** `feat(agency-workspace): see what the client sees`
