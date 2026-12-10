# Agent workbench, Plan W3: Approved actions, images, large files, parity script — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Agents propose real changes (Business Profile posts, review replies and profile content updates, social posts, WordPress drafts, SEO fixes, Drive files, Google Docs) that the platform carries out through each feature's own helper once staff approve, plus `generate_image` with a monthly image cap, "Save to Drive" for large run files, and a parity script for comparing the platform agent with the Discord agent.

**Architecture:**
- `propose_action` saves only a typed, zod-validated payload as `AgentProposal` kind `ACTION`. Nothing runs when it is proposed.
- On Approve, a compare-and-set claim moves the action PENDING/FAILED → RUNNING. The action's executor creates the feature's own row through the feature's own create helper (added to that feature's lib where missing) and runs the feature's approve or publish step as the approving user, through `tenantDb(agencyId)`. The result is DONE or FAILED, with a link or a plain error.
- Large files stay on the sidecar for 7 days (contract C2) and are streamed to the client's Drive on request. Generated images are stored as `AgentFile` rows and returned to the run as C1 tool files.

**Tech Stack:** Next.js 16 App Router (server actions, route handlers), React 19, shadcn/ui, Prisma 7 (hand-written migration), zod, googleapis (Drive), HighLevel API v2 through `crmFetch`, Jest (node environment, `*.test.ts` only).

**Spec:** `docs/superpowers/specs/2026-12-10-agent-workbench-design.md`: §6.3, §6.4, §6.5, §6.6, §6.7 (Business Profile content update), §7, §8a, §9 (the HighLevel decision). Shared contracts C1 and C2 are in `docs/superpowers/plans/2026-12-10-agent-workbench-roadmap.md`. Read both before starting.

**Where the code goes:** a new worktree and branch `feat/agent-actions`, cut from `staging` **after W2 (`docs/superpowers/plans/2026-12-10-agent-workbench-w2-read-tools.md`) has merged**. Both plans touch `src/lib/agency-agents/mcp/`. W3 relies on W2's `gbp_read`, which gives agents the review ids that `gbp_review_reply` needs, and on W2's `getLocationProfile` / `getCategories` (W2 Task 10), which `gbp_profile_update` reads before and after a change. W2 owns `gbp_read`, `gsc_query`, `ga4_report`, `drive_list`, `drive_read`, `keyword_data` and `serp_check`; this plan doesn't touch them. Use the `superpowers:using-git-worktrees` skill. Never recursively delete a worktree folder: its `node_modules` is a junction to the main checkout's.

## Global Constraints

- **Tenant isolation:**
  - Portal, chat, tool and action code reach client data only through `tenantDb(agencyId)`. `agencyId` comes from `portalAuth()` / `requirePortalWrite()` or from the run token, never from the request body.
  - Raw `@/lib/prisma` is allowed only for platform-only models (`Agency`, `SystemSettings`, `AgentUsage`, `AgentToolCall`, `GhlLocation`), for reading encrypted logins after a tenant check (`blogAutomationConfig` WordPress login), and inside existing feature helpers that already prove the row through `db` first.
  - Every new Prisma model goes in exactly one of `TENANT_MODELS` (`src/lib/tenant/model-paths.ts` `PARENTS`) or `PLATFORM_ONLY_MODELS`.
  - Every new model gets a retention decision in `src/lib/retention/rules.ts` (`rules.test.ts` fails otherwise).
- **One write path (spec §4, §8a):**
  - An executor never writes a feature's table itself, and never calls a provider API that the feature wraps. It calls the feature's `*With(db, …)` helper or the feature's create helper.
  - Where a feature has no create helper, add it to the feature's own lib, so the feature's UI and the agent share it.
- **Guards on every approval (spec §6.3, §8a), in this order:**
  1. `requirePortalWrite()`. A team MEMBER viewer can read actions but not approve them.
  2. The row, through `tenantDb(me.agencyId)`. A foreign id and a missing id both get `Not found.`
  3. `agentAccessBlock(agency, row.agentKey)`.
  4. The target feature key (`ACTION_FEATURE`, below).
  5. The client is ACTIVE.
  6. The payload still parses.
  7. The claim.
  8. The executor's preflight: the connection, the channel and `OUTBOUND_MODE`.
  9. The feature helper, with its own checks.
- **Feature keys per kind (§8a):**
  - `drive_save`, `google_doc`, `wp_draft`, `wp_update_draft`: `tool:agents`
  - `gbp_post`, `gbp_review_reply`, `gbp_profile_update`: `tool:gbp`
  - `social_post`: `tool:content`
  - `seo_fix`: `tool:seo-fixes`
  - `task` stays `propose_task` (`tool:tasks`) and is unchanged.
- **Safe mode:**
  - `OUTBOUND_MODE` stays the guard at the send layer. Every new send function calls `assertOutboundAllowed` on its first line.
  - Executors also check `outboundAllowed` in preflight, so a refused send creates no feature row.
  - Under `off`/`test`, only Drive writes with reason `agent-deliverable` and `AGENTS=on` pass. GBP, social, HighLevel (`crm`) and WordPress stay refused under `off` and allowlist-only under `test`.
  - Schedulers (the new 5-minute scheduled-posts job) run only where `src/lib/scheduler.ts` already runs: `live`.
- **Whose accounts (grey-label rule 1):**
  - GBP uses the existing `isGbpConfigured` / `locationUsableByClient` (agency → grey → fail).
  - Drive uses `clientDriveRoot` / `getClientDrive` (agency → grey → fail).
  - WordPress uses the client's own Blog-settings login.
  - Social uses the client's own connections. HighLevel uses the client's own linked location install.
  - Never an env login. A BROKEN agency connection fails; it never falls to grey.
- **Email:** none of the nine kinds sends email. A future email kind must go through `pickSender` + `clientEmailGate` (rules 2 and 3).
- **Text agencies can read:**
  - Never "Magnet", "MagnetOS", "Sonic", `info@team.marketing`, or a vendor behind a tool ("OpenAI", "DataForSEO").
  - "HighLevel" is allowed: it is the agency's own CRM.
  - Errors stored on an action are fixed public texts. Raw provider text goes only to `AgentProposal.errorDetail`, which is shown to team viewers only, and to the server log.
- **Files (C1, C2):**
  - Inline run files keep 5 MB per file, 10 MB per run and 20 files (unchanged).
  - Large files up to 500 MB are never stored in the database; they are streamed from the sidecar to Drive.
  - C1 file names: 1 to 100 characters of `[A-Za-z0-9._-]`, no leading dot, no `..`.
- **Image cap (§8a):** `SystemSettings.agentDefaultMonthlyImageCap` default **100**, override `Agency.agentMonthlyImageCap`. The house agency is uncapped. The cap is checked at call time, counted in `AgentUsage.images` per UTC month, and an unknown agency gets the default.
- **UI:** works in light and dark mode, semantic tokens only, cards `rounded-2xl border border-border bg-card`, following `docs/ui-patterns.md` and the existing `DeliverableCard` / `ProposalCard`.
- **Migrations:**
  - Never `prisma migrate dev`.
  - Write `migration.sql` with the Write tool (no BOM, never PowerShell `Set-Content`). Confirm `.env` points at `platform_dev` and `OUTBOUND_MODE=off`, then `npx prisma migrate deploy` and `npx prisma generate`.
  - Additive only. New enum values are added with `ALTER TYPE … ADD VALUE IF NOT EXISTS` and are not used anywhere else in the same migration.
- **Tests run with:**
  - `npx jest --testPathIgnorePatterns=/node_modules/ --testPathIgnorePatterns='[.]integration[.]test[.]ts$' -- <paths>`
  - Only when `.env` points at a `platform_*` database and sets `OUTBOUND_MODE=off`. If that can't be confirmed, stop and ask.
  - Before each task's commit, run `npx tsc --noEmit` and `npm run lint`. Before the last task's commit, also run the full unit suite.
- **Tests per grey-label rule 8:**
  - two agencies (a HOUSE agency and a WHITE_LABEL canary);
  - a cross-agency test for every new action, tool and route (agency B can't read, approve, edit, dismiss or cancel agency A's action by id);
  - an `OUTBOUND_MODE=off` refusal test for every send.
- **Commits:**
  - Lowercase prefixes.
  - Stage specific files, never `.claude/settings.local.json`.
  - Trailer `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
  - Never push. Local merges to `staging` only when asked.

## Decisions this plan makes (spec §10 leaves them to the plan)

1. **Statuses.**
   - `AgentProposalStatus` gains `RUNNING`, `DONE` and `FAILED`.
   - ACTION rows use PENDING → RUNNING → DONE | FAILED, and PENDING | FAILED → DISMISSED.
   - `ACCEPTED` stays for BRAIN_UPDATE and TASK, which keep their own accept path. The spec's "ACCEPTED" for actions is RUNNING → DONE here.
   - FAILED can be approved again. There is no automatic retry.
2. **Idempotency and edits.**
   - `AgentProposal.targetId` holds the feature row or external id as soon as the executor creates it. Approving again after FAILED reuses that target instead of creating a second one. A social post re-sends only its unpublished channels.
   - `version` increments on every edit, and the approve claim requires the version it read. So an edit that lands between reading and claiming makes the approval refuse with `This action changed. Review it again.`
   - Editing or dismissing a FAILED action with a target first discards that target through the feature's discard helper.
3. **Inline execution.**
   - Approval runs inside the server action. A large-file transfer has a 10-minute limit.
   - A RUNNING action older than 15 minutes is marked FAILED when read, with `This action stopped before finishing. Check the result before approving it again.`
4. **GBP schedule.** `GbpPost` gains `scheduledFor` and a `SCHEDULED` state. Approving a post with a future `scheduledFor` claims QUEUED → SCHEDULED without a Google call. A new 5-minute `scheduled-posts` job publishes due posts. Discard cancels a SCHEDULED post. "A scheduled post is DONE once the feature has accepted it with its schedule" (§8a).
5. **Social posts need a feature row.**
   - `SocialPost` hangs off `BlogPost`, so standalone posts get a new tenant model `ClientSocialPost` in the Blog & Social area (`src/lib/blog/social-posts.ts`), with create, publish, cancel and scheduled-publish helpers.
   - Platform channels publish through the existing connectors (`getConnector`), and the 5-minute job publishes scheduled ones.
   - On the HighLevel route, HighLevel's Social Planner holds the schedule.
6. **"HighLevel connected for that client" (§9):**
   - The client has an active `GHL` data-source id (read through `tenantDb`) and the platform has that location's install (`GhlLocation`).
   - If the install lacks the Social Planner scopes, the action FAILS with `Reconnect HighLevel for this client to allow social posts.` It does not silently switch to platform channels (same rule as a broken connection). See Question 2.
7. **Images in posts.**
   - The run's image is re-encoded to JPEG (max 2048 px, metadata dropped, via `sharp`) and saved to `<client Drive root>/AI agents/Business Profile images` or `…/Social images`, with reason `agent-deliverable`.
   - It is shared anyone-with-link, as the GBP feature already does for post images (`pickPostImage`).
   - GBP uses `driveDirectUrl`. Platform social channels use a signed public media URL (new kind `social`), the way blog posts do.
8. **`seo_fix` maps to the SEO Fixes queue.**
   - SEO Fixes v1 never writes to client sites (`.claude/rules/seo-autopilot.md`; one-click apply is v2, not built). The spec's "apply path, which already writes to WordPress" doesn't exist.
   - Approving `seo_fix` creates an OPEN `SeoFix` (under a new `SeoScan` kind `AGENT`), checked by the feature's own validators. Staff apply it by hand and Mark done, as with every fix. See Question 1.
9. **Large files (§6.4, §8a, C2):**
   - No new object store. Inline limits stay 5 MB / 10 MB / 20 (C2), and this plan raises them only if the sidecar changes C2.
   - `largeFiles` is stored on the assistant message. Save to Drive streams `GET /platform/agent-files/<runId>/<name>` into Drive and checks `X-Sha256`. `runId` is the assistant message id.
   - After 7 days a large file shows as expired.
10. **Image cap:** `reserveAgentImage` increments `AgentUsage.images` atomically, with the condition `images < cap`. A failed generation gives the reservation back. Only images actually made count.
11. **Generated images** are saved at tool time as an `AgentFile` of the chat's RUNNING assistant message, so they appear with the reply and actions can name them. They are also returned as a C1 file, and the sidecar puts them in `./in/`. An `./out` file with the same name as an already-stored file is not stored twice.
12. **Image provider:** `generateImage` from `src/lib/agents/image-gen` with provider `OPENAI`. The model is `SystemSettings.defaultImageModel` when `defaultImageProvider` is `OPENAI`, else `gpt-image-1`.
13. **Order of kinds (§10):** GBP post, social post and WordPress draft come first among the executor tasks. Kinds without an executor yet answer `This kind of action isn't available yet.` on Approve.
14. **Business Profile content update (§6.7):**
    - Approve can carry options. `gbp_profile_update` uses them for the ticked fields and the category confirmation, stored as `AgentProposal.approval` on the claim (Tasks 1, 6, 13). Other kinds take none.
    - `before` is read at propose time and checked again at approval; a field someone changed in between fails the action instead of overwriting it.
    - Google may hold an edit for review, so DONE means Google accepted the request. The result note says per field whether it is applied, waiting for review or shown differently by Google.

## Review Focus

1. **Two approvals at once, or Approve during an Edit:**
   - Only one run happens. The second click or the second staff member gets `Already approved.`
   - An approval racing an edit gets `This action changed. Review it again.` and runs nothing.
   - Task 6 tests: `two approvals claim once` and `approve after an edit refuses`.
2. **Approve again after FAILED must never post twice:**
   - The target is reused.
   - GBP doesn't create a second `GbpPost`.
   - A social post republishes only channels not yet PUBLISHED.
   - Tests: Task 6 `approve again reuses the target`, Task 8 `approve again after a Google failure reuses the post`, Task 9 `retry posts only the failed channel`.
