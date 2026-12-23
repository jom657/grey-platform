# One agent, plan 3 of 3: page limits and website requests

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** An agency can't get a full website out of the agent. It gets 10 new pages and 30 new blog posts per client per month, and can send us a website request.

**Architecture:** A small counter per client and month, changed with one conditional update, sits in front of the two places that create WordPress drafts and the one that fills them. A new action kind, `website_request`, notifies our team. A separate read-only command counts website types for the live-edits decision.

**Tech Stack:** Next.js 16, Prisma 7 + PostgreSQL, Zod, Jest. This repo.

**Spec:** `docs/superpowers/specs/2026-12-17-one-agent-two-access-levels-design.md` (section 7, and the check in 6.6)

## Global Constraints

- Needs plan 2. It also needs the public-address guard for WordPress calls (`src/lib/wordpress/site-guard.ts`, made in another session) merged to `staging` first, because Tasks 2 and 5 use it.
- Same branch rules, database rules, files to leave alone and wording rules as plan 2.
- Every limit here applies to `AGENCY` work only. `TEAM` work never counts and is never refused by it. The house agency has no limit.
- Defaults: 10 pages, 30 posts, per client per UTC month.
- Every WordPress write keeps its `OUTBOUND_MODE` check. A refused send uses none of the allowance.
- Exact texts:
  - `<Client> has used its <cap> new pages for this month.`
  - `<Client> has used its <cap> new blog posts for this month.`
  - `Website files aren't included.`
  - `A website request for this client was already sent in the last 7 days.`

## Review Focus

- Approving two pages at the same moment with one left must create one page, not two (Task 1).
- A person makes blank WordPress pages by hand and has the agent fill them: each must count (Task 2).
- WordPress is down while a page is approved: the allowance must come back (Task 2).
- A client with 10 unapproved page cards must not get an 11th card that can never be approved (Task 3).
- Discord being off must not make a sent request look failed, or be sent twice on retry (Task 4).

---

### Task 1: The counter and its limits

**Files:**
- Create: `prisma/migrations/20261229000000_agent_page_limits/migration.sql`, `src/lib/agency-agents/page-cap.ts`
- Modify: `prisma/schema.prisma`, `src/lib/tenant/model-paths.ts`, `src/lib/retention/rules.ts`, `src/lib/agency-agents/usage.ts` (`CAP_FIELDS`), `src/actions/agency-agents-admin.ts`, `src/components/agency-agents/AgentUsageCard.tsx`, `src/app/(portal)/portal/agents/page.tsx`
- Test: `src/lib/agency-agents/__tests__/page-cap.test.ts`, `page-cap.integration.test.ts` (new; add it to `test:agent-access`), `src/actions/__tests__/agency-agents-admin.test.ts`

**Interfaces:**
- Produces:
  - Model `ClientAgentPageUse { id, clientAccountId, month, pages Int @default(0), posts Int @default(0), updatedAt }`, unique on client + month, deleted with the client, owned through `clientAccount`
  - `SystemSettings.agentDefaultMonthlyPageCap Int @default(10)`, `agentDefaultMonthlyPostCap Int @default(30)`; `Agency.agentMonthlyPageCap Int?`, `agentMonthlyPostCap Int?`
  - In `page-cap.ts`, with `type NewWork = 'page' | 'post'` and `type Where = { agencyId: string; clientAccountId: string }`:
    - `reserveNewWork(w: Where, kind: NewWork, now?: Date): Promise<{ ok: true; month: string } | { ok: false; error: string }>`
    - `releaseNewWork(w: Where, kind: NewWork, month: string): Promise<void>`
    - `newWorkBlock(w: Where, kind: NewWork, waiting: number, now?: Date): Promise<string | null>`
  - `setAgencyAgentPageCap(agencyId, cap)` and `setAgencyAgentPostCap(agencyId, cap)`: admin or manager, whole number 0 to 1000 or null

- [ ] **Step 1: Write the failing tests**

```ts
it('the 10th page is ok and the 11th is refused with the client name and cap in the text')
it('pages and posts are counted apart')
it('two reserves at once with one left: exactly one is ok')                // integration, real Postgres
it('release gives one back to the month it was reserved in, never below 0')
it('a new month starts at 0')
it('the agency override wins over the default; 0 refuses every page')
it('the house agency is never refused, and its use is still counted')
it('agency B cannot change or read agency A\'s counter')
it('newWorkBlock refuses when used + waiting reaches the cap')
it('a member cannot set the caps; -1, 1.5 and 1001 are refused')
```

- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3: Implement.** Follow `reserveAgentImage`: make the row, then one `updateMany` with the limit in its `where`. Use `tenantDb`. Keep rows 400 days in the retention rules. The usage card gets two cap fields next to the image cap, for our admins and managers only.
- [ ] **Step 4:** Run `npx prisma migrate deploy`, `npx prisma generate`, the tests, and `npm run test:tenant`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(agents): monthly limit on new pages and posts per client`

### Task 2: Count pages where they are made

**Files:**
- Modify: `src/lib/agency-agents/deliver.ts` (`sendDeliverableToWordPress`), `src/lib/agency-agents/actions/executors/wordpress.ts`, `actions/executors/types.ts` and `actions/run.ts` (`ctx.proposal.access`), `src/lib/wordpress/client.ts`
- Test: `deliver.test.ts`, `actions/__tests__/wp-drive-executors.test.ts`, `src/lib/wordpress/__tests__/wp-draft.test.ts`

**Interfaces:**
- Consumes: Task 1.
- Produces:
  - `wpReadDraft(creds, { type, id }): Promise<{ status: string; html: string }>` in `client.ts` (`context=edit`, behind the same guards as `wpUpdateDraft`)
  - `countsAsNewWork(input: { madeByAgent: boolean; before: string; after: string }): boolean` in `page-cap.ts`. Both texts are compared with tags removed and spaces joined.
  - `draftMadeByAgent(db, clientAccountId, wordpressPostId): Promise<boolean>` in `page-cap.ts`: a `wp_draft` proposal with that `targetId`, or a deliverable with that `wordpressPostId`, for that client

The rule, with lengths in characters:

| Draft | Counts when |
|---|---|
| Made by the agent | the new text is more than double, and over 2,000 longer |
| Made by a person | the new text is more than double, and over 300 longer |

The second line is my reading of "filling a draft the agent didn't make". A blank page always counts, and a small fix to a person's draft doesn't.

- [ ] **Step 1: Write the failing tests**

```ts
expect(countsAsNewWork({ madeByAgent: false, before: '', after: 'x'.repeat(301) })).toBe(true)
expect(countsAsNewWork({ madeByAgent: false, before: 'x'.repeat(3000), after: 'x'.repeat(3400) })).toBe(false)
expect(countsAsNewWork({ madeByAgent: true, before: 'x'.repeat(1500), after: 'x'.repeat(3400) })).toBe(false)
expect(countsAsNewWork({ madeByAgent: true, before: 'x'.repeat(1500), after: 'x'.repeat(3600) })).toBe(true)
// for the action card and for the deliverable button:
it('an AGENCY page uses one page; a blog post uses one post; a TEAM page uses none')
it('at the limit nothing is sent to WordPress and the limit text is returned')
it('a failed create, and OUTBOUND_MODE=off, use none of the allowance')
it('approving again after the draft was made does not count twice')
it('filling a blank draft made by hand counts; a normal edit does not; a title-only edit does not')
it('a TEAM draft does not count as made by a person when an agency later edits it')
```

- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3: Implement.** Reserve right before the WordPress write, after every check that can refuse. Give it back when the write returns an error. If the claim is lost after WordPress made the draft, keep it counted: the page exists.
- [ ] **Step 4:** Run. Expected: PASS.
- [ ] **Step 5: Commit** `feat(agents): new pages count when WordPress makes them`

### Task 3: Say so early, and keep website files out

**Files:**
- Modify: `src/lib/agency-agents/mcp/action-tools.ts`, `src/lib/agency-agents/chat-run.ts` (`pickFiles`)
- Test: `action-tools.test.ts`, `chat-run.test.ts`

**Interfaces:**
- Produces: `isWebsiteFile(name: string): boolean` in `src/lib/agency-agents/file-name.ts`: `.html`, `.htm`, `.css`, `.js`, `.php`, `.zip`, any letter case

- [ ] **Step 1: Write the failing tests**

```ts
it('propose wp_draft: 8 used and 2 waiting is refused with the limit text; 8 and 1 is ok')
it('waiting counts open AGENCY wp_draft actions of that type without a targetId; TEAM ones are not counted')
it('a TEAM run is never refused')
it('AGENCY: index.html, STYLE.CSS and site.zip are not saved, small or large, and the reply shows "Website files aren\'t included." once')
it('AGENCY: report.pdf and data.csv are saved')
it('TEAM: index.html is saved')
```

- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3: Implement.** Website files are dropped from both `files` and `largeFiles`, so neither the download nor the Drive button exists for them.
- [ ] **Step 4:** Run. Expected: PASS.
- [ ] **Step 5: Commit** `feat(agents): no website files from agency chats`

### Task 4: The website request

**Files:**
- Create: `src/lib/agency-agents/actions/executors/website-request.ts`, `src/lib/agency-agents/website-request.ts`
- Modify: `actions/kinds.ts`, `actions/preview.ts`, `actions/executors/index.ts`, `mcp/action-tools.ts`, `src/components/agency-agents/action-state.ts`, `ActionCard.tsx`
- Test: `actions/__tests__/website-request.test.ts`, `kinds.test.ts`, `preview.test.ts`, `action-tools.test.ts`, `action-state.test.ts`

**Interfaces:**
- Produces:
  - Kind `website_request`, payload `{ summary: string (1 to 1,500), pages?: string[] (up to 50, each 1 to 120) }`, feature `tool:agents`, both fields editable, label "Website request"
  - `notifyWebsiteRequest(input: { agencyId, clientAccountId, requestedById, summary, pages }): Promise<{ recipients: number }>`
  - `actionButtons(...).approveLabel` is "Send request" for this kind

- [ ] **Step 1: Write the failing tests**

```ts
it('a TEAM run cannot propose it, and its tool description does not name it')
it('it is refused while one is open for that client, or one was sent in the last 7 days')
it('approving again inside 7 days of another sent request is refused; after 7 days it works')
it('every active ADMIN and MANAGER gets one notification; members, inactive users and agency users get none')
it('the notification names the agency, the client and who sent it, and links to /admin/agencies/<agency>/clients/<client>')
it('OUTBOUND_MODE=off: the notification is made, Discord is refused, and the action is DONE')
it('a Discord error leaves the action DONE')
it('no recipients: the action is FAILED and can be sent again')
it('the card text never says Magnet or MagnetOS')
```

- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3: Implement.** The link uses the old team path on purpose: it switches the team member to that agency first. In-app notifications come first and decide the result. Discord goes to `agency-leads` afterwards. Result note: "Request sent. Your account manager will get back to you."
- [ ] **Step 4:** Run the tests and `npx tsc --noEmit`. Expected: PASS.
- [ ] **Step 5:** Check the card in the browser in light and dark, as an agency user, and the notification as an admin.
- [ ] **Step 6: Commit** `feat(agents): agencies can send a website request`

### Task 5: `npm run sites:check`

**Files:**
- Create: `src/lib/wordpress/site-kind.ts`, `scripts/sites-check.ts`
- Modify: `package.json`, `Dockerfile:25` (copy the script), `docs/superpowers/runbooks/2026-11-28-grey-platform-setup.md`
- Test: `src/lib/wordpress/__tests__/site-kind.test.ts`

**Interfaces:**
- Produces: `siteKind(html: string, headers: Headers): SiteKind`, where `SiteKind` is `'standard' | 'elementor' | 'divi' | 'wpbakery' | 'beaver' | 'bricks' | 'oxygen' | 'not_wordpress'`

- [ ] **Step 1: Write the failing tests**: one short made-up HTML sample per kind, plus "a page that mentions Elementor in its text is not `elementor`". Match on asset paths and class names, never on visible text.
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3: Implement.** The script follows `scripts/analytics-backfill.ts`: it calls `assertPlatformDatabase` first and writes nothing. It reads the homepage of every ACTIVE client with a website, through the public-address guard, 10 seconds each, 4 at a time. It prints totals only: clients, no website, couldn't read, each kind, and how many have a saved WordPress login. No names, addresses or ids. It ends with the share of WordPress sites that are standard, and a warning when there are fewer than 20 clients. Its help text says a homepage can use a different builder than the other pages.
- [ ] **Step 4:** Run the tests, then the script against `platform_dev`. Expected: PASS, and totals only.
- [ ] **Step 5: Commit** `feat(wordpress): count client websites by type`

### Task 6: Docs and the full check

**Files:**
- Modify: `.claude/rules/agent-access.md`, `docs/MCP-REFERENCE.md`, `public/guide/index.html`

- [ ] **Step 1:** Document the limits, what counts, the request card, the blocked files and the command. In the guide, tell agencies about the two limits and how to ask for a full website, and add a "What changed" line.
- [ ] **Step 2:** Run `npx tsc --noEmit`, `npm run lint`, `npm test`, `npm run test:tenant` and `npm run test:agent-access`. Expected: all PASS. Report the counts.
- [ ] **Step 3: Commit** `docs: page limits and website requests`

## After this plan

Jom runs `npm run sites:check` on production and shares the totals. Then we plan live page edits (design section 6), or the plugin first if fewer than half of the WordPress sites are standard.

## White label

1. WordPress uses the client's own saved login, as today.
2. No client email. Notifications go to our team only.
3. Nothing new reaches a client.
4. `ClientAgentPageUse` is owned through its client and read with `tenantDb`.
5. Part of `tool:agents`. New agencies get the default limits.
6. No MagnetOS or analytics data.
7. Runs stay limited to one agency.
8. Tests cover two agencies, the house agency, and `OUTBOUND_MODE=off`.
