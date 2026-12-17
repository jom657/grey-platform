# One agent, plan 2 of 3: the platform

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** One AI agent chat for agencies and our team, where our team's chats and unfinished work can't be seen or touched by an agency.

**Architecture:** Each chat gets an access level (`AGENCY` or `TEAM`) when it is created, copied to its work. One helper, `visibility.ts`, filters every read and write that a portal user makes. Runs, limits, tools and run places all take the level from the chat, through the run token.

**Tech Stack:** Next.js 16, Prisma 7 + PostgreSQL, BullMQ, Zod, Jest. This repo.

**Spec:** `docs/superpowers/specs/2026-12-17-one-agent-two-access-levels-design.md` (sections 4, 5, 8, 9)

## Global Constraints

- Branch `feat/one-agent` in a new worktree from `staging`. Commit there only. No push or merge without Jom's go-ahead.
- Needs plan 1 live on the sidecar before it reaches production. Building and testing don't.
- Before any dev, test or prisma command: `.env` points at a `platform_*` database and `OUTBOUND_MODE=off`. Check names only, never print values. Never run `prisma migrate dev`.
- Portal code uses `tenantDb(agencyId)`, never `@/lib/prisma` for tenant rows.
- Another level's record and a missing one give the same answer: `Not found.` (routes: 404 `Not found`).
- Agencies never read "Magnet", "MagnetOS" or that a team chat exists. Wording: "your account team", "account manager".
- Exact texts: "Done by your account team", "The agency can open this file.", "An admin or manager needs to approve this."
- Don't touch `src/lib/wordpress/*` or `src/lib/client-access/wordpress.ts` (another session is changing them).
- Don't stage `.claude/settings.local.json`, `package-lock.json`, the deleted avatar, or the uncommitted invitation work in the main checkout.
- UI works in light and dark, with semantic tokens only.

## Review Focus

- A scheduled team post that later fails to publish must not show the agency "Done by your account team" (Task 4).
- An old chat started by a person whose account is now deleted must become `TEAM`, not `AGENCY` (Task 1).
- An agency user who saved a link to a team chat's live stream or file must get 404, also for the image of a team post that isn't live (Task 3).
- A team run on an agency with AI agents switched off must be able to save a draft, not only chat (Task 5).
- One of our own runs in progress must not make an agency wait (Task 6).

---

### Task 1: Access column and one switch

**Files:**
- Create: `prisma/migrations/20261228000000_agent_access/migration.sql` (with the Write tool, no BOM)
- Modify: `prisma/schema.prisma`, `src/lib/agency-agents/brain-profile.ts`, `src/lib/agency-agents/features.ts`, `src/lib/agency-agents/launch.ts`, `src/actions/agencies.ts:141`
- Test: `src/lib/agency-agents/__tests__/agent-access-migration.integration.test.ts` (new, plus npm script `test:agent-access` like its neighbours), `features.test.ts`, `launch.test.ts`, `brain-profile.test.ts`