3. **A schedule that has passed by the time staff approve.** For example, the agent proposed tomorrow 09:00 and staff approve two days later. The approval is refused before the claim with `The scheduled time has passed. Edit the time or clear it.`, and the status is unchanged. Task 4 `schedule window` and Task 6 `past schedule refuses before claim`.
4. **A file the action names isn't there:** an agent typo, a run that failed, or a large file past 7 days. The action is FAILED with a readable text and no feature row is created. Task 2 `expired large file is refused without a fetch`, Task 8 `missing image fails before create`, Task 11 `drive_save of an unknown file fails`.
5. **A Business Profile edit that would undo someone's change or slip a category through:** a field changed on Google since the proposal fails before any write, and categories are never sent unless staff ticked and confirmed them. Task 13 `a field changed since the proposal fails before any write` and `categories without confirmation are refused before the claim`.
6. **The process dies mid-approval (a deploy):**
   - RUNNING over 15 minutes reads as FAILED with the check-first text.
   - Approving again reuses the saved target.
   - Task 6 `stale RUNNING becomes FAILED`.

---

### Task 1: Models and migration

**Files:**
- Modify: `prisma/schema.prisma`, `src/lib/tenant/model-paths.ts`, `src/lib/retention/rules.ts`
- Create: `prisma/migrations/<timestamp after the newest on staging post-W2>_agent_actions/migration.sql`
- Test: `src/lib/tenant/__tests__/model-paths.test.ts` (extend), `src/lib/retention/__tests__/rules.test.ts` (runs as is)

**Interfaces:**
- Produces (Prisma):
  - `enum AgentProposalKind` + `ACTION`. `enum AgentProposalStatus` + `RUNNING`, `DONE`, `FAILED`.
  - `AgentProposal` gains:
    - `actionKind String?`
    - `version Int @default(0)`
    - `targetId String?`
    - `resultUrl String?`
    - `resultNote String?`
    - `error String?`, a public text
    - `errorDetail String?`, raw and at most 500 characters, team only
    - `attempts Int @default(0)`
    - `approval Json?`: the options staff chose on Approve (for `gbp_profile_update`, the ticked fields and the category confirmation), stored on the claim
    - `startedAt DateTime?`
    - `finishedAt DateTime?`
    - `updatedAt DateTime @default(now()) @updatedAt`
    - `@@index([status, startedAt])`
  - `AgentChatMessage` gains `largeFiles Json @default("[]")`. Entries: `{ name, size, sha256, driveFileId?, driveUrl? }`.
  - `AgentUsage` gains `images Int @default(0)`. `SystemSettings` gains `agentDefaultMonthlyImageCap Int @default(100)`. `Agency` gains `agentMonthlyImageCap Int?` (null = the default).
  - `enum GbpPostState` + `SCHEDULED`. `GbpPost` gains `scheduledFor DateTime?` and `@@index([status, scheduledFor])`.
  - `enum SeoScanKind` + `AGENT`.
  - `enum ClientSocialPostStatus { QUEUED SCHEDULED PUBLISHING PUBLISHED PARTIAL FAILED CANCELLED }`.
  - `model ClientSocialPost`:
    - `id String @id @default(cuid())`
    - `clientAccountId` (relation `clientAccount`, `onDelete: Cascade`)
    - `via String`: `PLATFORM | HIGHLEVEL`
    - `text String @db.Text`
    - `link String?`
    - `channels SocialChannel[]`
    - `imageDriveFileId String?`
    - `scheduledFor DateTime?`
    - `status ClientSocialPostStatus @default(QUEUED)`
    - `results Json @default("[]")`: `[{ channel, status: "PUBLISHED"|"FAILED", externalId?, url?, error? }]`
    - `externalId String?` (the HighLevel post id)
    - `error String?`
    - `source String @default("portal")`: `agent | portal`
    - `createdById String?`
    - `publishedAt DateTime?`
    - `createdAt`, `updatedAt`
    - `@@index([clientAccountId, status])`, `@@index([status, scheduledFor])`
    - `ClientAccount` gains `clientSocialPosts ClientSocialPost[]`.
- Produces (tenant and retention):
  - `PARENTS.ClientSocialPost = ["clientAccount", "clientAccountId", "ClientAccount"]`.
  - `KEPT_FOR_GOOD.ClientSocialPost = OWNED`.
  - The `AgentProposal.decided` rule's `extraWhere` becomes `"status" NOT IN ('PENDING', 'RUNNING')`.

- [ ] **Step 1: Write the failing test.** In `model-paths.test.ts`, test `"ClientSocialPost is a client tenant model"`: `TENANT_MODELS.ClientSocialPost.carrier === "ClientAccount"` and its path is `["clientAccount"]`. Add a `rules.test.ts` case `"decided AgentProposal rule keeps open actions"`: the rule's `extraWhere` contains `'PENDING'` and `'RUNNING'`.
- [ ] **Step 2: Run** both. Expected: FAIL.
- [ ] **Step 3: Edit** `schema.prisma`, `model-paths.ts` and `rules.ts`. Write `migration.sql` with the Write tool, using only:
  - `ALTER TYPE … ADD VALUE IF NOT EXISTS`
  - `CREATE TYPE`
  - `CREATE TABLE`
  - `ALTER TABLE … ADD COLUMN`
  - `CREATE INDEX`
  - `ADD CONSTRAINT … FOREIGN KEY`

  Don't reference a new enum value in a default or an index in the same file.
- [ ] **Step 4: Apply.** Run `npx prisma migrate deploy`, then `npx prisma generate`. Expected: "1 migration applied". On drift, stop and report.
- [ ] **Step 5: Run** the tests, `src/lib/tenant/__tests__`, `src/lib/retention/__tests__` and `npx tsc --noEmit`. Expected: PASS.
- [ ] **Step 6: Commit** `feat(agents): action, large file, image cap and social post models`.

### Task 2: Large run files (C2) and Save to Drive

**Files:**
- Modify:
  - `src/lib/agency-agents/sidecar-run.ts`
  - `src/lib/agency-agents/chat-run.ts`
  - `src/lib/agents/skills/sidecar-request.ts`
  - `src/lib/blog/video/drive.ts`
  - `src/lib/agency-agents/deliver.ts`
  - `src/actions/agency-agent-work.ts`
  - `src/lib/agency-agents/chat-read.ts`
  - `src/components/agency-agents/AgentChatPanel.tsx`
- Create: `src/lib/agency-agents/run-files.ts`, `src/components/agency-agents/LargeFileRow.tsx`
- Test:
  - `src/lib/agency-agents/__tests__/sidecar-run.test.ts` (extend)
  - `src/lib/agency-agents/__tests__/chat-run.test.ts` (extend)
  - `src/lib/agency-agents/__tests__/run-files.test.ts`
  - `src/lib/agency-agents/__tests__/deliver.test.ts` (extend)
  - `src/actions/__tests__/portal-write-guard.test.ts`

**Interfaces:**
- Produces:
  - In `sidecar-run.ts`:
    - `type LargeRunFile = { name: string; size: number; sha256: string }`.
    - `AgentRunResult.largeFiles: LargeRunFile[]`.
    - `parseLargeFiles(v: unknown): LargeRunFile[]` keeps an entry only when:
      - its name passes `isAgentFileName`;
      - its size is an integer from 1 to 524,288,000;
      - its sha256 matches `/^[a-f0-9]{64}$/`.

      At most 100 entries; a non-array gives `[]`.
  - `sidecarGet(path: string, opts?: { timeoutMs?: number; signal?: AbortSignal }): Promise<Response>`: signed like `sidecarPost`, with method `GET` and an empty body.
  - In `run-files.ts`:
    - `LARGE_FILE_DAYS = 7`
    - `largeFileExpiresAt(finishedAt: Date): Date`
    - `mimeTypeFor(name: string): string`, moved from `chat-run.ts`, adding `pdf`, `gif`, `mp4`, `mov`, `zip`, `docx`, `xlsx`, `pptx`
    - `fetchLargeRunFile(runId: string, name: string, opts?: { signal?: AbortSignal }): Promise<{ body: ReadableStream<Uint8Array>; size: number; sha256: string } | null>`: 404 gives null; any other non-200 throws
    - `type RunFile = { kind: "stored"; name: string; mimeType: string; data: Buffer } | { kind: "large"; name: string; size: number; sha256: string; expiresAt: Date }`
    - `loadRunFile(db: TenantDb, ref: { chatId: string; messageId: string | null }, name: string): Promise<RunFile | null>`: stored files first, then the message's `largeFiles`; null when `messageId` is null
  - `uploadStream(parentId: string, name: string, mimeType: string, body: Readable, owner: DriveOwner, opts?: OutboundOpts): Promise<{ id: string; url: string }>` in `drive.ts`. It calls `assertOutboundAllowed("drive", parentId, opts)` first and passes the stream as googleapis `media.body` without buffering.
  - In `deliver.ts`:
    - `agentDeliveryFolder(clientAccountId: string, agentKey: string, folderName: string): Promise<{ folderId: string; owner: DriveOwner } | null>`: root / `AI agents` / `<Agent label>` / `folderName`, reason `agent-deliverable`; null when there is no Drive folder. Extracted from `saveDeliverableToDrive`, which now uses it.
    - `saveRunFileToDrive(agencyId: string, input: { clientAccountId: string; chatId: string; messageId: string; agentKey: string; name: string; folderName: string; fileId?: string }): Promise<DeliverResult & { fileId?: string }>`:
      - stored files go through `uploadReplace`;
      - large files go `fetchLargeRunFile` → a sha256 Transform → `uploadStream`, with a 10-minute abort;
      - a sha256 mismatch trashes the upload and returns `The file didn't arrive whole. Try again.`;
      - an expired file, or a sidecar 404, returns `This file has expired. Ask the agent to make it again.` without fetching (expired) or uploading.
    - `saveLargeFileToDrive(agencyId: string, messageId: string, name: string): Promise<DeliverResult>`:
      - finds the message through `tenantDb` (its chat gives the client and agentKey);
      - an agency-level chat gives `Save to Drive needs a client chat.`;
      - the folder is `deliverableFolderName("Files", finishedAt)`;
      - it writes `driveFileId` and `driveUrl` into that `largeFiles` entry.
  - Server action `saveAgentLargeFileToDrive(messageId: string, name: string): Promise<DeliverResult>`: `requirePortalWrite`, then the message through `tenantDb`, then `agentBlock`, then the lib.
  - In `chat-read.ts`: `LargeFileView = { name: string; size: number; expiresAt: string; expired: boolean; driveUrl: string | null }`, `ChatMessageView.largeFiles: LargeFileView[]` and `toLargeFileViews(raw: unknown, finishedAt: Date | null, now: Date): LargeFileView[]`.

- [ ] **Step 1: Write failing tests:**
  - `sidecar-run.test.ts` `"done frame largeFiles are parsed"`: a `done` frame with one valid entry and one with `name: "../x"` returns only the valid one; a frame without `largeFiles` gives `[]`.
  - `chat-run.test.ts`:
    - `"largeFiles stored on DONE"`: the DONE `updateMany` data has `largeFiles` equal to the parsed list.
    - `"out file already stored is not stored twice"`: an existing `AgentFile` named `image-1.png` on the message (from `generate_image`) plus `done.files` with `image-1.png` gives no second `createMany` row.
  - `run-files.test.ts`:
    - `"loadRunFile prefers stored"`;
    - `"loadRunFile finds a large file"`;
    - `"null messageId gives null"`;
    - `"fetchLargeRunFile 404 is null"`, where `sidecarGet` is mocked and the call is `/agent-files/<runId>/<name>` with the name URL-encoded.
  - `deliver.test.ts` (Drive and sidecar mocked, real `outbound.ts`):
    - `"large file streams to Drive under off with AGENTS=on"`: `uploadStream` is called with reason `agent-deliverable`, and the entry gets `driveUrl`.
    - `"off without AGENTS refuses large save"` → `Saving to Drive is off right now.`
    - `"expired large file is refused without a fetch"`: `finishedAt` is 8 days ago, so `fetchLargeRunFile` is not called.
    - `"sha mismatch trashes the upload"`.
    - `"agency-level chat refuses"`.
    - `"agency B can't save agency A's large file"` → `Not found.`
  - `portal-write-guard.test.ts`: add `saveAgentLargeFileToDrive`.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.**
  - `chat-run.ts` reads the message's stored file names inside the DONE transaction and skips those names.
  - `AgentChatPanel` renders `LargeFileRow` under a reply: the name, the size, "Keeps until <date>" or an `Expired` chip, and Save to Drive (disabled when `!canWrite`, with `TEAM_READ_ONLY`, or on agency-level chats with the hint) then Open in Drive.
- [ ] **Step 4: Run** the tests, `src/lib/blog/__tests__`, `npx tsc --noEmit` and `npm run lint`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(agents): keep large run files on the sidecar and save them to Drive`.

### Task 3: `generate_image` and the image cap

**Files:**
- Create: `src/lib/agency-agents/images.ts`, `src/lib/agency-agents/mcp/image-tools.ts`
- Modify:
  - `src/lib/agency-agents/usage.ts`
  - `src/lib/agency-agents/mcp/tool-kit.ts` (add the C1 helper only if W2 didn't)
  - `src/lib/agency-agents/mcp/server.ts`
  - `src/actions/agency-agents-admin.ts`
  - `src/actions/agency-agent-chat.ts` (`getAgentUsage`)
  - `src/components/agency-agents/AgentUsageCard.tsx`
  - `src/app/api/agency-agents/files/[fileId]/route.ts`
- Test:
  - `src/lib/agency-agents/__tests__/usage.test.ts` (extend)
  - `src/lib/agency-agents/__tests__/image-tools.test.ts`
  - `src/app/api/agency-agents/files/[fileId]/__tests__/route.test.ts` (extend)

**Interfaces:**
- Consumes: C1. If W2 added a file-block helper to `tool-kit.ts`, use it. Otherwise add `fileResource(name: string, mimeType: string, data: Buffer)`, which returns `{ type: "resource", resource: { uri: "agent-file:///<name>", mimeType, blob: <base64> } }`.
- Produces:
  - In `usage.ts`:
    - `IMAGE_CAP_REACHED = "Your agency has used this month's images."`
    - `agentImageCap(agencyId: string): Promise<number | null>`: HOUSE gives null; else the override, else the SystemSettings default, which an unknown agency also gets.
    - `reserveAgentImage(agencyId: string, now?: Date): Promise<boolean>`: upsert the month row, then `updateMany({ where: { agencyId, month, images: { lt: cap } }, data: { images: { increment: 1 } } })`; the house agency increments without a condition.
    - `releaseAgentImage(agencyId: string, now?: Date): Promise<void>`: decrements, never below 0.
    - `agentUsageSummary` now returns `{ runs, cap, images, imageCap }`.
  - In `images.ts`: `resolveAgentImageModel(): Promise<{ provider: "OPENAI"; model: string }>` (Decision 12) and `nextImageName(taken: string[], requested: string | undefined, ext: "png" | "jpg" | "webp", now: Date): string`. The default is `image-<YYYYMMDD>-<4 hex>.<ext>`, and a taken name gets `-2`, `-3` before the extension.
  - Tool `generate_image(clientAccountId, prompt 1..4000, aspectRatio?: "1:1"|"16:9"|"9:16"|"4:3"|"3:4", name?)`, in this order:
    1. `assertClientInScope`.
    2. Reserve, or the error `IMAGE_CAP_REACHED`.
    3. `generateImage`. On a throw: release, and a provider refusal gives `The image couldn't be made from that prompt. Try different wording.`, anything else `Image generation isn't available right now.`
    4. Find the chat's RUNNING assistant message through `tenantDb` (none for `agent:try` chats).
    5. Store an `AgentFile` when there is a message.
    6. Return `content: [ { type: "text", text: "Image saved as <name> (<w>x<h>). Name it in propose_action or propose_deliverable; the runner saves it to ./in/<name>." }, fileResource(...) ]`.

    The description mentions no vendor.
  - `setAgencyAgentImageCap(agencyId: string, cap: number | null): Promise<{ ok: true } | { error: string }>`: ADMIN or MANAGER; cap is an integer from 0 to 100000, or null.
  - File route: `?inline=1` with a stored `image/png`, `image/jpeg` or `image/webp` file answers `Content-Disposition: inline`, still with `nosniff`. Any other type stays an attachment.

- [ ] **Step 1: Write failing tests:**
  - `usage.test.ts`:
    - `"house agency has no image cap"`;
    - `"default image cap is 100"`;
    - `"reserve refuses at the cap"`: `updateMany` count 0 gives false;
    - `"release never goes below zero"`.
  - `image-tools.test.ts` (`generateImage` and prisma mocked):
    - `"agency B's token is refused agency A's client"` → `CLIENT_SCOPE_REFUSAL`, and `generateImage` is not called;
    - `"cap reached refuses before generating"`;
    - `"failed generation releases the reservation"`;
    - `"image stored on the running message and returned as a file block"`: an `AgentFile` is created with the RUNNING message's id, and the result has a text block first and a `resource` block with an `agent-file:///` uri;
    - `"no running message still returns the file"`;
    - `"no vendor name in description or errors"`: none contains `OpenAI` or `GPT`;
    - `"two agencies"`: the house agency at 500 images is still allowed and the canary at 100 is refused.
  - `route.test.ts`: `"inline only for raster images"`. A png with `?inline=1` gets `inline`; an html file with `?inline=1` gets `attachment`.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.**
  - Register the tool in `buildAgentMcpServer`.
  - `AgentUsageCard` shows "Images: n of cap" (or "n, no cap"), editable like the run cap through `setAgencyAgentImageCap`.
  - Remove "Image caps wait for generate_image" from the rules file in Task 15.
- [ ] **Step 4: Run** the tests, `npx tsc --noEmit` and `npm run lint`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(agents): generate_image with a monthly image cap`.

### Task 4: Action kinds, payload schemas and previews (pure)

**Files:**
- Create: `src/lib/agency-agents/actions/kinds.ts`, `src/lib/agency-agents/actions/preview.ts`
- Test: `src/lib/agency-agents/actions/__tests__/kinds.test.ts`, `src/lib/agency-agents/actions/__tests__/preview.test.ts`

**Interfaces:**
- Produces (`kinds.ts`, client-safe: zod only, no server imports):
  - `ACTION_KINDS = ["gbp_post", "gbp_review_reply", "social_post", "wp_draft", "wp_update_draft", "seo_fix", "drive_save", "google_doc"] as const` and `type ActionKind`.
  - `ACTION_FEATURE: Record<ActionKind, string>`, as in Global Constraints.
  - `ACTION_FEATURE_LABEL: Record<ActionKind, string>`: `Business Profile`, `Content`, `SEO Fixes`, `AI agents`.
  - `AGENT_SOCIAL_CHANNELS = { facebook: "FACEBOOK", instagram: "INSTAGRAM", gbp: "GBP", linkedin: "LINKEDIN", x: "X", pinterest: "PINTEREST" } as const`.
  - `type ActionPayloadMap`: one type per kind.
  - Payload rules. A message names the field, e.g. `body: Text is over 1,500 characters.`

    | Kind | Fields |
    |---|---|
    | `gbp_post` | `body` 1–1500; `ctaType?` one of `BOOK ORDER SHOP LEARN_MORE SIGN_UP CALL`; `ctaUrl?` https ≤ 2000, required when `ctaType` is set and not `CALL`; `imageFile?` (C1 name rule); `scheduledFor?` ISO 8601 with an offset or `Z` |
    | `gbp_review_reply` | `reviewId` 1–200 of `[A-Za-z0-9_-]`; `text` 1–4096 |
    | `social_post` | `text` 1–2200; `channels` 1–6 unique keys of `AGENT_SOCIAL_CHANNELS`; `link?` https; `imageFile?`; `scheduledFor?`. With `instagram`, `imageFile` is required ("Instagram posts need an image."). With `x`, text is at most 280. |
    | `wp_draft` | `type` `post` or `page`; `title` 1–200; `markdown` 1–150,000 |
    | `wp_update_draft` | `wordpressPostId` `/^\d{1,12}$/`; `type`; `title?`; `markdown?`; at least one of the two |
    | `seo_fix` | discriminated on `type`. `TITLE_META`: `pageUrl` https ≤ 2000, `query?` ≤ 200, `title`, `metaDescription`, `altTitle`, `altMetaDescription`, `why` ≤ 1000. `SCHEMA`: `pageUrl`, `jsonLd` (an object), `notes` ≤ 2000, `missingFacts` ≤ 20 strings. The copy rules come later (Task 12). |
    | `drive_save` | `fileName` (C1 rule); `folder?` 1–80, no `/` or `\` |
    | `google_doc` | `title` 1–200; `markdown` 1–150,000; `folder?` |
  - `parseActionPayload(kind: string, payload: unknown, now?: Date): { ok: true; kind: ActionKind; data: ActionPayloadMap[ActionKind] } | { ok: false; error: string }`:
    - an unknown kind gives `Kind must be one of: <list>.`;
    - a `scheduledFor` outside `[now + 5 min, now + 90 days]` gives `The scheduled time has passed. Edit the time or clear it.` (past) or `Schedule no more than 90 days ahead.`;
    - unknown keys are stripped.
  - `actionFileNames(kind: ActionKind, data): string[]`: the `imageFile` or `fileName` the payload names.
  - `type EditField = { key: string; label: string; input: "text" | "textarea" | "url" | "datetime" | "select" | "channels"; options?: string[] }`, and `ACTION_EDIT_FIELDS: Record<ActionKind, EditField[]>`. Files are not editable, but `imageFile` can be cleared.
- Produces (`preview.ts`):
  - `type ActionPreview = { title: string; fields: { label: string; value: string }[]; body: string | null; imageFile: string | null; scheduledFor: string | null; via: string | null; review: { reviewer: string; stars: number; comment: string } | null }`.
  - `describeAction(kind: ActionKind, data, extras?: { via?: "PLATFORM" | "HIGHLEVEL"; review?: ActionPreview["review"] }): ActionPreview`.
  - Titles exactly:
    - `Business Profile post`
    - `Reply to a review`
    - `Social post`
    - `WordPress draft post` / `WordPress draft page`
    - `Update a WordPress draft`
    - `SEO fix: title and meta` / `SEO fix: schema`
    - `Save a file to Drive`
    - `Google Doc`
  - `via` text: `Through HighLevel Social Planner` or `Through the client's connected channels`. A social post's `fields` include `Channels: Facebook, Instagram`. The schedule is returned as ISO, and the UI formats it in the viewer's time zone.

- [ ] **Step 1: Write failing tests:**
  - `kinds.test.ts`:
    - `"every kind has a feature key"`: `ACTION_FEATURE.gbp_post === "tool:gbp"`, `social_post === "tool:content"`, `seo_fix === "tool:seo-fixes"`, `drive_save === "tool:agents"`;
    - `"gbp_post body limit"`;
    - `"ctaUrl required unless CALL"`;
    - `"instagram needs an image"`;
    - `"x caps text at 280"`;
    - `"file names follow C1"`: `../a.png` and `.env` are refused, `photo_1.png` is allowed;
    - `"schedule window"`: now + 1 min gives the past text, now + 1 day is ok, now + 91 days gives the 90-day text;
    - `"wp_update_draft needs title or markdown"`;
    - `"unknown kind lists the kinds"`.
  - `preview.test.ts`:
    - `"social preview names the route and channels"`;
    - `"review reply preview carries the review"`;
    - `"no vendor names"`: no preview title or field contains `OpenAI`, `DataForSEO`, `Magnet` or `Sonic`.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the tests and `npx tsc --noEmit`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(agents): action kinds, payload rules and previews`.

### Task 5: `propose_action` tool

**Files:**
- Create: `src/lib/agency-agents/mcp/action-tools.ts`
- Modify: `src/lib/agency-agents/mcp/server.ts`
- Test: `src/lib/agency-agents/__tests__/action-tools.test.ts`

**Interfaces:**
- Consumes: `parseActionPayload`, `ACTION_FEATURE`, `ACTION_FEATURE_LABEL` (Task 4); `seoFixDraftErrors` (Task 12, wired in that task).
- Produces: `registerAgentActionTools(server: AgentToolServer, ctx: RunContext): void` registers `propose_action` with input `{ clientAccountId: string; kind: string; payload: Record<string, unknown> }`:
  1. `assertClientInScope`, else `CLIENT_SCOPE_REFUSAL`.
  2. `parseActionPayload`, else its error.
  3. The agency has `ACTION_FEATURE[kind]` (`agencyHasFeature` on `agencyFeatures(token.agencyId)`), else `<label> is off for this agency.`
  4. For `gbp_review_reply`, the review exists for this client through `tenantDb` (`gbpReviewRecord.findFirst({ where: { reviewId, clientAccountId } })`), else `That review isn't one of this client's reviews.`
  5. At most 25 ACTION rows per chat with a null `messageId` (the run in progress), else `Too many actions in one reply. Group them, or ask staff first.`
  6. Create `AgentProposal { kind: "ACTION", actionKind, payload: data, chatId, agentKey, clientAccountId }`.
  7. Return `ok({ actionId, status: "PENDING", note: "Staff review this before anything changes." })`.

  The description lists each kind and its fields in one line each. It says files are named from `./out` or `generate_image`, that nothing changes until staff approve, and that `social_post` goes through HighLevel Social Planner when the client has HighLevel connected, else the client's connected channels.

- [ ] **Step 1: Write the failing test** `action-tools.test.ts` (tenantDb and features mocked as in the existing propose-tools tests):
  - `"agency B's token is refused agency A's client"`: no row is created;
  - `"bad payload returns the field error"`;
  - `"feature off refuses"`: no `tool:gbp` gives `Business Profile is off for this agency.`;
  - `"review of another client refused"`;
  - `"saves PENDING with actionKind and the parsed payload"`: stripped keys are absent;
  - `"26th action in one run refused"`;
  - `"nothing live is called"`: the GBP, social, WordPress and Drive modules are mocked and not called.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement** and register the tool in `buildAgentMcpServer`.
- [ ] **Step 4: Run** the tests, `npx tsc --noEmit` and `npm run lint`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(agents): propose_action tool`.

### Task 6: Approval engine and server actions

**Files:**
- Create:
  - `src/lib/agency-agents/actions/run.ts`
  - `src/lib/agency-agents/actions/executors/types.ts`
  - `src/lib/agency-agents/actions/executors/index.ts`
- Modify: `src/lib/agency-agents/deliver.ts`, `src/actions/agency-agent-work.ts`
- Test:
  - `src/lib/agency-agents/actions/__tests__/run.test.ts`
  - `src/lib/agency-agents/__tests__/deliver.test.ts` (extend)
  - `src/actions/__tests__/portal-write-guard.test.ts`
  - `src/actions/__tests__/agency-agent-work.test.ts` (create or extend)