**Interfaces:**
- Produces:
  - Prisma enum `AgentAccess { AGENCY TEAM }`; `AgentChat.access`, `AgentDeliverable.access`, `AgentProposal.access` (required, **no default**, so a forgotten write doesn't compile); `AgentProposal.wentLiveAt DateTime?`; `AgentUsage.teamImages Int @default(0)`, `AgentUsage.teamDataSpendUsd Float @default(0)`
  - `AGENT_KEYS` gains `'assistant'`, label `"AI agent"`, with the section list from plan 1 Task 3
  - `export const ASSISTANT_KEY = 'assistant'`
  - `agentAccessBlock(agency: { kind: string; features: string[] }, access: AgentAccess): string | null`: `TEAM` → null, house → null, else needs `tool:agents`, else `AI agents are off for this agency.`
- Removes: `agentFeatureKey`, `AGENT_FEATURE_KEYS`, `RUNNABLE_AGENT_KEYS`, `RunnableAgentKey`. Their callers change in Tasks 3 to 8, so this task may leave type errors only in those files. List them in the report.

- [ ] **Step 1: Write the failing tests**

```ts
// migration (run the file's SQL against rows made in platform_dev inside a rolled-back transaction, or a scratch schema)
it('a chat made by an agency user becomes AGENCY')
it('a chat made by an admin, or by a deleted user, becomes TEAM')
it('work copies its chat; work without a chat becomes TEAM')
it('finished live team actions get wentLiveAt = finishedAt; drafts and SEO fixes do not')
it('every chat loses its sidecarSessionId')
// units
expect(agentAccessBlock({ kind: 'AGENCY', features: [] }, 'TEAM')).toBeNull()
expect(agentAccessBlock({ kind: 'AGENCY', features: [] }, 'AGENCY')).toBe('AI agents are off for this agency.')
expect(agentAccessBlock({ kind: 'AGENCY', features: ['tool:agents'] }, 'AGENCY')).toBeNull()
// launch: LAUNCH_KEYS is exactly ['tool:agents']
```

- [ ] **Step 2:** Run them. Expected: FAIL.
- [ ] **Step 3: Write the migration.** Order: create the enum, add nullable columns, backfill from `AgentChat.createdById` joined to `User.role = 'AGENCY'`, copy to work by `chatId`, set the rest to `TEAM`, then `SET NOT NULL`. `wentLiveAt` is backfilled for `status = 'DONE'` and `actionKind` in `gbp_post`, `gbp_review_reply`, `social_post`, `gbp_profile_update`. Clear `sidecarSessionId`: old sessions belong to another agent and, for team chats, another folder. The next message sends the chat history anyway.
- [ ] **Step 4:** Stored `agent:seo|content|ads` keys stay in the database and are ignored. `setAgencyFeatures` drops them on the next save.
- [ ] **Step 5:** Run `npx prisma migrate deploy` and `npx prisma generate` on `platform_dev`, then the tests. Expected: PASS.
- [ ] **Step 6: Commit** `feat(agents): access level on chats and work`

### Task 2: The visibility helper

**Files:**
- Create: `src/lib/agency-agents/visibility.ts`
- Modify: `src/lib/portal/write-guard.ts`
- Test: `src/lib/agency-agents/__tests__/visibility.test.ts`

**Interfaces:**
- Produces (`me` is `PortalContext`):
  - `accessFor(me): AgentAccess`: agency viewer → `AGENCY`, team viewer → `TEAM`
  - `visibleWork(me): { access?: 'AGENCY' }`: `{}` for the team. For `AgentChat`, `AgentDeliverable`, `AgentProposal`
  - `visibleInChat(me): { chat?: { access: 'AGENCY' } }`: for `AgentChatMessage` and `AgentFile`
  - `runSees(access: AgentAccess): { access?: 'AGENCY' }`: the same rule for a run's own tools
  - `canWriteInChat(me, access: AgentAccess): boolean`: `me.canWrite`, or a team `MEMBER` when `access` is `TEAM`
  - `requireTeamChatWrite(): Promise<{ ok: true; me: PortalContext } | { ok: false; error: string }>` in `write-guard.ts`: any signed-in portal viewer. The caller must then check `canWriteInChat`.

- [ ] **Step 1: Write the failing tests**: one assertion per line above, plus: an agency user never gets `canWriteInChat(me, 'TEAM')`. (They can't reach one either: both checks exist on purpose.)
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3: Implement**, then run. Expected: PASS.
- [ ] **Step 4: Commit** `feat(agents): one place decides who sees agent work`

### Task 3: Chats, files and work actions use it

**Files:**
- Modify: `src/actions/agency-agent-chat.ts`, `src/actions/agency-agent-work.ts`, `src/lib/agency-agents/chat-read.ts`, `src/app/api/agency-agents/chats/[chatId]/events/route.ts`, `src/app/api/agency-agents/files/[fileId]/route.ts`
- Test: `chat-actions.test.ts`, `chat-read.test.ts`, `src/actions/__tests__/agency-agent-work.test.ts`, `src/actions/__tests__/portal-write-guard.test.ts`, new `src/lib/agency-agents/__tests__/agent-visibility-guard.test.ts`

**Interfaces:**
- Consumes: Task 2.
- Produces:
  - `listAgentChats({ clientAccountId })`, `createAgentChat({ clientAccountId })` (an `agentKey` or `access` in the input is ignored)
  - `ChatSummary.access`, `ChatView.access`, `ChatView.canWrite` (may send here), `ChatView.canAct` (may approve or save)

- [ ] **Step 1: Write the failing tests**

```ts
// Same five cases for: getAgentChat, sendAgentMessage, stopAgentRun, events route, files route,
// every action in agency-agent-work.ts (deliverable, proposal, large file, approve, edit, dismiss, cancel)
it('an agency user gets "Not found." for a TEAM record of their own agency')
it('agency B gets "Not found." for agency A')
it('the level comes from the viewer: input cannot set it')
it('an admin can write in an AGENCY chat and its level stays AGENCY')
it('a member can create, send and stop in a TEAM chat')
it('a member is refused every write in an AGENCY chat and every action in agency-agent-work.ts')
it('lists hold one mixed list; an agency user sees AGENCY chats only; old seo/content/ads chats are included')
it('listClientDeliverables gives an agency user AGENCY work only')
it('a message in an old "seo" chat is queued, and its old work can be approved')
```

- [ ] **Step 2: Write the guard test.** `agent-visibility-guard.test.ts` finds every non-test file under `src` that reads or writes `agentChat`, `agentChatMessage`, `agentFile`, `agentDeliverable` or `agentProposal`. Each must import `visibility.ts`, or be in a list with a reason (engine or worker code that runs after the check: `actions/run.ts`, `deliver.ts`, `run-files.ts`, `queue.ts`, `worker.ts`, `chat-run.ts`, `mcp/image-tools.ts`, `mcp/propose-tools.ts`). A new file that does neither fails. For the two action files and two routes, each exported function must mention a helper from `visibility.ts`, directly or through `ownRow`.
- [ ] **Step 3:** In `portal-write-guard.test.ts`, allow `requireTeamChatWrite(` for exactly `createAgentChat`, `sendAgentMessage` and `stopAgentRun`.
- [ ] **Step 4:** Run. Expected: FAIL.
- [ ] **Step 5: Implement.** `cancelAgentActionSchedule` finds its row itself, so it needs the filter too. The two chat actions that don't create use the chat's stored `access`, never the viewer's. Monthly run cap is checked only for `AGENCY` chats.
- [ ] **Step 6:** Run. Expected: PASS.
- [ ] **Step 7: Commit** `feat(agents): team chats are invisible to agencies`

### Task 4: Finished team work on the client page

**Files:**
- Modify: `src/lib/agency-agents/actions/run.ts`, `actions/executors/types.ts`, `actions/executors/gbp.ts`, `actions/executors/social.ts`, `src/lib/agency-agents/chat-read.ts`, `src/app/api/agency-agents/files/[fileId]/route.ts`
- Test: `actions/__tests__/run.test.ts`, `gbp-executor.test.ts`, `social-executor.test.ts`, `chat-read.test.ts`

**Interfaces:**
- Produces:
  - `ActionExecutor.live?: { at(ctx, targetId: string | null): Promise<Date | null>; holds?(db, targetId: string): Promise<boolean> }`. Only `gbp_post`, `gbp_review_reply`, `social_post` and `gbp_profile_update` have it. `at` gives the scheduled time, or `ctx.now` when it went out. `holds` is for posts: is it really out?
  - `ActionView.byAccountTeam: boolean`

| Case | `wentLiveAt` |
|---|---|
| Done, posted now | finish time |
| Done, scheduled | the scheduled time |
| Failed, but some channels posted (`hasPublishedParts`) | finish time |
| Schedule cancelled | null |
| Already set by an earlier attempt | kept |
| `wp_draft`, `wp_update_draft`, `seo_fix`, `drive_save`, `google_doc` | never |

- [ ] **Step 1: Write the failing tests**: one per table row, then:

```ts
it('agency: a TEAM action shows once wentLiveAt has passed, not before')
it('agency: a scheduled post whose GbpPost is FAILED, or ClientSocialPost is FAILED or CANCELLED, does not show')
it('agency: a post HighLevel scheduled shows after its time')          // HighLevel owns it and sends no result back
it('agency: a partly sent team post shows as DONE with no error text')
it('agency: the view has byAccountTeam true, payload {}, no errorDetail, canCancel false, and no chat id or agent key')
it('team: the same row has byAccountTeam false and everything it has today')
it('agency: getAgentAction on a live TEAM action works; approve, edit, dismiss and cancel say "Not found."')
it('files route: the image of a live TEAM action opens; another file from the same run is 404')
```

- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3: Implement.** `loadClientActions` gets a third query for agency viewers: `access: 'TEAM'`, `wentLiveAt <= now`, newest first, 30 rows, then drops rows where `holds` is false. The image check in the files route uses the same loader, so the two can't disagree.
- [ ] **Step 4:** Run. Expected: PASS.
- [ ] **Step 5: Commit** `feat(agents): agencies see finished team work, read-only`

### Task 5: Runs and tools carry the level

**Files:**
- Modify: `src/lib/agency-agents/run-token.ts`, `run-context.ts`, `sidecar-run.ts`, `chat-run.ts`, `deliver.ts` (`agentDeliveryFolder`), `actions/kinds.ts`, `actions/run.ts`, `mcp/propose-tools.ts`, `mcp/action-tools.ts`, `mcp/data-tools.ts`, `mcp/client-tools.ts`, `src/lib/team-mcp/results-tools.ts`, `dev-runner-frames.ts`, `scripts/agent-run-token.ts`, `scripts/agent-try.ts`, `scripts/dev-agent-runner.ts`, `scripts/seed-agent-actions-demo.ts`
- Test: `run-token.test.ts`, `run-context.test.ts`, `sidecar-run.test.ts`, `chat-run.test.ts`, `mcp-propose-tools.test.ts`, `action-tools.test.ts`, `mcp-data-tools.test.ts`, `deliver.test.ts`, `actions/__tests__/run.test.ts`

**Interfaces:**
- Produces:
  - `AgentRunToken.access: AgentAccess`. `verifyAgentRunToken` returns `AGENCY` when it is missing, and null when it is anything else.
  - `agentChannelFor(access: AgentAccess): AgentChannel`: `TEAM` → `edge`, `AGENCY` → `stable`, house included
  - `runAgencyAgent({ ..., agentKey: 'assistant', access, channel })`; the body posted to `/agent` carries `access`
  - `actionFeatureBlock(agency, kind: ActionKind, access: AgentAccess): string | null` in `features.ts`, used by `propose_action` and `approveAction`. `TEAM` skips `tool:agents` and keeps `tool:gbp`, `tool:content` and `tool:seo-fixes`.

- [ ] **Step 1: Write the failing tests**

```ts
it('an old "ads" chat runs as assistant')
it('a TEAM run on an agency without tool:agents runs, and can save a deliverable, a draft action and a Brain update')
it('a TEAM gbp_post is refused when tool:gbp is off')
it('approving a TEAM wp_draft works without tool:agents; an AGENCY one is refused')
it('work gets the access of its run token')
it('list_past_work: an AGENCY run gets AGENCY deliverables only; a TEAM run gets both')
it('Business Profile "already waiting": an AGENCY run ignores TEAM work; a TEAM run sees both')
it('team-mcp list_past_work still returns both')
it('assistant work saves to "AI agents/<date title>"; work from an old seo chat keeps "AI agents/SEO/<date title>"')
```

- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3: Implement.** Old work keeps its old folder because the folder comes from the row's `agentKey`. That is what makes saving again replace the same file. Scripts swap `--agent` for `--access agency|team` (default `agency`).
- [ ] **Step 4:** Run the tests and `npx tsc --noEmit`. Expected: tests PASS. Type errors only in screens (Task 7).
- [ ] **Step 5: Commit** `feat(agents): runs and tools follow the chat's level`

### Task 6: Limits, usage and run places

**Files:**
- Modify: `src/lib/agency-agents/usage.ts`, `data-spend.ts`, `chat-run.ts`, `mcp/image-tools.ts`, `mcp/keyword-tools.ts`, `run-registry.ts`, `worker.ts`, `src/lib/ai-usage/report.ts`, `docs/environment-variables.md:364-366`
- Test: `usage.test.ts`, `data-spend.test.ts`, `image-tools.test.ts`, `mcp-keyword-tools.test.ts`, `chat-run.test.ts`, `agent-queue.test.ts`, `src/lib/ai-usage/__tests__/report.test.ts`

**Interfaces:**
- Produces:
  - `reserveAgentImage(agencyId, access, now?)`, `releaseAgentImage(agencyId, access, now?)`, `reserveDataSpend(agencyId, access, estimateUsd, now?)`, `settleDataSpend(agencyId, access, reservedUsd, actualUsd, month)`
  - `acquireRunSlot({ agencyId, access }): boolean`, `releaseRunSlot({ agencyId, access }): void`, replacing the two agency slot functions
  - `maxConcurrentRuns(): number` (`AGENT_MAX_CONCURRENT`, default 2) and `teamRunMax(): number` = `Math.max(1, maxConcurrentRuns() - 1)`, the same rule as the sidecar

- [ ] **Step 1: Write the failing tests**

```ts
it('a TEAM run adds nothing to runs, runSeconds, images or dataSpendUsd')
it('TEAM images and data spend go to teamImages and teamDataSpendUsd, with no cap')
it('a TEAM run starts when the agency has used all its runs')
it('AGENCY limits behave as before, house included')
it('usage source is agent-chat-team for TEAM')
it('agencyUsageReport leaves out agent-chat-team; platformUsageReport has it')
it('one AGENCY run per agency, house included')
it('with 2 places, a second TEAM run waits, and an agency run starts')
it('a TEAM and an AGENCY run for the same agency can run together')
```

- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3: Implement.** Slot counts stay on `globalThis`. A refused job is delayed 5 seconds, as today, so it holds no place. Remove `AGENT_HOUSE_CONCURRENT` from code and docs. Document that `AGENT_MAX_CONCURRENT` must not be higher than the sidecar's `SIDECAR_AGENT_MAX`.
- [ ] **Step 4:** Run. Expected: PASS.
- [ ] **Step 5: Commit** `feat(agents): team runs never use an agency's allowance or place`

### Task 7: The chat screens

**Files:**
- Delete: `src/components/agency-agents/AgentTabs.tsx`
- Modify: `AgentChatSheet.tsx`, `AgencyAgentsWorkspace.tsx`, `AgentChatPanel.tsx`, `ClientAgentsButton.tsx`, `DeliverableCard.tsx`, `LargeFileRow.tsx`, `ProposalCard.tsx`, `ActionCard.tsx`, `ClientActionsCard.tsx`, `ClientDeliverablesCard.tsx`, `AgentUsageCard.tsx` (all in `src/components/agency-agents/`), `src/lib/agency-agents/enabled.ts`, `src/components/agency-workspace/ClientBrainCard.tsx`, `src/components/admin/agencies/AgencyFeatures.tsx`, `src/components/analytics/clients/ClientsAdminView.tsx`, `src/app/(dashboard)/analytics/clients/page.tsx`, and in `src/app/(portal)/portal/`: `layout.tsx`, `page.tsx`, `agents/page.tsx`, `clients/[clientId]/page.tsx`
- Test: `enabled.test.ts`, `src/components/agency-agents/__tests__/action-state.test.ts`, `chat-state.test.ts`

**Interfaces:**
- Produces: `agentAvailable(agency, viewer: 'agency' | 'team'): boolean` and `loadAgentAvailable(agencyId, viewer): Promise<boolean>` in `enabled.ts`, replacing the two list functions. Always true for the team. Components take `available: boolean` instead of `agents`.

- [ ] **Step 1: Write the failing tests**: `agentAvailable` for agency on, agency off, house, and team viewer with the switch off. `actionButtons` returns no buttons when `byAccountTeam`. `actionChip` gives "Done by your account team" for it.
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3: Implement**

| Screen | Change |
|---|---|
| Sheet and `/portal/agents` | No tabs. Title "AI agent". One chat list |
| Chat list, team viewer only | A small "Team only" or "Agency" tag on each chat |
| Team-only chat | Line above the composer: "Only your team can see this chat." |
| Save to Drive in a team-only chat | Text under the button: "The agency can open this file." |
| Member, in a chat they can write in | Cards have disabled buttons and "An admin or manager needs to approve this." |
| Client page, agency viewer | Finished team work: chip, preview, image and Open link, no buttons |
| Brain card | One "missing" list, for the AI agent |
| Agency features | One "AI agents" switch, no switches below it |

- [ ] **Step 4:** Run the tests, `npx tsc --noEmit` and `npx eslint` on the changed files. Expected: no type errors anywhere, and no new lint warnings.
- [ ] **Step 5: Check in the browser** on `platform_dev` with `npm run dev`, in light and dark: as an agency user, an admin and a member. Open a chat, the client page, the Clients table's chat button and the agency features. Open a team chat's id as the agency user. Keep screenshots.
- [ ] **Step 6: Commit** `feat(agents): one AI agent chat`

### Task 8: Docs and the full check

**Files:**
- Create: `.claude/rules/agent-access.md` (`paths:` front matter for `src/lib/agency-agents/**`, `src/components/agency-agents/**` and the two action files)
- Modify: `CLAUDE.md` (index row; "SEO, Content and Ads" wording), `.claude/rules/agency-agents.md` (only fix lines that are now wrong; stay under 40,000 characters), `docs/MCP-REFERENCE.md`, `public/guide/index.html`
- Test: the whole suite

- [ ] **Step 1:** Write the rules file: the access table, `visibility.ts`, `wentLiveAt`, limits, run places, folders, and "a new read of agent work must use `visibility.ts`".
- [ ] **Step 2:** In the guide, describe one AI agent, what agencies see of our team's work, and add a "What changed" line. The main checkout has uncommitted guide edits: work from the committed file and tell Jom the two will need merging.
- [ ] **Step 3:** Run `npx tsc --noEmit`, `npm run lint`, `npm test`, `npm run test:tenant` and `npm run test:agent-access`. Expected: all PASS. Report the counts.
- [ ] **Step 4: Commit** `docs: agent access levels`

## Deploy order

1. Plan 1 is live on the sidecar, and an old `seo` chat still works.
2. Jom approves the push. The migration runs on deploy. Agent messages sent in the minute between the migration and the new version starting can fail, so deploy when nobody is chatting.
3. Check on production: our team's chat works. An agency can't run the agent until skills are reviewed and an `agents-stable` version exists.

## White label

1. No login or account order changes.
2. No client email.
3. Nothing new reaches a client.
4. Portal code stays on `tenantDb`. `access` is a second filter inside the agency.
5. One key, `tool:agents`, checked on the server for the chat, the run, proposing and approving.
6. No MagnetOS or analytics data.
7. Run tokens stay limited to one agency and now carry the level.
8. Tests use two agencies and a team viewer.