**Interfaces:**
- Produces (`executors/types.ts`):
  - `type ActionCtx<K extends ActionKind = ActionKind>`:
    - `db: TenantDb`
    - `agencyId: string`
    - `userId: string`
    - `now: Date`
    - `proposal: { id: string; clientAccountId: string; chatId: string; messageId: string | null; agentKey: string; targetId: string | null }`
    - `payload: ActionPayloadMap[K]`
    - `approval: unknown` (parsed by the executor's `approvalSchema`; `undefined` when it has none)
    - `saveTarget(id: string): Promise<void>`
  - `type ExecResult = { ok: true; url?: string | null; note?: string | null } | { ok: false; error: string; detail?: string }`.
  - `type ActionExecutor<K>`:
    - `approvalSchema?: z.ZodType`: options staff pass on Approve. Kinds without one take none, and any options sent to them are refused with `NEEDS_EDIT`.
    - `checkApproval?(payload, approval): string | null`: a kind's own rule on the options (a public text, or null)
    - `preflight(ctx): Promise<{ error: string; detail?: string } | null>`
    - `execute(ctx): Promise<ExecResult>`
    - `discardTarget?(ctx: ActionCtx<K> & { targetId: string }): Promise<void>`
    - `isCancellable?(db: TenantDb, targetId: string): Promise<boolean>`
    - `cancelScheduled?(ctx): Promise<ExecResult>`
  - `executors/index.ts`: `ACTION_EXECUTORS: Partial<Record<ActionKind, ActionExecutor<any>>>`, empty here. Tasks 8 to 12 each add their lines.
- Produces (`run.ts`):
  - Public texts:

    | Constant | Text |
    |---|---|
    | `NOT_FOUND` | `Not found.` |
    | `ALREADY_APPROVED` | `Already approved.` |
    | `ALREADY_DISMISSED` | `Already dismissed.` |
    | `CHANGED` | `This action changed. Review it again.` |
    | `NOT_AVAILABLE` | `This kind of action isn't available yet.` |
    | `NEEDS_EDIT` | `This action needs a fix before it can run. Edit it.` |
    | `GENERIC_FAIL` | `That didn't work. Try again.` |
    | `STALE_ACTION_ERROR` | `This action stopped before finishing. Check the result before approving it again.` |

  - `type ApproveResult = { ok: true; status: "DONE"; url: string | null; note: string | null } | { ok: false; error: string; status: "PENDING" | "RUNNING" | "DONE" | "FAILED" | "DISMISSED" }`.
  - `approveAction(agencyId: string, proposalId: string, userId: string, approval?: unknown, deps?: { executors?: typeof ACTION_EXECUTORS; now?: () => Date }): Promise<ApproveResult>`:
    1. Find the ACTION row through `tenantDb`.
    2. Check the status (DONE/RUNNING → `ALREADY_APPROVED`, DISMISSED → `ALREADY_DISMISSED`).
    3. Check the executor exists.
    4. `parseActionPayload(…, now)`. A schedule error is returned as-is; another failure gives `NEEDS_EDIT`. The status is unchanged.
       Then parse `approval` with the executor's `approvalSchema` and run `checkApproval(payload, approval)`. A failure returns that text (or `NEEDS_EDIT`), again with the status unchanged.
    5. `featureBlockFor(clientAccountId, [ACTION_FEATURE[kind]], label)`.
    6. Check the client is ACTIVE through `tenantDb`.
    7. Claim: `updateMany({ where: { id, status: <read status>, version: <read version> }, data: { status: "RUNNING", decidedById: userId, decidedAt, startedAt, attempts: { increment: 1 }, approval, error: null, errorDetail: null } })`. Count 0 → re-read: a changed version gives `CHANGED`, else `ALREADY_APPROVED`.
    8. Preflight. An error → FAILED.
    9. Execute. A throw → FAILED with `GENERIC_FAIL` and the error name in `errorDetail`.
    10. Final `updateMany` conditional on RUNNING, to DONE (`resultUrl`, `resultNote`) or FAILED (`error`, `errorDetail` cut to 500 characters), with `finishedAt`.

    `saveTarget` writes `targetId` conditional on RUNNING.
  - `editAction(agencyId: string, proposalId: string, payload: unknown, version: number): Promise<{ ok: true; version: number } | { ok: false; error: string }>`:
    - only from PENDING or FAILED;
    - re-parses the payload, schedule window included;
    - for FAILED with a `targetId`, calls `discardTarget` first and clears `targetId`;
    - claims on `version`;
    - stores the payload with `version + 1` and clears `error`.
  - `dismissAction(agencyId: string, proposalId: string, userId: string): Promise<{ ok: true } | { ok: false; error: string }>`: from PENDING or FAILED. A FAILED action with a target discards that target first.
  - `cancelActionSchedule(agencyId: string, proposalId: string, userId: string): Promise<ApproveResult>`: only DONE with a `targetId` and an executor `cancelScheduled`. On ok it sets `resultNote` to `Schedule cancelled.`
  - `failStaleActions(db: TenantDb, where: { chatId?: string; clientAccountId?: string }, now?: Date): Promise<number>`: RUNNING with `startedAt < now − 15 min` becomes FAILED with `STALE_ACTION_ERROR`.
  - In `deliver.ts`: `acceptProposal` and `dismissProposal` refuse `kind: "ACTION"` with `Use Approve on the action card.`
  - Server actions in `agency-agent-work.ts`, each `requirePortalWrite()` → `ownRow(me, "proposal", id)` (`tenantDb` + `agentBlock`) → the lib:
    - `approveAgentAction(id: string, approval?: unknown): Promise<ApproveResult>`
    - `editAgentAction(id: string, payload: unknown, version: number)`
    - `dismissAgentAction(id: string)`
    - `cancelAgentActionSchedule(id: string)`

    Each calls `revalidatePath("/portal/clients/<clientId>")` inside a try.

- [ ] **Step 1: Write failing tests** in `run.test.ts`. Use a fake executor map, an in-memory `tenantDb` mock whose `updateMany` honours the `where`, and a real `parseActionPayload`.
  - `"two approvals claim once"`: two concurrent `approveAction` calls; one returns DONE and the other `Already approved.`; `execute` is called once.
  - `"approve after an edit refuses"`: version 0 is read, then an edit bumps it, then the claim → `CHANGED`, and `execute` is not called.
  - `"past schedule refuses before claim"`: status stays PENDING.
  - `"preflight error marks FAILED"`: `error` is the preflight text; approving again is allowed and `attempts` becomes 2.
  - `"approve again reuses the target"`: the first execute calls `saveTarget("t1")` and then fails; the second sees `proposal.targetId === "t1"`.
  - `"thrown executor error stores a public text"`: `error === GENERIC_FAIL`, and `errorDetail` has no stack.
  - `"stale RUNNING becomes FAILED"`.
  - `"feature off refuses without a claim"`.
  - `"no executor gives NOT_AVAILABLE"`.
  - `"edit on FAILED discards the target"`.
  - `"dismiss from FAILED"`.
  - `"cancel only for DONE with a cancellable target"`.
  - `"approval options go through the executor schema"`: a fake executor with `approvalSchema` gets the parsed options in `ctx.approval` and they are stored on the row; options sent to a kind without a schema give `NEEDS_EDIT` with no claim; a `checkApproval` text is returned with the status unchanged.
  - `"agency B can't approve, edit, dismiss or cancel agency A's action"`: each gives `Not found.` through `tenantDb("agB")`.
  - `deliver.test.ts`: `"accepting an ACTION through acceptProposal is refused"`.
  - `agency-agent-work.test.ts`:
    - `"MEMBER viewer can't approve"` → `TEAM_READ_ONLY`;
    - `"agent switched off blocks approval"`.
  - `portal-write-guard.test.ts`: add the four actions.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the tests, `npx tsc --noEmit` and `npm run lint`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(agents): approve, edit, dismiss and cancel agent actions`.

### Task 7: Action cards (chat and client page)

**Files:**
- Modify:
  - `src/lib/agency-agents/chat-read.ts`
  - `src/actions/agency-agent-chat.ts`
  - `src/components/agency-agents/AgentChatPanel.tsx`
  - `src/app/(portal)/portal/clients/[clientId]/page.tsx`
  - `src/actions/__tests__/portal-write-guard.test.ts` (`PORTAL_READS`)
- Create:
  - `src/components/agency-agents/ActionCard.tsx`
  - `src/components/agency-agents/ActionEditDialog.tsx`
  - `src/components/agency-agents/ClientActionsCard.tsx`
  - `src/components/agency-agents/action-state.ts`
- Test:
  - `src/lib/agency-agents/__tests__/chat-read.test.ts` (extend)
  - `src/components/agency-agents/__tests__/action-state.test.ts`
  - `src/app/(portal)/portal/__tests__/client-page-tabs.test.ts` (extend)

**Interfaces:**
- Consumes: `describeAction`, `ACTION_EDIT_FIELDS`, `parseActionPayload` (Task 4); the server actions (Task 6); `ACTION_EXECUTORS[kind].isCancellable`; `resolveSocialRoute` (Task 9; the via line is left out until then).
- Produces:
  - `ActionView`:
    - `id`
    - `actionKind: ActionKind`
    - `status: "PENDING" | "RUNNING" | "DONE" | "FAILED" | "DISMISSED"`
    - `version: number`
    - `payload` (for Edit)
    - `preview: ActionPreview`
    - `imageFileId: string | null`
    - `clientAccountId`, `clientName`, `agentKey`
    - `error: string | null`
    - `errorDetail?: string` (the key is present only for the team viewer)
    - `resultUrl: string | null`, `resultNote: string | null`
    - `canCancel: boolean`
    - `createdAt: string`
  - `toActionViews(db: TenantDb, rows, opts: { team: boolean; now: Date }): Promise<ActionView[]>`: batched. Review rows come for `gbp_review_reply`, `AgentFile` ids for the named images (same `messageId`), and `canCancel` comes through the executors.
  - `ChatMessageView.actions: ActionView[]`. `ProposalView`s no longer include ACTION rows.
  - `loadClientActions(db: TenantDb, clientAccountId: string, opts): Promise<ActionView[]>`: open ones (PENDING, RUNNING, FAILED) first, then the latest 30 decided, newest first. It calls `failStaleActions` first.
  - `loadChatView` also calls `failStaleActions(db, { chatId })`.
  - Read actions (portal reads, `portalAuth`): `listClientActions(clientAccountId: string)` and `getAgentAction(id: string): Promise<Result<ActionView>>`.
  - `actionButtons(v: ActionView, canWrite: boolean): { approve: boolean; edit: boolean; dismiss: boolean; cancel: boolean; approveLabel: "Approve" | "Approve again" }` and `actionChip(status): { label: string; tone: "warn" | "info" | "good" | "bad" | "muted" }`. Labels: `Waiting for approval`, `Running`, `Done`, `Failed`, `Dismissed`.
- UI:
  - `ActionCard`:
    - the kind chip and client name;
    - the preview: the title, the via line, fields, the full body (collapsible past 400 characters), the image (`/api/agency-agents/files/<id>?inline=1`) and the review being answered;
    - the schedule in the viewer's time zone;
    - Approve / Edit / Dismiss (disabled with `TEAM_READ_ONLY` when `!canWrite`);
    - on DONE, the result link (`Open`) or note, plus `Cancel scheduled post` when `canCancel`;
    - on FAILED, the error, plus `errorDetail` in a muted block for the team, and `Approve again`;
    - while RUNNING, polls `getAgentAction` every 4 s.
  - Kinds with approval options render their own approve body (Task 13 adds the Business Profile update one); `ActionCard` passes its options to `approveAgentAction`.
  - `ActionEditDialog`: fields from `ACTION_EDIT_FIELDS`, client-side `parseActionPayload` for instant errors, submit through `editAgentAction` with `version`.
  - `ClientActionsCard`: "Agent actions" on the client page's This month tab, above `ClientDeliverablesCard`, when agents are on.

- [ ] **Step 1: Write failing tests:**
  - `action-state.test.ts`:
    - `"PENDING shows approve, edit, dismiss"`;
    - `"FAILED says Approve again"`;
    - `"DONE shows cancel only when canCancel"`;
    - `"read-only viewer gets no enabled buttons"`.
  - `chat-read.test.ts`:
    - `"actions attach to their reply and leave proposals"`;
    - `"errorDetail only for the team"`: the key is absent for an agency viewer;
    - `"image file id resolved from the same reply"`;
    - `"agency B's chat view doesn't include agency A's actions"`.
  - `client-page-tabs.test.ts`: `"ClientActionsCard renders when agents are on"` and `"hidden when off"`.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the tests, `npx tsc --noEmit` and `npm run lint`. Expected: PASS.
- [ ] **Step 5: Browser check** with `npm run dev`, using a seeded PENDING `gbp_post` and a FAILED `social_post` row on `platform_dev`. Check the chat panel and the client page in **light and dark** mode, and as a MEMBER viewer (buttons disabled).
- [ ] **Step 6: Commit** `feat(agents): action cards in chat and on the client page`.

### Task 8: Business Profile post and review reply

**Files:**
- Create: `src/lib/platform/post-images.ts`, `src/lib/agency-agents/actions/executors/gbp.ts`
- Modify:
  - `src/lib/gbp/config.ts` (`GbpDb` gains `gbpPost.create`)
  - `src/lib/gbp/post-actions.ts`
  - `src/lib/gbp/post-scheduler.ts`
  - `src/lib/scheduler.ts`
  - `src/lib/tool-pages/gbp.ts`
  - `src/lib/agency-agents/actions/executors/index.ts`
- Test:
  - `src/lib/gbp/__tests__/post-actions.test.ts` (extend)
  - `src/lib/gbp/__tests__/post-scheduler.test.ts` (extend)
  - `src/lib/platform/__tests__/post-images.test.ts`
  - `src/lib/agency-agents/actions/__tests__/gbp-executor.test.ts`
  - `src/lib/tool-pages/__tests__/gbp.test.ts` (extend)

**Interfaces:**
- Consumes: `ActionExecutor` (Task 6), `loadRunFile` (Task 2).
- Produces:
  - `savePostImage(clientAccountId: string, image: { name: string; mimeType: string; data: Buffer }, folder: "Business Profile images" | "Social images"): Promise<{ driveFileId: string; publicUrl: string }>`:
    - accepts only png, jpeg and webp, else throws `PostImageError("Only PNG, JPEG or WebP images can be posted.")`;
    - `sharp` rotate → resize to fit 2048 → JPEG quality 85;
    - saved under `clientDriveRoot` / `AI agents` / `folder` with reason `agent-deliverable`;
    - an anyone-reader permission, best effort;
    - `publicUrl = driveDirectUrl(id)`;
    - no Drive folder throws `PostImageError(NO_DRIVE_FOLDER_MESSAGE)`.
  - `createGbpPostFromPayloadWith(db: GbpDb, clientAccountId: string, input: { body: string; ctaType?: string | null; ctaUrl?: string | null; image?: { driveFileId: string; publicUrl: string } | null; scheduledFor?: Date | null }): Promise<{ ok: true; postId: string } | { ok: false; error: string }>`:
    - proves the client through `db.clientAccount.findFirst`, else `Not found`;
    - checks `featureBlockFor(…, ["tool:gbp"], "Business Profile")`;
    - takes the location from `getClientGbpLocationNames(clientAccountId)[0]`, else `No Business Profile location is linked to this client.`;
    - creates a QUEUED post with `contentStrategy: "AGENT"`, `imageSource: "AGENT"` when there is an image, and `scheduledFor`.
  - `approveGbpPostWith` (changed): with `scheduledFor > now`, it claims QUEUED → SCHEDULED (with `publishedByUserId`) and makes no Google call. Otherwise it behaves as today, with the publish body extracted to `publishClaimedGbpPost(db, post)`.
  - `discardGbpPostWith` (changed): its claim statuses gain `SCHEDULED`.
  - `publishDueGbpPosts(now?: Date): Promise<{ published: number; failed: number }>`:
    - SCHEDULED posts with `scheduledFor <= now`, oldest first, at most 50;
    - claim SCHEDULED → PUBLISHED, then `createLocalPost`;
    - a failure → FAILED with `error`, with no revert to SCHEDULED, so it never loops.
  - `scheduler.ts`: a new job `"*/5 * * * *"` called `scheduled-posts`, which calls `publishDueGbpPosts` (Task 9 adds the social half) inside a try/catch.
  - `loadGbpPage`: SCHEDULED posts are listed in History with `Scheduled for <date>`, and the client row's `next` takes the earliest `scheduledFor`.
  - `gbpPostExecutor`:
    - Preflight:
      1. `isGbpConfigured({ clientAccountId })`, else `Connect Business Profile for this agency first.`
      2. A location, else `No Business Profile location is linked to this client.`
      3. `outboundAllowed("gbp", location)`, else `Posting to Business Profile is off right now.`
    - Execute:
      - with no target: the image goes `loadRunFile` → `savePostImage` (a missing file gives `The image <name> wasn't saved from the run.`; a stored file only, since a large file gives `That image is too large to post.`), then `createGbpPostFromPayloadWith`, then `saveTarget`;
      - then `approveGbpPostWith(db, postId, userId)`;
      - ok gives `note` `Posted to Business Profile.` or `Scheduled for <ISO>.`;
      - `Already handled` on a post that is already PUBLISHED or SCHEDULED counts as ok;
      - any other error gives `Posting to Business Profile failed. Try again.` with the raw text in `detail`.
    - `discardTarget` and `cancelScheduled` go through `discardGbpPostWith`. `isCancellable` is true when the post is SCHEDULED.
  - `gbpReviewReplyExecutor`:
    - Preflight:
      1. The review through `tenantDb` with the same `clientAccountId`, else `That review isn't available.`
      2. `replyState === "POSTED"` or `ownerReplyComment` set gives `This review already has a reply.`
      3. `isGbpConfigured`.
      4. `outboundAllowed("gbp", rec.locationName)`, else `Replying on Business Profile is off right now.`
    - Execute: `postGbpReplyWith(db, reviewId, text, userId)`, the target is the record id, and the note is `Reply posted.`

- [ ] **Step 1: Write failing tests:**
  - `post-actions.test.ts`:
    - `"createGbpPostFromPayloadWith creates a QUEUED AGENT post through db"`;
    - `"foreign client is Not found"` (a tenant db mock without the client);
    - `"approve with a future schedule claims SCHEDULED and doesn't call Google"`;
    - `"discard cancels a SCHEDULED post"`.
  - `post-scheduler.test.ts`:
    - `"publishDueGbpPosts publishes due SCHEDULED posts"`;
    - `"a failed scheduled publish goes FAILED, not back to SCHEDULED"`.
  - `post-images.test.ts`:
    - `"re-encodes to JPEG and uploads with agent-deliverable"`;
    - `"refuses gif"`;
    - `"no Drive folder throws the plain text"`.
  - `gbp-executor.test.ts` (feature helpers mocked except where noted):
    - `"OUTBOUND_MODE=off refuses before creating anything"` (real `outbound.ts`): the error is the off text, and neither `createGbpPostFromPayloadWith` nor `createLocalPost` is called;
    - `"missing image fails before create"`;
    - `"approve again after a Google failure reuses the post"`: the first attempt saves target `p1` and approve fails; the second calls `approveGbpPostWith` with `p1` and never creates;
    - `"two agencies"`: the house agency's own GBP login passes preflight, a canary on grey (`isGbpConfigured` true) passes, and a canary with no login is refused with the connect text;
    - `"review reply: already replied refused"`;
    - `"review reply: off refuses, replyToReview not called"`;
    - `"review of agency A's client refused for agency B"` → `That review isn't available.`
  - `gbp.test.ts` (tool pages): `"scheduled post shows in History and next"`.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.** Register both executors in `executors/index.ts`.
- [ ] **Step 4: Run** the tests, `src/lib/gbp/__tests__`, `src/lib/tool-pages/__tests__`, `npx tsc --noEmit` and `npm run lint`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(agents): Business Profile post and review reply actions`.

### Task 9: Social post through the platform's channels

**Files:**
- Create: `src/lib/blog/social-posts.ts`, `src/lib/agency-agents/actions/executors/social.ts`
- Modify:
  - `src/lib/meta/public-media.ts` (`MediaKind` + `"social"`)
  - `src/app/api/blog/public-media/[token]/route.ts`
  - `src/lib/scheduler.ts`
  - `src/lib/tool-pages/content.ts`
  - `src/lib/agency-agents/actions/executors/index.ts`
- Test:
  - `src/lib/blog/__tests__/social-posts.test.ts`
  - `src/lib/agency-agents/actions/__tests__/social-executor.test.ts`
  - `src/app/api/blog/public-media/__tests__/route.test.ts` (extend or create)
  - `src/lib/tool-pages/__tests__/content.test.ts` (extend)

**Interfaces:**
- Consumes: `savePostImage` (Task 8), `getConnector` (`src/lib/blog/channels`), `loadRunFile` (Task 2).
- Produces (`social-posts.ts`, the one write path for `ClientSocialPost`):
  - `type SocialRoute = { via: "PLATFORM" } | { via: "HIGHLEVEL"; locationId: string; canPost: boolean }`.
  - `resolveSocialRoute(db: TenantDb, clientAccountId: string): Promise<SocialRoute>`: PLATFORM only here; Task 10 adds HIGHLEVEL.
  - `createClientSocialPostWith(db: TenantDb, clientAccountId: string, input: { via: "PLATFORM" | "HIGHLEVEL"; text: string; link?: string | null; channels: SocialChannel[]; imageDriveFileId?: string | null; scheduledFor?: Date | null; source: "agent" | "portal" }, userId: string): Promise<{ ok: true; postId: string } | { ok: false; error: string }>`: proves the client through `db`, checks `featureBlockFor(…, ["tool:content"], "Content")`, then creates a QUEUED post.
  - `publishClientSocialPost(db: TenantDb, postId: string, now?: Date): Promise<{ ok: true; status: "PUBLISHED" | "SCHEDULED" } | { ok: false; status: "PARTIAL" | "FAILED"; error: string; detail?: string }>`:
    - A future `scheduledFor` on PLATFORM claims QUEUED → SCHEDULED and returns.
    - Otherwise it claims QUEUED|FAILED|PARTIAL → PUBLISHING.
    - PLATFORM: for each channel not PUBLISHED in `results`, it calls `connector.publish({ clientAccountId, text, link, imageUrl: socialImageUrl(post), title: null })`, merges `results`, and rolls up (all PUBLISHED → PUBLISHED with `publishedAt`; some → PARTIAL; none → FAILED).
    - The HIGHLEVEL branch returns FAILED `HighLevel posting isn't available yet.` until Task 10.
  - `socialOutcomeText(results): string`, e.g. `Posted to Facebook. Instagram failed.` Channel names come from a fixed label map.
  - `cancelClientSocialPostWith(db: TenantDb, postId: string): Promise<{ ok: true } | { ok: false; error: string }>`: claims SCHEDULED (PLATFORM), QUEUED, FAILED or PARTIAL → CANCELLED; otherwise `Already handled`.
  - `publishDueClientSocialPosts(now?: Date): Promise<{ published: number; failed: number }>`: SCHEDULED PLATFORM posts that are due, at most 50, claimed SCHEDULED → PUBLISHING. The platform-wide tick uses raw prisma (team code, same as `tickGbpPosts`).
  - `socialImageUrl(post: { id: string; imageDriveFileId: string | null }): string | null`: `publicMediaUrl("social", id)`, falling back to `driveDirectUrl`.
  - The public-media route serves kind `social` as a clean JPEG from the post's `imageDriveFileId` (`fetchFullImage` with the post's `clientAccountId`), as it does for `image`.
  - `scheduler.ts`: the `scheduled-posts` job also calls `publishDueClientSocialPosts`.
  - `loadContentPage` History lists `ClientSocialPost` rows (PUBLISHED, PARTIAL, FAILED, SCHEDULED) as `Social post` with the channels and status.
  - `socialPostExecutor`:
    - Preflight (PLATFORM):
      1. `outboundAllowed("social", clientAccountId)`, else `Posting to social channels is off right now.` This applies to scheduled posts too, so nothing queues up to fire at switch-over.
      2. Every chosen channel's `connector.isConnected(clientAccountId)`. Else, for the first missing channel, `<Channel> isn't connected for this client. Edit the channels or connect it.`
    - Execute:
      - with no target: the image goes through `savePostImage(…, "Social images")`, then `createClientSocialPostWith(…, source "agent")`, then `saveTarget`;
      - then `publishClientSocialPost`;
      - PUBLISHED gives the note `Posted to <channels>.`, and SCHEDULED gives `Scheduled for <ISO>.`;
      - PARTIAL or FAILED is not ok: the error is `socialOutcomeText` and the detail holds the raw errors.
    - `discardTarget` and `cancelScheduled` go through `cancelClientSocialPostWith`. `isCancellable` is true when the post is SCHEDULED with via PLATFORM.

- [ ] **Step 1: Write failing tests:**
  - `social-posts.test.ts` (connectors mocked):
    - `"create needs tool:content"`;
    - `"foreign client Not found"`;
    - `"future schedule claims SCHEDULED, no connector call"`;
    - `"retry posts only the failed channel"`: results have Facebook PUBLISHED and Instagram FAILED, so the second publish calls only Instagram;
    - `"two concurrent publishes post once"`;
    - `"cancel a scheduled post"`;
    - `"due tick publishes and skips HIGHLEVEL rows"`.
  - `social-executor.test.ts`:
    - `"OUTBOUND_MODE=off refuses, no row, no connector call"` (real `outbound.ts`);
    - `"unconnected channel refused with its name"`;
    - `"partial result is FAILED with the outcome text and approve again reuses the post"`;
    - `"two agencies"`: the house agency and a canary each post through their own client's connector (`publish` is called with each `clientAccountId`);
    - `"agency B's db can't publish agency A's post"`.
  - `route.test.ts`: `"social kind serves the post image; a bad token 404s"`.
  - `content.test.ts`: `"social posts appear in History"`.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.** Register the executor. Pass `resolveSocialRoute` into `toActionViews` for the via line (Task 7's hook).
- [ ] **Step 4: Run** the tests, `src/lib/blog/__tests__`, `src/lib/tool-pages/__tests__`, `npx tsc --noEmit` and `npm run lint`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(agents): social post action through the client's connected channels`.

### Task 10: HighLevel Social Planner route

**Files:**
- Create: `src/lib/crm/social-planner.ts`
- Modify: `src/lib/crm/oauth.ts` (`REQUESTED_SCOPES`), `src/lib/blog/social-posts.ts`, `src/lib/agency-agents/actions/executors/social.ts`
- Test:
  - `src/lib/crm/__tests__/social-planner.test.ts`
  - `src/lib/blog/__tests__/social-posts.test.ts` (extend)
  - `src/lib/agency-agents/actions/__tests__/social-executor.test.ts` (extend)

**Interfaces:**
- Consumes: `crmFetch(locationId, path, init)` (`src/lib/crm/client.ts`), `fetchFullImage`.
- Produces (`social-planner.ts`):
  - `SOCIAL_PLANNER_SCOPES = ["socialplanner/post.write", "socialplanner/account.readonly", "medias.write"]`. Add `users.readonly` only if Step 0 shows `userId` is required.
  - `clientHighLevelLocation(db: TenantDb, clientAccountId: string): Promise<{ locationId: string; canPost: boolean } | null>`:
    - the client's active `GHL` `ClientDataSourceId` through `db`;
    - then the `GhlLocation` install by `locationId` (raw prisma, platform-only install row, `select: { locationId, scopes }`);
    - `canPost` is true when `scopes` contains every `SOCIAL_PLANNER_SCOPES` entry;
    - null when there is no id or no install.
  - `HIGHLEVEL_PLATFORM: Record<SocialChannel, string | null>`: `FACEBOOK: "facebook"`, `INSTAGRAM: "instagram"`, `GBP: "google"`, `LINKEDIN: "linkedin"`, `X: "twitter"`, `PINTEREST: "pinterest"`, the rest null.
  - `listSocialAccounts(locationId: string): Promise<{ id: string; platform: string; name: string; expired: boolean }[]>`: GET `/social-media-posting/<locationId>/accounts`.
  - `pickAccounts(accounts, channels: SocialChannel[]): { accountIds: string[]; missing: SocialChannel[] }`: expired accounts don't count.
  - `uploadSocialMedia(locationId: string, image: { name: string; mimeType: string; data: Buffer }): Promise<string>`: `assertOutboundAllowed("crm", locationId)` first, then POST `/medias/upload-file` (multipart); returns the hosted url.
  - `createSocialPlannerPost(locationId: string, input: { accountIds: string[]; summary: string; mediaUrls: string[]; scheduleDate: Date | null }): Promise<{ postId: string }>`: `assertOutboundAllowed("crm", locationId)` first, then POST `/social-media-posting/<locationId>/posts`. A link goes at the end of `summary`.
  - `resolveSocialRoute` returns `{ via: "HIGHLEVEL", locationId, canPost }` when `clientHighLevelLocation` is non-null, else PLATFORM.
  - In `publishClientSocialPost`, the HIGHLEVEL branch:
    1. accounts → `pickAccounts`; missing channels give FAILED `<Channel> isn't connected in HighLevel for this client.`;
    2. the image comes from Drive → `uploadSocialMedia`;
    3. `createSocialPlannerPost` with `scheduleDate`;
    4. the result is PUBLISHED (no schedule) or SCHEDULED with `externalId`. HighLevel holds the schedule, and the due tick skips HIGHLEVEL.
  - Executor preflight for HIGHLEVEL:
    1. `!canPost` gives `Reconnect HighLevel for this client to allow social posts.`
    2. `outboundAllowed("crm", locationId)`, else `Posting to social channels is off right now.`

    Then the account check. The DONE note is `Sent to HighLevel Social Planner.` or `Scheduled in HighLevel Social Planner for <ISO>.` HighLevel posts are not cancellable from the card.

- [ ] **Step 0: Pin the HighLevel request shapes.**
  - Read HighLevel's API v2 docs for Social Planner "Get Accounts" and "Create Post", and Medias "Upload File". The marketplace docs are linked from `marketplace.gohighlevel.com`; use the public doc pages only, sending no project or client data.
  - Record the doc URLs in the module header.
  - Confirm the required body fields (`accountIds`, `summary`, `media[].url`/`type`, `status`, `scheduleDate`, `type: "post"`, and whether `userId` is required) and the response ids.
  - Write them as fixtures in the test.
  - If `userId` is required, read the location's users (`GET /users/?locationId=…`, scope `users.readonly`) and use the first user with an admin role. Add that scope to `SOCIAL_PLANNER_SCOPES` and note it for Jom (Question 2).
- [ ] **Step 1: Write failing tests:**
  - `social-planner.test.ts` (`crmFetch` mocked):
    - `"create post body matches the pinned shape"`;
    - `"schedule passes scheduleDate as ISO"`;
    - `"off refuses before crmFetch"` (real `outbound.ts`; `uploadSocialMedia` and `createSocialPlannerPost` both throw `OutboundBlockedError`);
    - `"pickAccounts maps channels and skips expired"`;
    - `"canPost false without planner scopes"`;
    - `"location read through the client's own data source id"`: agency B's db can't resolve agency A's client.
  - `social-posts.test.ts`: `"HIGHLEVEL route sends once and records externalId"`.
  - `social-executor.test.ts`:
    - `"HighLevel linked without scopes fails with Reconnect, no fallback to channels"`: connectors are not called;
    - `"HighLevel route under off refuses"`;
    - `"two agencies"`: a client with HighLevel goes HIGHLEVEL and a client without goes PLATFORM.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.** Add the scopes to `REQUESTED_SCOPES` with a comment that the Marketplace app needs them too and existing installs must re-authorize.
- [ ] **Step 4: Run** the tests, `src/lib/crm/__tests__`, `npx tsc --noEmit` and `npm run lint`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(agents): social posts through HighLevel Social Planner when connected`.

### Task 11: WordPress draft, update draft, Drive file and Google Doc

**Files:**
- Create: `src/lib/agency-agents/actions/executors/wordpress.ts`, `src/lib/agency-agents/actions/executors/drive.ts`
- Modify: `src/lib/wordpress/client.ts`, `src/lib/agency-agents/deliver.ts`, `src/lib/agency-agents/actions/executors/index.ts`
- Test:
  - `src/lib/wordpress/__tests__/wp-draft.test.ts` (extend)
  - `src/lib/agency-agents/__tests__/deliver.test.ts` (extend)
  - `src/lib/agency-agents/actions/__tests__/wp-drive-executors.test.ts`

**Interfaces:**
- Consumes: `agentDeliveryFolder` and `saveRunFileToDrive` (Task 2).
- Produces:
  - `wpUpdateDraft(creds: WpCreds, input: { type: "post" | "page"; id: string; title?: string; html?: string }): Promise<{ id: number; editUrl: string }>`:
    - GET `/<posts|pages>/<id>?context=edit` through `wpFetch`;
    - a status outside `draft | pending | auto-draft` throws `WpNotDraftError`;
    - then POST the update with `status: "draft"`;
    - the outbound guard applies through `wpFetch` (non-GET).
  - In `deliver.ts`:
    - `createWordPressDraftFor(clientAccountId: string, input: { type: "post" | "page"; title: string; markdown: string }): Promise<{ ok: true; url: string; id: string } | { ok: false; error: string }>`, extracted from `sendDeliverableToWordPress`, which now uses it. Same texts (`WP_NO_LOGIN`, `WP_OFF`, `WP_FAILED`).
    - `updateWordPressDraftFor(clientAccountId: string, input: { id: string; type: "post" | "page"; title?: string; markdown?: string }): Promise<DeliverResult>`: `WpNotDraftError` gives `Only drafts can be changed. This one isn't a draft any more.`
    - `saveGoogleDocFor(clientAccountId: string, agentKey: string, input: { title: string; markdown: string; folder?: string; fileId?: string }, now: Date): Promise<DeliverResult & { fileId?: string }>`: the folder is `agentDeliveryFolder(…, folder ?? deliverableFolderName(title, now))`; `uploadReplace` with `convertTo: GOOGLE_DOC`, reason `agent-deliverable`, and `fileId` when updating.
  - Executors:
    - `wpDraftExecutor`:
      - preflight: creds, else `WP_NO_LOGIN`; then `outboundAllowed("wordpress", siteUrl)`, else `WP_OFF`;
      - execute: with a target, return its edit url; else create and `saveTarget(id)`;
      - note `Draft created. Publish it from WordPress.`
    - `wpUpdateDraftExecutor`: the same preflight, then `updateWordPressDraftFor`.
    - `driveSaveExecutor`:
      - preflight: `clientDriveRoot`, else `NO_DRIVE_FOLDER_MESSAGE`; then `outboundAllowed("drive", root, { reason: "agent-deliverable" })`, else `Saving to Drive is off right now.`;
      - execute: `saveRunFileToDrive` with the proposal's `chatId`/`messageId` (a missing file gives `That file wasn't saved from the run.`), passing `fileId: targetId` on approve again.
    - `googleDocExecutor`: the same preflight, then `saveGoogleDocFor`, and `saveTarget(fileId)`.

- [ ] **Step 1: Write failing tests:**
  - `wp-draft.test.ts`:
    - `"update refuses a published post"`;
    - `"update keeps status draft"`;
    - `"update under off throws OutboundBlockedError"`.
  - `deliver.test.ts`: `"sendDeliverableToWordPress still works through createWordPressDraftFor"` (the existing tests stay green).
  - `wp-drive-executors.test.ts`:
    - `"wp_draft under off refuses, wpCreateDraft not called"`;
    - `"wp_draft approve again returns the existing draft"`;
    - `"drive_save of an unknown file fails"`;
    - `"drive_save under off with AGENTS=on passes with agent-deliverable"`;
    - `"google_doc approve again updates the same doc"` (`fileId` is passed);
    - `"two agencies"`: the house agency's Drive login and a canary on grey both resolve, and a canary with neither gets `NO_DRIVE_FOLDER_MESSAGE`;
    - `"agency B's db can't reach agency A's run file"`.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement** and register the four executors.
- [ ] **Step 4: Run** the tests, `src/lib/blog/__tests__`, `npx tsc --noEmit` and `npm run lint`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(agents): WordPress draft, Drive file and Google Doc actions`.

### Task 12: SEO fix into the SEO Fixes queue

**Files:**
- Create: `src/lib/agency-agents/actions/executors/seo.ts`
- Modify:
  - `src/lib/seo-autopilot/fix-actions.ts` (`SeoDb` gains `seoScan.create`, `seoFix.create`)
  - `src/lib/tool-pages/seo-fixes.ts`
  - `src/lib/agency-agents/mcp/action-tools.ts`
  - `src/lib/agency-agents/actions/executors/index.ts`
- Test:
  - `src/lib/seo-autopilot/__tests__/fix-actions.test.ts` (extend)
  - `src/lib/agency-agents/actions/__tests__/seo-executor.test.ts`
  - `src/lib/tool-pages/__tests__/seo-fixes.test.ts` (extend)
  - `src/lib/agency-agents/__tests__/action-tools.test.ts` (extend)

**Interfaces:**
- Consumes: `validateTitleMeta`, `validateSchemaDraft` (`validate.ts`), `loadClient` (`submit.ts`, facts), `normalizePageUrl` (`urls.ts`), `readPage` (`page-reader.ts`).
- Produces:
  - `seoFixDraftErrors(clientAccountId: string, input: SeoFixActionInput): Promise<string[]>`: the feature's own validators with the client's facts. TITLE_META also checks the query's words when `query` is given.
  - `createSeoFixFromDraftWith(db: SeoDb, clientAccountId: string, input: SeoFixActionInput, userId: string): Promise<{ ok: true; fixId: string } | { ok: false; error: string }>`:
    1. Proves the client through `db`.
    2. `featureBlockFor(…, ["tool:seo-fixes"], "SEO Fixes")`.
    3. The page host must match the client's website host (ignoring `www.`), else `That page isn't on this client's website.`
    4. `seoFixDraftErrors`. Errors are joined with `; `.
    5. An OPEN twin (client, page, type) gives `OPEN_TWIN`.
    6. `readPage(pageUrl)`, best effort, gives `current` (title/meta, or `{}`) and `plugin`.
    7. Creates `SeoScan { kind: "AGENT", status: "DONE", types: [type], createdById: userId, finishedAt, message: "Added by an agent" }` and `SeoFix { status: "OPEN", evidence: { source: "agent" }, expectedGain: 0, draft }`. A unique violation (P2002) gives `OPEN_TWIN`.
  - `propose_action` calls `seoFixDraftErrors` for `seo_fix` and returns the errors to the agent, so it can fix them before staff see the action.
  - `seoFixExecutor`:
    - preflight: none (nothing is sent);
    - execute: `createSeoFixFromDraftWith(db, …)`, then `saveTarget(fixId)`;
    - `url: "/portal/tools/seo-fixes?tab=review"`;
    - `note: "Added to SEO Fixes. Apply it on the site, then mark it done."`
  - `loadSeoFixesPage` (and `seoFixesCounts`): "last scan" and "problem" ignore `kind: "AGENT"` scans.

- [ ] **Step 1: Write failing tests:**
  - `fix-actions.test.ts`:
    - `"agent fix lands OPEN under an AGENT scan"`;
    - `"off-site page refused"`;
    - `"dash in the title refused with the rule text"`;
    - `"open twin refused"`;
    - `"foreign client Not found"`.
  - `seo-executor.test.ts`:
    - `"seo_fix needs tool:seo-fixes"` (through `approveAction` with the real feature map);
    - `"approve again reuses the fix"`.
  - `seo-fixes.test.ts`: `"AGENT scans don't count as the last scan"`.
  - `action-tools.test.ts`: `"seo_fix copy errors go back to the agent"`.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement** and register the executor.
- [ ] **Step 4: Run** the tests, `src/lib/seo-autopilot/__tests__`, `npx tsc --noEmit` and `npm run lint`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(agents): SEO fix action adds to the SEO Fixes queue`.

### Task 13: Business Profile content update (`gbp_profile_update`)

Spec §6.7. Bryce wants this once in a client's first month of SEO: the agent rewrites the description and services, and changes categories and hours only when needed. Staff tick each field to send. Google's Business Information API v1 `locations.patch` carries it; products have no API and stay a manual step.

**Files:**
- Create:
  - `src/lib/gbp/profile-patch.ts` (pure: payload rules helpers, Google body and mask, diff, field status, result note)
  - `src/lib/agency-agents/actions/executors/gbp-profile.ts`
  - `src/components/agency-agents/ProfileUpdateBody.tsx` (the card's before/after view and field ticks)
- Modify:
  - `src/lib/gbp/api.ts` (write and status helpers)
  - `src/lib/agency-agents/actions/kinds.ts`, `src/lib/agency-agents/actions/preview.ts`
  - `src/lib/agency-agents/mcp/action-tools.ts`
  - `src/lib/agency-agents/actions/executors/index.ts`
  - `src/lib/agency-agents/chat-read.ts` (`lastProfileUpdateAt`)
  - `src/components/agency-agents/ActionCard.tsx`
- Test:
  - `src/lib/gbp/__tests__/profile-patch.test.ts`
  - `src/lib/gbp/__tests__/api-profile-write.test.ts`
  - `src/lib/agency-agents/actions/__tests__/kinds.test.ts` (extend)
  - `src/lib/agency-agents/actions/__tests__/preview.test.ts` (extend)
  - `src/lib/agency-agents/__tests__/action-tools.test.ts` (extend)
  - `src/lib/agency-agents/actions/__tests__/gbp-profile-executor.test.ts`
  - `src/components/agency-agents/__tests__/action-state.test.ts` (extend)

**Interfaces:**
- Consumes:
  - W2: `getLocationProfile(clientAccountId, locationId)`, `getCategories(clientAccountId, ids, regionCode, languageCode)`, `GbpLocationProfile`, `GbpService` (W2 Tasks 2 and 10). These are the read helpers; this task adds no second profile read.
  - W2 live kit: `clientSources`, `pickSource`, `loginRefusal`, and `fullLocationName` (the same location pick as `gbp_read`).
  - Task 6: `ActionExecutor.approvalSchema` / `checkApproval`, `ctx.approval`. Task 7: `ActionCard`, `toActionViews`.
  - `isGbpConfigured`, `locationUsableByClient`, `outboundAllowed`.
- Produces (`api.ts`; every call passes `{ clientAccountId }` to `authed`, so the client's own resolved login is used, agency → grey → fail):
  - `type GbpProfileMaskPath = "profile.description" | "categories" | "regularHours" | "specialHours" | "serviceItems"`
  - `type GbpLocationPatch`: the Google `Location` subset `{ profile?: { description: string }; categories?: { primaryCategory: { name: string }; additionalCategories: { name: string }[] }; regularHours?: { periods: GoogleTimePeriod[] }; specialHours?: { specialHourPeriods: GoogleSpecialHourPeriod[] }; serviceItems?: GoogleServiceItem[] }`.
  - `updateLocationProfile(locationName: string, patch: GbpLocationPatch, updateMask: GbpProfileMaskPath[], on: { clientAccountId: string; validateOnly?: boolean }): Promise<void>`:
    - first line `assertOutboundAllowed("gbp", locationName)`; `locationName` is the full `accounts/{a}/locations/{id}` name, the same target posts and replies use, so one allowlist entry covers every GBP write;
    - `PATCH ${INFO}/locations/{id}?updateMask=<paths joined by ",">` (plus `&validateOnly=true` when asked) with the JSON body;
    - an empty mask throws before any call.
  - `getLocationGoogleUpdated(clientAccountId: string, locationId: string, readMask: GbpProfileMaskPath[]): Promise<{ pendingMask: string[]; diffMask: string[]; hasGoogleUpdated: boolean }>`: `GET ${INFO}/locations/{id}:getGoogleUpdated?readMask=…`; masks split on `,`.
  - `getVoiceOfMerchantState(clientAccountId: string, locationId: string): Promise<{ hasVoiceOfMerchant: boolean; verifyPending: boolean }>`: `GET https://mybusinessverifications.googleapis.com/v1/locations/{id}/VoiceOfMerchantState`.
  - `findCategories(clientAccountId: string, displayName: string, regionCode: string, languageCode: string): Promise<{ id: string; name: string }[]>`: `GET ${INFO}/categories?filter=displayName=<name>&regionCode=…&languageCode=…&view=BASIC&pageSize=10`.
  - The three reads never call the outbound guard.
- Produces (`profile-patch.ts`, pure, client-safe types):
  - `PROFILE_FIELDS = ["description", "categories", "regularHours", "specialHours", "services"] as const`, `type ProfileField`.
  - `PROFILE_MASK_PATH: Record<ProfileField, GbpProfileMaskPath>` (`description` → `profile.description`, `services` → `serviceItems`).
  - `PROFILE_FIELD_LABEL`: `Description`, `Categories`, `Regular hours`, `Special hours`, `Services`.
  - `normalizeProfileField(field, value): string`: a canonical JSON (trimmed text, periods sorted by day then time, services sorted, prices as cents) used for every "same as" check.
  - `buildProfilePatch(after: ProfileValues, fields: ProfileField[]): { body: GbpLocationPatch; mask: GbpProfileMaskPath[] }`:
    - `HH:MM` → `TimeOfDay` `{ hours, minutes }` with zero parts left out, `24:00` → `{ hours: 24 }` (close only);
    - dates → `{ year, month, day }`;
    - categories → `{ primaryCategory: { name }, additionalCategories: [{ name }] }` (always both, Google refuses one alone);
    - structured services → `{ structuredServiceItem: { serviceTypeId, description } }`, free-form → `{ freeFormServiceItem: { category, label: { displayName, description, languageCode } } }`;
    - price `{ currencyCode, amount }` → Money `{ currencyCode, units: String(whole), nanos }`.
  - `profileDiff(before: ProfileValues, after: ProfileValues, fields: ProfileField[]): ProfileDiffView`:
    - description `{ before, after }`;
    - categories `{ primaryBefore, primaryAfter, added, removed, kept }` (names, not ids);
    - hours as 7 day rows `{ day, before: string, after: string, changed }` (`Closed`, `08:00–17:00`, `Open 24 hours`, split shifts joined with `, `);
    - special hours `{ added, removed, changed }`;
    - services `{ added, removed, changed, kept }` by name.
  - `type FieldStatus = { field: ProfileField; status: "applied" | "pending" | "changed_by_google" }`.
  - `fieldStatuses(sent: ProfileField[], after: ProfileValues, live: ProfileValues, pendingMask: string[], diffMask: string[]): FieldStatus[]`: in `pendingMask` → `pending`; else in `diffMask` or live differs from `after` → `changed_by_google`; else `applied`. A mask entry matches its field's path or a sub-path (`profile`, `profile.description`).
  - `profileResultNote(statuses: FieldStatus[], opts: { verifyAgain: boolean; statusUnknown: boolean }): string`: one line per field, e.g. `Description: applied.`, `Services: waiting for Google's review.`, `Categories: Google shows a different value. Check Business Profile.`; then `Google wants this profile verified again. Open Business Profile to verify it.` when `verifyAgain`; with `statusUnknown`, only `Sent. Google's status couldn't be read; check Business Profile.`
  - `gbpErrorStatus(err: unknown): number | null` and `gbpErrorReason(err: unknown): string | null`: read the status and Google's `error.message` (cut to 200) from the `GBP PATCH <status>: <body>` text `authed` throws.
- Produces (`kinds.ts`):
  - `ACTION_KINDS` gains `"gbp_profile_update"`; `ACTION_FEATURE.gbp_profile_update = "tool:gbp"`; label `Business Profile`.
  - Payload rules (agent input; a message names the field):

    | Field | Rule |
    |---|---|
    | `locationId?` | `^[0-9]{1,30}$`; needed only when the client has more than one location |
    | `reason` | 1–1000, why these changes (shown on the card) |
    | `description?` | 1–750; no `http`, `https` or `www.` links, no HTML tags, no phone numbers (7+ digits with spaces, dots, dashes or brackets): `description: Leave links and phone numbers out. Google shows them elsewhere on the profile.` |
    | `categories?` | `{ primary: string; additional: string[] }`, additional 0–9; each a `categories/gcid:[a-z0-9_]+` id or a display name ≤ 100; no duplicates, primary not repeated in additional |
    | `regularHours?` | `{ periods: { day: MONDAY…SUNDAY; open: "HH:MM"; close: "HH:MM"; closeDay?: day }[] }`, 0–28 periods. Close after open, or `closeDay` the next day; `24:00` only as a close. A day without periods is closed. |
    | `specialHours?` | `{ date: YYYY-MM-DD; closed: boolean; open?; close?; endDate? }[]`, 0–50; dates from today to today + 365; `open` and `close` required unless `closed`; `endDate` at most one day after `date` |
    | `services?` | 0–100 of `{ kind: "structured"; serviceTypeId: 1–100; description?: ≤ 300; price? }` or `{ kind: "freeform"; categoryId; name: 1–140; description?: ≤ 250; price? }`. `price` is `{ currencyCode: 3 letters; amount: 0–1,000,000 }`. No two with the same name or service type. |
    | `manualSteps?` | 0–10 strings of 1–300 (products and anything else staff do by hand; never sent) |
    | `current` | server-filled at propose time, never from the agent: `{ locationName; locationTitle; regionCode; languageCode; before: Partial<ProfileValues>; categoryNames: Record<string, string>; serviceTypeNames: Record<string, string> }` |

    At least one of `description`, `categories`, `regularHours`, `specialHours`, `services` (`Propose at least one change.`).
  - `ACTION_EDIT_FIELDS.gbp_profile_update`: `description` (textarea), `reason` (textarea). Categories, hours and services are not editable on the card; staff leave them unticked or dismiss and ask again. An edit keeps `current`.
  - `profileApprovalSchema = z.object({ fields: z.array(z.enum(PROFILE_FIELDS)).min(1), confirmCategoryChange: z.boolean().optional() })`.
- Produces (`preview.ts`):
  - title `Business Profile update`; fields `Location: <locationTitle>`, `Changes: Description, Services`; `body` is `reason`.
  - `ActionPreview` gains `profile: { diff: ProfileDiffView; fields: ProfileField[]; manualSteps: string[] } | null` (null for other kinds).
- Produces (`propose_action`, kind `gbp_profile_update`, after Task 5's steps 1–3):
  1. Drop any `current` key the agent sent, then parse.
  2. One open per client: a PENDING, RUNNING or FAILED `gbp_profile_update` for this client gives `This client already has a Business Profile update waiting. Approve or dismiss it first.`
  3. The location, as `gbp_read` picks it: `clientSources(agencyId, clientId, "GOOGLE_GBP")` → `pickSource(locationId)` → `fullLocationName`. Same errors as `gbp_read` (`Business Profile isn't connected for this client yet.`, `That Business Profile isn't one of this client's.`, `The connected login can't see this Business Profile.`, and the more-than-one-location error that lists them).
  4. `getLocationProfile`. A login error gives `loginRefusal`'s text; anything else `The Business Profile couldn't be read right now. Try again.`
  5. Categories: ids go through `getCategories` (a missing id: `categories: <id> isn't a Google category.`); names through `findCategories` with an exact, case-insensitive match (none: `categories: No Google category is called "<name>". Close matches: a, b, c.`). Stored as ids.
  6. Services: a structured `serviceTypeId` must be one of the service types of the categories the profile will have (proposed, else live); a free-form `categoryId` must be one of those categories. `services` with `canModifyServiceList === false` gives `Google doesn't allow services to be changed on this profile.`
  7. `specialHours` when the live profile has no regular hours and the payload adds none gives `Special hours need regular hours. Add regularHours too.`
  8. Drop every field whose `normalizeProfileField` equals the live value. None left gives `Nothing would change. The profile already has these values.`
  9. Save with `current` filled (`before` holds the live value of each remaining field).
  10. Return `ok({ actionId, status: "PENDING", changes: [<field labels>], note: "Staff review each change before it goes to Google. Products aren't included: Google has no API for them." })`.

  The tool description adds one line: "`gbp_profile_update`: description (≤ 750, no links or phone numbers), services, and only when wrong or missing categories and hours, for one location. Products can't be changed through Google's API: put them in manualSteps and tell staff in your answer to add them in Business Profile by hand."
- Produces (`gbpProfileExecutor`):
  - `approvalSchema: profileApprovalSchema`.
  - `checkApproval(payload, approval)`:
    - a ticked field the payload doesn't change gives `NEEDS_EDIT`;
    - `categories` ticked without `confirmCategoryChange: true` gives `Confirm the category change first.`;
    - `specialHours` ticked, the live profile had no regular hours (`current.before.regularHours` empty) and `regularHours` not ticked gives `Special hours need regular hours. Tick regular hours too.`
  - Preflight:
    1. `isGbpConfigured({ clientAccountId })`, else `Connect Business Profile for this agency first.`
    2. `locationUsableByClient(clientAccountId, current.locationName)`, else `That Business Profile isn't one of this client's.`
    3. `outboundAllowed("gbp", current.locationName)`, else `Changing the Business Profile is off right now.` (refused under `off`; under `test` only an allowlisted location passes).
  - Execute:
    1. `getLocationProfile` again. For each ticked field: live equals the proposed value → already applied, left out of the mask (an approval again after a crash mid-write); live differs from `before` → fail with `The Business Profile changed since this was proposed. Ask the agent to propose it again.` before any write.
    2. Services ticked and `canModifyServiceList === false` → `Google doesn't allow services to be changed on this profile.`
    3. `buildProfilePatch(after, fieldsLeft)` → `updateLocationProfile(locationName, body, mask, { clientAccountId })`. Nothing left to send skips the write.
    4. Errors: 403 → `The connected Google account needs Manager or Owner access to this Business Profile.`; 400 → `Google refused the change: <gbpErrorReason>` (Google's own text, cut to 200; Google names are allowed, as in W2); anything else → `Changing the Business Profile failed. Try again.` The raw text goes to `detail`.
    5. Re-read: `getLocationProfile` and `getLocationGoogleUpdated(…, mask)` in parallel, then `fieldStatuses`. With `categories` sent, also `getVoiceOfMerchantState`; `hasVoiceOfMerchant === false` or `verifyPending` sets `verifyAgain`. A failed re-read sets `statusUnknown` and is still ok.
    6. `saveTarget(current.locationName)`; ok with `note: profileResultNote(…)` and `url` the profile's `mapsUri` (or null).
  - No `discardTarget`, `isCancellable` or `cancelScheduled`: a sent profile edit isn't undone from the card.
- Produces (card):
  - `ActionView` gains `lastProfileUpdateAt: string | null`: the newest DONE `gbp_profile_update` `finishedAt` for the client (one batched read in `toActionViews`).
  - `ProfileUpdateBody`, rendered by `ActionCard` for this kind:
    - one section per changed field with a tick (all ticked except Categories) and its before → after view from `preview.profile.diff`: the description as two blocks with the changed words marked, categories as primary before/after plus added / removed chips, hours as a 7-row table with changed rows marked, services as added / removed / changed lists with **removed services in a warning tone** ("These services will be removed from the profile.");
    - Categories carry the warning `Changing categories can make Google ask to verify this profile again, and can change which searches it shows in.`; ticking them is the confirmation and sends `confirmCategoryChange: true`;
    - a "Do by hand in Business Profile" list from `manualSteps`, with the line `Products can't be changed through Google's API.`;
    - `Last profile update: <date>` when `lastProfileUpdateAt` is set;
    - Approve is disabled until at least one field is ticked and sends `{ fields, confirmCategoryChange }`;
    - on DONE, the result note's lines as a list with `applied` / `waiting for Google's review` / `changed by Google` chips.

- [ ] **Step 0: Pin the update mask path.** Google's reference doesn't list the allowed mask paths. Read the Business Information API v1 `locations.patch` and `Location` pages (public docs only, no project or client data) and record the URLs in the `profile-patch.ts` header. Keep `profile.description`, the path the spec names. If Jom gives the go-ahead and the team owns a test listing, run one `updateLocationProfile(…, { validateOnly: true })` under `OUTBOUND_MODE=test` with that listing allowlisted; if Google refuses the sub-path, switch the path to `profile` (`Profile` holds only `description`, so it is equivalent) and note it in the header. Without that go-ahead, keep `profile.description` and add a test that pins the mapping, so the switch is one line.
- [ ] **Step 1: Write failing tests:**
  - `profile-patch.test.ts`:
    - `"hours become TimeOfDay with zero parts left out and 24:00 as a close"`;
    - `"categories always send primary and additional together"`: a mask of `categories` with only a new primary still sends the kept additional list;
    - `"services map to structured and free-form items with Money prices"`: `amount: 49.5` → `{ units: "49", nanos: 500000000 }`;
    - `"mask has only the ticked fields"`;
    - `"normalize ignores order and whitespace"`;
    - `"diff marks removed services and changed days"`;
    - `"field status: pending, changed by Google, applied"` (a `profile` entry in `pendingMask` marks the description pending);
    - `"result note says verify again after a category change"`, and `"status unknown gives the check line only"`.
  - `api-profile-write.test.ts` (fetch and `resolveClientLogin` mocked, real `outbound.ts`):
    - `"OUTBOUND_MODE=off refuses before any fetch"`: `updateLocationProfile` throws `OutboundBlockedError` and `fetch` isn't called;
    - `"test mode passes only an allowlisted location"`;
    - `"patch sends the mask and the body to locations/{id} with the client's login"`: the URL is `…/v1/locations/123?updateMask=profile.description,serviceItems`, the method `PATCH`, and `resolveClientLogin` is called with the client;
    - `"validateOnly adds the flag"`;
    - `"empty mask throws without a call"`;
    - `"getGoogleUpdated, voice of merchant and category search are reads"`: no outbound guard call.
  - `kinds.test.ts`:
    - `"gbp_profile_update needs tool:gbp"`;
    - `"description over 750 or with a link or phone number is refused"`;
    - `"more than 9 additional categories refused"`;
    - `"special hours more than a year ahead refused"`;
    - `"a free-form service name over 140 refused"`;
    - `"needs at least one change"`;
    - `"current is not accepted from the agent"` (stripped).
  - `preview.test.ts`: `"profile preview lists the changed fields and carries the diff"`.
  - `action-tools.test.ts` (`@/lib/gbp/api` mocked):
    - `"agency B's token is refused agency A's client"`: no profile read, no row;
    - `"a location of another client is refused"`;
    - `"stores before for changed fields and drops unchanged ones"`;
    - `"nothing to change is refused"`;
    - `"category names resolve to ids, an unknown one lists close matches"`;
    - `"a structured service outside the categories' service types is refused"`;
    - `"a second open profile update for the client is refused"`;
    - `"the note says products aren't included"`;
    - `"nothing is written to Google"`: `updateLocationProfile` isn't called.
  - `gbp-profile-executor.test.ts` (through `approveAction` with the real executor map; `@/lib/gbp/api` mocked unless noted):
    - `"OUTBOUND_MODE=off refuses in preflight, no Google write"` (real `outbound.ts`): FAILED with the off text, `updateLocationProfile` and `getLocationProfile` not called;
    - `"categories without confirmation are refused before the claim"`: status stays PENDING;
    - `"only the ticked fields are sent"`;
    - `"a field changed since the proposal fails before any write"`;
    - `"approve again after a crash skips fields already applied"`;
    - `"403 says the account needs Manager or Owner access"`;
    - `"400 passes Google's reason, raw text only in errorDetail"`;
    - `"pending and applied fields are reported per field"`;
    - `"a failed re-read still finishes DONE with the check line"`;
    - `"category change reads voice of merchant and says verify again"`;
    - `"two agencies"`: the house agency on its own GBP login and a canary on the grey account both pass preflight; a canary with no login is refused with the connect text;
    - `"agency B can't approve agency A's profile update"` → `Not found.`, no Google call.
  - `action-state.test.ts`: `"profile update approve needs a ticked field"` and `"categories start unticked"`.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.** Register `gbpProfileExecutor` in `executors/index.ts`. `ActionCard` renders `ProfileUpdateBody` for this kind and passes its options to `approveAgentAction`.
- [ ] **Step 4: Run** the tests, `src/lib/gbp/__tests__`, `src/lib/agency-agents`, `npx tsc --noEmit` and `npm run lint`. Expected: PASS.
- [ ] **Step 5: Browser check** with `npm run dev` and a seeded PENDING `gbp_profile_update` on `platform_dev` (a description, a removed service and a category change): the before/after view, the category warning and confirmation, the manual steps, Approve disabled with nothing ticked, in **light and dark** mode and as a MEMBER viewer. Under `OUTBOUND_MODE=off`, Approve shows the off text.
- [ ] **Step 6: Commit** `feat(agents): Business Profile content update action`.

### Task 14: Parity script and checklist

**Files:**
- Create: `src/lib/agency-agents/parity.ts`
- Modify: `scripts/agent-try.ts`, `.gitignore` (add `/agent-parity/`)
- Test: `src/lib/agency-agents/__tests__/parity.test.ts`
- Sidecar repo (separate branch in `claude-sidecar`, not this worktree): `platform-agents/REVIEW.md`

**Interfaces:**
- Consumes: `runAgencyAgent` (`largeFiles`, Task 2), `fetchLargeRunFile` (Task 2), `tenantDb`.
- Produces (`parity.ts`, pure):
  - `PARITY_JOBS = ["onboarding-audit", "monthly-seo-report", "gbp-audit-and-posts", "social-batch", "ads-report"] as const`.
  - `paritySlugOk(s: string): boolean`: `^[a-z0-9][a-z0-9-]{0,60}$`.
  - `parityFolderName(now: Date, slug: string): string`: `<YYYY-MM-DD>-<slug>`.
  - `parityChecklist(meta: { job: string; agencyName: string; clientAccountId: string | null; agentKey: string; channel: string; date: string; prompt: string }): string`:
    - Markdown with the four checks: **Correct facts**, **Complete**, **Format**, **Would the team send it**;
    - each as `- [ ] Same as Discord  - [ ] Platform worse  - [ ] Platform better` with a Notes line;
    - then `Verdict: match / not yet` and `Reviewer:`.
  - `agent:try` gains:
    - `--prompt-file <path>` (read as UTF-8; it can't be combined with `--prompt`);
    - `--parity <slug>` (validated; a `PARITY_JOBS` entry or any valid slug);
    - `--discord <path>` (optional).

    With `--parity` it writes `agent-parity/<folder>/`:

    | File | Contents |
    |---|---|
    | `prompt.txt` | the prompt |
    | `platform.md` | the full result |
    | `platform-files/` | the inline files, plus the large files fetched with `fetchLargeRunFile` |
    | `platform-work.json` | the deliverables and proposals saved with this run's `chatId`, read through `tenantDb(agencyId)`: kind, actionKind, title or payload |
    | `discord.md` | copied from `--discord`, else the stub line `Paste the Discord agent's output here.` |
    | `checklist.md` | `parityChecklist(…)` |

    It prints the folder path, never the token. Like today, it refuses unless `DATABASE_URL` is `platform_*`.
- Sidecar `platform-agents/REVIEW.md` gains a "Parity check (workbench)" section:
  - the five jobs above and the Discord skill each one is compared with;
  - how to run it (`npm run agent:try -- --agency <house id> --client <Magnet client id> --agent <key> --prompt-file <file> --parity <job> --discord <file>`, on the edge channel);
  - the four checks;
  - a results table (skill, job, date, reviewer, verdict, folder name, no client names);
  - the rule: a skill becomes `reviewed` only after its parity verdict is "match".

  It also adds one line to each agent's `AGENT.md`: changes to live accounts go through `propose_action`, images through `generate_image`. The SEO agent's `AGENT.md` also says: in a client's first month of SEO, propose one `gbp_profile_update` (description and services; categories and hours only when wrong or missing), and tell staff that products can't be changed through Google's API and must be added by hand. This is a sidecar-repo change, made and committed there.

- [ ] **Step 1: Write the failing test** `parity.test.ts`:
  - `"slug rule"`: `gbp-audit-and-posts` ok, `../x` and `Has Space` refused;
  - `"folder name uses the UTC date"`;
  - `"checklist has the four checks and no client name field"`: the four headings are present, and the output doesn't contain the agency name when it's passed as `""`.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement** `parity.ts` and wire `agent-try.ts`. Check the wiring by hand with `npm run agent:try -- --help` (prints the new flags).
- [ ] **Step 4: Run** the test, `npx tsc --noEmit` and `npm run lint`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(agents): parity mode for agent:try`.
- [ ] **Step 6: Sidecar repo.** On a branch in `claude-sidecar`, edit `platform-agents/REVIEW.md` and the `AGENT.md` lines, then run `npm run agents:check` and `npm run agents:scan`. Expected: PASS. Commit `docs(agents): parity check and action tools`. No deploy.

### Task 15: Docs and full check

**Files:**
- Modify:
  - `.claude/rules/agency-agents.md`
  - `.claude/rules/blog-media-social.md`
  - `.claude/rules/highlevel.md`
  - `.claude/rules/seo-autopilot.md`
  - `.claude/rules/agency-tool-pages.md`
  - `docs/MCP-REFERENCE.md`
  - `docs/superpowers/plans/2026-12-10-agent-workbench-roadmap.md`
- Test: full unit suite.

- [ ] **Step 1: Docs.**
  - `agency-agents.md` gains an "Actions, images and large files (W3)" section covering:
    - the `propose_action` kinds and their feature keys;
    - statuses and the claim rules;
    - `targetId`, `version` and the stale rule;
    - guard order;
    - the executors list, including `gbp_profile_update` (per-field approval, category confirmation, the stale-`before` rule, pending / applied / changed by Google);
    - `generate_image` and the image cap;
    - `largeFiles` and Save to Drive;
    - parity mode.

    Its "Read or propose only" rule is reworded: tools still change nothing live, and approved actions run through feature helpers. Remove "Image caps wait for generate_image" and the "Still open: generate_image" item. Keep the file under 40,000 characters.
  - `blog-media-social.md`: `ClientSocialPost`, the HighLevel route and the 5-minute scheduled-posts job.
  - `highlevel.md`: the Social Planner client, the new scopes and re-authorization.
  - `seo-autopilot.md`: AGENT scans and agent fixes.
  - `agency-tool-pages.md`: GBP SCHEDULED in History, social posts in Content History, and the profile write helpers in `src/lib/gbp/api.ts` (`updateLocationProfile`, `getLocationGoogleUpdated`, `getVoiceOfMerchantState`, `findCategories`).
  - `MCP-REFERENCE.md`: `propose_action` (each kind's payload, `gbp_profile_update` included, with the products note) and `generate_image`.
  - Roadmap: mark W3 built, not merged.
- [ ] **Step 2: Verify.** Run the full unit suite, `npx tsc --noEmit`, `npm run lint` and `npm run build`. Expected: all pass. Check the action card (a Business Profile update with a category change included), the edit dialog, the large file row and the usage card again in the browser, in light and dark mode.
- [ ] **Step 3: Commit** `docs(agents): approved actions, images, large files and parity`.

---

## Self-review notes

- **Spec coverage:**

  | Spec section | Task |
  |---|---|
  | §6.3 actions | 4–13 |
  | §6.7 Business Profile content update | 13 (reads: W2 Task 10) |
  | §6.4 files | 2; the inline limits stay per C2 |
  | §6.5 images | 3 |
  | §6.6 parity | 14 |
  | §7 white label | Global Constraints and per-task two-agency and cross-agency tests |
  | §8 constraints | Global Constraints |
  | §8a calls | Decisions 1–13 |
  | §9 HighLevel | 10 |

  §8a "tool files land in `./in/`" is W1 and C1. This plan only returns C1 blocks (Task 3).
- **OUTBOUND_MODE=off refusal tests:**
  - GBP post and review reply: Task 8.
  - Business Profile content update: Task 13.
  - Social through platform channels: Task 9. Through HighLevel: Task 10.
  - WordPress draft and update: Task 11.
  - Drive file, Google Doc and large file save: Tasks 2 and 11.
  - `seo_fix` and `generate_image` send nothing.
- **Cross-agency tests:**

  | Where | Task |
  |---|---|
  | propose | 5 |
  | approve, edit, dismiss, cancel | 6 |
  | chat view | 7 |
  | GBP review | 8 |
  | Business Profile update (propose, approve, location) | 13 |
  | social post | 9 |
  | HighLevel location | 10 |
  | run files | 2, 11 |
  | SEO fix | 12 |
  | image tool | 3 |
