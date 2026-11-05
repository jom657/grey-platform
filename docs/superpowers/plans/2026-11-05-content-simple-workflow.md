# Tools → Content simple workflow Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the three Content tabs with one list where every row has one button for its next step, and writing an idea takes one click in the background.

**Architecture:** A new `BlogContentRun` row tracks each run started from the page and pins the topic through `BlogAutomationConfig.manualTopicId`. One pure module (`content-row.ts`) turns tracker rows, runs, keyword lists and client readiness into row views; one client component renders them on both Tools → Content and the project Content tab.

**Tech Stack:** Next.js 16 server actions, Prisma 7, Jest, shadcn/ui, Tailwind 4.

**Spec:** `docs/superpowers/specs/2026-11-05-content-simple-workflow-design.md`

## Global Constraints

- Runs started here never auto-publish: they use the existing manual flag path.
- Status lines and button labels are exactly the spec's row table. Avoid on the default view: tier, SERP, entity stack, queue, parked, agent, sidecar.
- 60 or more is Good chance to rank. One run per client. 3 active runs overall. Stale after 20 minutes. Poll every 15 s while a run is active.
- `ClientBlogView` and all client-only data paths stay unchanged. Every new action uses `requireAdminOrManager()`.
- Automations stay independent: gate Blog behavior on Blog code paths only.
- UI follows `docs/ui-patterns.md`, works in light and dark, no `rgba` whites, at most one filled button per row.
- Write `migration.sql` with the Write tool on a new file, never through PowerShell. The database is shared with production: **stop and ask the owner before applying the migration**.
- **No commits or pushes** during execution; the owner asks for those. Don't start the dev server; the owner runs it.

## Review Focus

1. A topic removed or already written between the click and the agent reading context: the run stops with a clear failure and writes nothing else. Pinned in Task 2.
2. Two people clicking Write on the same client at once: one starts, the other gets "A post is already being written for this client." Pinned in Task 3.
3. A server restart mid-run: the client isn't locked forever; a Tier 2 topic returns to PARKED. Pinned in Task 3.
4. Rejecting a draft written from a harder keyword: it returns to PARKED, shows as an idea, and stays hidden from the client. Pinned in Task 1.
5. A keyword list where nothing could be scored: rows can still be ticked and saved, and unscored rows aren't picked up by automatic runs. Pinned in Task 4.

---

### Task 1: Schema and tracker rule changes

**Files:**
- Modify: `prisma/schema.prisma`
- Create: `prisma/migrations/20261105000000_blog_content_run/migration.sql`
- Modify: `src/lib/blog/tracker.ts`, `src/actions/blog.ts` (`rejectBlogPost`)
- Test: `src/lib/blog/__tests__/tracker.test.ts`

**Interfaces:**
- Produces: `model BlogContentRun`, enums `BlogContentRunKind { WRITE_TOPIC WRITE_NEXT WRITE_LOCAL RESEARCH }` and `BlogContentRunStatus { RUNNING DONE FAILED }`, `BlogAutomationConfig.manualTopicId String?`, `topicStatusAfterReject(topic: { source: BlogTopicSource; serpScore: number | null }): "QUEUED" | "PARKED"`, `TrackerRow.topicSource: BlogTopicSource | null`.

- [ ] **Step 1: Write failing tests in `tracker.test.ts`**

```ts
it("a rejected harder research topic goes back to parked", () => {
  expect(topicStatusAfterReject({ source: "RESEARCH", serpScore: 59 })).toBe("PARKED");
  expect(topicStatusAfterReject({ source: "RESEARCH", serpScore: 60 })).toBe("QUEUED");
  expect(topicStatusAfterReject({ source: "RESEARCH", serpScore: null })).toBe("QUEUED");
  expect(topicStatusAfterReject({ source: "QUEUED", serpScore: 10 })).toBe("QUEUED");
});

it("a rejected draft whose topic was parked shows as the idea again, hidden from clients", () => {
  const rows = buildTrackerRows([topic("t1", { status: "PARKED", serpScore: 40 })], [post("p1", { topicId: "t1", status: "REJECTED" })]);
  expect(rows[0]).toMatchObject({ status: "IDEA_TIER_2", blogPostId: null });
  expect(clientTrackerRows(rows)).toEqual([]);
});

it("rows carry the topic source", () => {
  expect(buildTrackerRows([topic("t1")], [])[0].topicSource).toBe("RESEARCH");
  expect(buildTrackerRows([], [post("p1")])[0].topicSource).toBeNull();
});
```

- [ ] **Step 2: Run:** `npx jest src/lib/blog/__tests__/tracker.test.ts` Expected: FAIL.

- [ ] **Step 3: Implement in `tracker.ts`.** Add `topicStatusAfterReject` and `topicSource`. In `buildTrackerRows` treat a REJECTED post as gone when the topic is QUEUED or PARKED. In `rejectBlogPost` select the topic's `source` and `serpScore` and set the status from the helper.

- [ ] **Step 4: Add the schema.** `BlogContentRun` fields: `id`, `clientAccountId` (relation, cascade), `kind`, `topicId String?`, `previousTopicStatus BlogTopicStatus?`, `seed String?` (area or focus, for retries), `label String`, `status @default(RUNNING)`, `message String?`, `blogPostId String?`, `researchId String?`, `startedById String`, `startedAt @default(now())`, `finishedAt DateTime?`, `dismissedAt DateTime?`, `@@index([status, startedAt])`, `@@index([clientAccountId])`. The migration adds the column, enums and table, plus:

```sql
CREATE UNIQUE INDEX "BlogContentRun_one_running_key" ON "BlogContentRun"("clientAccountId") WHERE "status" = 'RUNNING';
```

- [ ] **Step 5: Run:** `npx prisma generate; npx jest src/lib/blog/__tests__/tracker.test.ts; npx tsc --noEmit` Expected: PASS, clean. Do not apply the migration yet.

### Task 2: Write exactly the clicked topic

**Files:**
- Modify: `src/lib/blog/context.ts`, `src/lib/blog/due.ts`
- Test: `src/lib/blog/__tests__/context.test.ts`, `src/lib/blog/__tests__/due.test.ts` (create if missing)

**Interfaces:**
- Consumes: `manualTopicId`, `BlogContentRun` (Task 1).
- Produces: `export const TOPIC_GONE_BLOCK = "The idea you chose is no longer waiting to be written, so nothing was written."`

- [ ] **Step 1: Write failing tests,** in `context.test.ts`'s existing mock style:
  - `"a manual run with manualTopicId writes that topic, not the first queued"`: `topic.id` equals the pinned id, and `blogTopic.findFirst`'s `where` contains `{ id: pinned, status: "QUEUED" }`.
  - `"a pinned topic that's gone stops the run"`: `findFirst` returns null; the result's `blocked` equals `TOPIC_GONE_BLOCK` and the mode isn't RESEARCH.
  - `"a scheduled run ignores manualTopicId"`: manual flag not live; `where` has no `id`.

  And in `due.test.ts`: `"a client with a running content run isn't due"`: the client is due by date with a live manual flag, `blogContentRun.findMany` returns its id, and it isn't in `due`.

- [ ] **Step 2: Run:** `npx jest src/lib/blog/__tests__/context.test.ts src/lib/blog/__tests__/due.test.ts` Expected: FAIL.

- [ ] **Step 3: Implement.** In `buildBlogContext`, when `base.manual && config.manualTopicId` query by id and QUEUED, and return `block(TOPIC_GONE_BLOCK)` on null before the mode logic. In `filterDueBlogClients`, also read `blogContentRun` rows with status RUNNING for these clients and exclude them from `due`.

- [ ] **Step 4: Run** the same command. Expected: PASS.

### Task 3: Starting and finishing runs

**Files:**
- Create: `src/lib/blog/content-runs.ts`
- Test: `src/lib/blog/__tests__/content-runs.test.ts`

**Interfaces:**
- Consumes: `runBlogSkillFor`, `sidecarMessage` (`src/lib/blog/run.ts`), `getOrCreateBlogConfig`, `readServiceList`, `activeRunsByClient`, `BLOG_AUTOMATION_KEY`.
- Produces:

```ts
export const MAX_ACTIVE_CONTENT_RUNS = 3;
export const CONTENT_RUN_STALE_MS = 20 * 60 * 1000;
export type StartRunInput =
  | { kind: "WRITE_TOPIC"; topicId: string }
  | { kind: "WRITE_NEXT" }
  | { kind: "WRITE_LOCAL"; area?: string }
  | { kind: "RESEARCH"; focus?: string };
export type StartRunResult =
  | { ok: true; runId: string }
  | { ok: false; code: "SETUP" | "BUSY" | "LIMIT" | "NEEDS_IDEAS" | "LIST_WAITING" | "GONE" | "NOT_SET_UP"; message: string };
export type ClientReadiness = { missing: ("AI_CONTEXT" | "WEBSITE" | "SERVICES")[]; cancelled: boolean };
export function readinessOf(c: { aiContext: string | null; website: string | null; brain: unknown; status: string }): ClientReadiness;
export async function startBlogRun(clientAccountId: string, input: StartRunInput, userId: string): Promise<StartRunResult>;
export async function expireStaleContentRuns(now?: Date): Promise<void>;
export async function retryContentRun(runId: string, userId: string): Promise<StartRunResult>;
```

- [ ] **Step 1: Write failing tests** with mocked prisma and a mocked `run.ts`, one per behavior:
  - `"writes a topic: inserts RUNNING, pins it, returns before the run ends"`: `runBlogSkillFor` returns a never-resolving promise and `startBlogRun` still resolves `{ ok: true }`. The config update has `{ manualMode: "WRITE", manualTopicId: "t1" }`.
  - `"a parked topic becomes queued and remembers it"`: `previousTopicStatus: "PARKED"`, topic update `{ status: "QUEUED" }`.
  - `"a topic that isn't waiting returns GONE"`: status USED gives `code: "GONE"`, no run inserted.
  - `"a unique conflict returns BUSY"`: create rejects with `code: "P2002"`; message `"A post is already being written for this client."`.
  - `"a scheduled run for the client returns BUSY"`: `activeRunsByClient` contains the client.
  - `"three active runs return LIMIT"`: count 3; message `"3 posts are being written. Try again when one finishes."`.
  - `"setup missing returns SETUP"`: `readinessOf` lists the missing items; a cancelled client is also SETUP.
  - `"nothing queued with approve first returns NEEDS_IDEAS or LIST_WAITING"`.
  - `"finishing with a draft marks DONE with blogPostId, clears flags, notifies the starter"`: `notification.createMany` or `create` has type `PROJECT_UPDATED`, the starter's id and `linkUrl: "/tools/content"`.
  - `"finishing with no draft marks FAILED with the agent's message and restores PARKED"`.
  - `"a run that throws is FAILED and flags are cleared"`.
  - `"expire marks old RUNNING rows FAILED with 'This took too long. Try again', restores the topic, clears flags, and leaves fresh rows alone"`.
  - `"retry dismisses the old row and starts the same kind, topic and seed"`.

- [ ] **Step 2: Run:** `npx jest src/lib/blog/__tests__/content-runs.test.ts` Expected: FAIL.

- [ ] **Step 3: Implement.** Order in `startBlogRun`: `expireStaleContentRuns`, readiness, scheduled-run check, limit, per-kind checks (the two approve-first messages move here from `createBlogPostNow`; RESEARCH with a pending list is `LIST_WAITING`), insert the row, topic and config updates, then `void finish(...)`. Config data: WRITE_TOPIC `{ manualRequestedAt, manualMode: "WRITE", manualTopicId }`, WRITE_NEXT `{ manualRequestedAt, manualMode: "WRITE" }`, WRITE_LOCAL `{ manualRequestedAt, manualMode: "LOCAL", manualSeedTopic: area ?? null }`, RESEARCH `{ manualRequestedAt, manualMode: "RESEARCH", manualSeedTopic: focus ?? null }`. If setting flags fails, mark the run FAILED so it can't stay RUNNING.

  `finish` uses the success checks from `createBlogPostNow` and `runKeywordResearchNow` (`manual: true, createdAt >= startedAt`, or a research row in the window), a `finally` that clears all manual flags, and an update limited to `status: "RUNNING"`. Notifications are best-effort: title "Your blog draft is ready" or "New blog ideas are ready" on success, "A blog run didn't finish" on failure.

- [ ] **Step 4: Run** the same command. Expected: PASS.

### Task 4: Row views and the keyword chooser

**Files:**
- Create: `src/lib/blog/content-row.ts`
- Modify: `src/lib/blog/research/approve.ts`, `src/lib/blog/research/queue.ts`
- Delete: `src/lib/blog/needs-you.ts`, `src/lib/blog/__tests__/needs-you.test.ts` (their cases move to the new test)
- Test: `src/lib/blog/__tests__/content-row.test.ts`, `src/lib/blog/research/__tests__/queue.test.ts` (add to the existing file, or create)

**Interfaces:**
- Consumes: `TrackerRow`, `ClientReadiness`, `ResearchRow`.
- Produces:

```ts
export type ContentFilter = "NEEDS_YOU" | "IDEAS" | "IN_PROGRESS" | "PUBLISHED" | "REJECTED";
export type ContentAction =
  | { kind: "WRITE"; topicId: string } | { kind: "RETRY"; runId: string }
  | { kind: "CHOOSE"; researchId: string } | { kind: "SETUP"; clientAccountId: string }
  | { kind: "PUBLISHING_SETUP"; clientAccountId: string }
  | { kind: "PANEL"; blogPostId: string; focus?: PanelFocus } | { kind: "LINK"; url: string };
export type ContentRowView = {
  key: string; clientAccountId: string; clientName: string; title: string;
  statusLine: string; tone: "default" | "warning" | "danger" | "success";
  label: string | null; primary: boolean; action: ContentAction | null;
  filters: ContentFilter[]; dismissRunId: string | null; removableTopicId: string | null;
  tracker: TrackerRow | null;
};
export type ContentRunView = { id: string; clientAccountId: string; clientName: string; kind: BlogContentRunKind; topicId: string | null; label: string; status: "RUNNING" | "FAILED"; message: string | null };
export type KeywordListView = { id: string; clientAccountId: string; clientName: string; ideas: number };
export type RejectedPostView = { id: string; clientAccountId: string; clientName: string; title: string; note: string | null; createdAt: Date };
export type ContentData = {
  rows: TrackerRow[]; runs: ContentRunView[]; keywordLists: KeywordListView[]; rejected: RejectedPostView[];
  readiness: Record<string, ClientReadiness>; busyClientIds: string[];
};
export function buildContentRows(d: ContentData): ContentRowView[];
export function countByFilter(rows: ContentRowView[]): Record<ContentFilter, number>;
export function defaultFilter(counts: Record<ContentFilter, number>): ContentFilter;
export type ChooserRow = { keyword: string; title: string; service: string | null; label: "Good chance" | "Harder" | "Not worth writing" | "Not scored yet"; ticked: boolean; tickable: boolean };
export function chooserRows(rows: ResearchRow[]): ChooserRow[];
```

Extend `PanelFocus` in `placement-actions.ts` with `"publish"`.

- [ ] **Step 1: Write failing tests,** one `it.each` per line of the spec's row table asserting `statusLine`, `label`, `action.kind` and `filters`, plus:
  - Order: a row with a failed part and `CHANGES_REQUESTED` shows Fix it.
  - `PARTIAL` with a failed part is in both NEEDS_YOU and PUBLISHED.
  - No destinations: no `wpUrl`, `wordpressConfigured` false (a placement list with no WEBSITE) and no non-skipped social shows `"Nowhere to publish yet"` / Set up publishing. With WordPress set up it's Review draft.
  - A Reel `waitingForWebsite` doesn't show Share video.
  - Published line names only live destinations: `"Published on website, Google and Facebook"`. With no website link the action is PANEL.
  - Idea with a busy client: `"Waiting for the current post to finish"`, no action, keeps its remove button.
  - Idea with a RUNNING run on its topic: `"Writing now. You can leave this page"`, filter IN_PROGRESS only, no remove button.
  - Idea with a FAILED run: the message, Try again, NEEDS_YOU only, `dismissRunId` set.
  - RUNNING WRITE_NEXT and RESEARCH runs add their own rows (`"Looking for ideas"` for RESEARCH).
  - Cancelled client's idea: no action and the line `"This client is cancelled"`.
  - Tracker rows with status REJECTED are dropped and `rejected` entries become rows with filter REJECTED, View draft.
  - `defaultFilter`: NEEDS_YOU when it has rows, else IDEAS.
  - `chooserRows`: sorted by score; TIER_1 and TIER_2 ticked; SKIP untickable; a row with `skipped` is "Not scored yet", unticked, tickable.

  Queue test: `"unscored rows are only kept when asked for"`: `createTopicsFromRows` without `includeUnscored` drops them; with it, they're created PARKED with `serpScore: null`.

- [ ] **Step 2: Run:** `npx jest src/lib/blog/__tests__/content-row.test.ts src/lib/blog/research` Expected: FAIL.

- [ ] **Step 3: Implement.** `createTopicsFromRows` gains `includeUnscored?: boolean`. `approveResearch` keeps rows where `r.tier !== "SKIP" || r.skipped`, compares `pick.has(r.keyword.toLowerCase())`, and passes `includeUnscored: true`; its board-task lists treat unscored rows as parked. Unscored rows being PARKED means a schedule never writes them on its own.

- [ ] **Step 4: Run** the same command plus `npx tsc --noEmit`. Expected: tests PASS. Type errors only in files Tasks 5 and 6 replace (`blog-tracker.ts`, `TrackerView`, `ProjectBlogTab`, `NeedsYouStrip`).

### Task 5: Server actions and data loading

**Files:**
- Create: `src/actions/blog-content.ts`
- Modify: `src/actions/blog-tracker.ts`, `src/actions/blog.ts`, `src/actions/blog-research.ts`
- Test: `src/actions/__tests__/blog-content.test.ts`

**Interfaces:**
- Consumes: Tasks 3 and 4.
- Produces:

```ts
// blog-content.ts ("use server"; every action calls requireAdminOrManager)
export async function writeTopicNow(topicId: string): Promise<StartRunResult>;
export async function startNewPost(clientAccountId: string, input: { topic?: string; keyword?: string; local?: { area?: string } }): Promise<StartRunResult>;
export async function findNewIdeas(clientAccountId: string, focus?: string): Promise<StartRunResult>;
export async function retryRun(runId: string): Promise<StartRunResult>;
export async function dismissRun(runId: string): Promise<{ ok: boolean }>;
export async function getContentData(clientAccountId?: string): Promise<ContentData>;
export async function getChooser(researchId: string): Promise<{ id: string; clientName: string; rows: ChooserRow[] } | null>;
```

`getProjectBlog`'s team branch becomes `{ view: "team"; clientAccountId; clientName; content: ContentData }`.

- [ ] **Step 1: Write failing tests:**
  - `"a typed topic matching an unwritten one reuses it"`: `"  AC Repair Tampa "` matches `"ac repair tampa"` (topic or keyword, status QUEUED or PARKED), no `blogTopic.create`, and `startBlogRun` gets that id.
  - `"a new typed topic is created at the top and pinned"`: position is `min - 1`.
  - `"an empty topic is WRITE_NEXT"`.
  - `"local goes to WRITE_LOCAL with the area"`.
  - `"a client user is refused"` for each action.
  - `"getContentData includes busy clients from scheduled runs and hides dismissed and DONE runs"`.

- [ ] **Step 2: Run:** `npx jest src/actions/__tests__/blog-content.test.ts` Expected: FAIL.

- [ ] **Step 3: Implement.** `getContentData` calls `expireStaleContentRuns`, then loads rows through `loadTrackerRows` (exported from a non-action module if `"use server"` requires it, e.g. `src/lib/blog/tracker-load.ts` holding `loadTrackerRows` and `loadConnections`), runs that are RUNNING or FAILED and undismissed, pending lists with their non-SKIP count, rejected posts with `note`, readiness for every client on a row, and `busyClientIds` from `activeRunsByClient`. Remove `createBlogPostNow`, `runKeywordResearchNow`, `getBlogTracker`, and `listBlogPosts` when nothing else calls it. Only the dialogs and the page call them today.

- [ ] **Step 4: Run** the same command. Expected: PASS.

### Task 6: The list UI

**Files:**
- Create in `src/components/tools/content/`: `ContentView.tsx`, `ContentRow.tsx`, `NewPostDialog.tsx`, `FindIdeasDialog.tsx`, `ChooseIdeasDialog.tsx`, `FinishSetupDialog.tsx`, `KeywordHistoryDialog.tsx`, `RemoveTopicButton.tsx`, `tracker-csv.ts`
- Modify: `src/app/(dashboard)/tools/content/page.tsx`, `src/components/project/project-blog/ProjectBlogTab.tsx`, `BlogPostPanel.tsx`, `PlacementIcons.tsx`, `KeywordsView.tsx`, `YoutubeConnectToast.tsx`, `MetaConnectToast.tsx`
- Delete: `ContentTabs.tsx`, `TrackerView.tsx`, `TrackerTable.tsx`, `BlogPostsView.tsx`, `NeedsYouStrip.tsx`, `CreatePostDialog.tsx`, `ResearchDialog.tsx`
- Test: none (the project has no component tests); `content-row.test.ts` covers the logic and Task 8 verifies in the browser.

**Interfaces:**
- Consumes: `ContentData`, `buildContentRows`, `countByFilter`, `defaultFilter`, the Task 5 actions.
- Produces: `<ContentView initial={ContentData} clients={ClientOpt[]} fixedClient?={{ id: string; name: string }} />`.

- [ ] **Step 1: Build `ContentView`.** The header, filters and row list follow the spec. Polling: a 15 s interval calling `getContentData` only while `runs` has a RUNNING row; pause when `document.visibilityState` is hidden. When a run disappears from RUNNING between polls, toast by outcome, with a Review action if the new row's post is known. Details switch: localStorage key `content:details`, every access in try/catch. Actions from rows: WRITE calls `writeTopicNow` and refetches, with an optimistic "Writing now" state until it returns; non-ok results go to a toast, except `SETUP`, which opens `FinishSetupDialog`. LINK opens a new tab.

- [ ] **Step 2: Build `ContentRow`.** Fixed-width button column, stacking under the text below `sm`. Clicking a row with a post opens the panel; buttons `stopPropagation`. Details on shows a labelled facts grid under the row: keyword, angle, SERP, rank, published, words, notes, raw status (`TRACKER_STATUS_LABEL`). `PlacementIcons` gets `showNotMade` (default false, true with details on).

- [ ] **Step 3: Build the dialogs.** `NewPostDialog` closes on `ok`; `NEEDS_IDEAS` and `LIST_WAITING` show inline with **Find new ideas** / **Choose ideas**. `FindIdeasDialog` handles `LIST_WAITING` the same way. `ChooseIdeasDialog` uses `getChooser`, `approveKeywordResearch` and `rejectKeywordResearch`, with score details when the switch is on. `FinishSetupDialog` lists `missing`: link to the Clients page for AI Context and website, `ClientServicesCard` for services. `KeywordHistoryDialog` renders `KeywordsView` with a new `historyOnly` prop: non-pending runs, no header buttons.

- [ ] **Step 4: Wire the panel focus.** Add `id="blog-publish-to"` to the Publish to block and scroll to it for `focus === "publish"`, the same way the video card does.

- [ ] **Step 5: Replace the pages.** `page.tsx` renders `ContentView`, keeps both connect toasts, ignores `?tab=`, and shows copy in plain words. `ProjectBlogTab`'s team branch renders `ContentView` with `fixedClient` plus the same panel, dropping the section headers, keyword section and "Create posts in Tools → Content" link. Toasts' `router.replace` goes to `/tools/content`. Move `downloadTrackerCsv` to `tracker-csv.ts`, output unchanged.

- [ ] **Step 6: Run:** `npx tsc --noEmit; npm run lint` Expected: clean for these files.

### Task 7: Copy and docs

**Files:**
- Modify: `src/lib/blog/context.ts:98,120`, `src/lib/blog/research/submit.ts:2,198`, `src/components/automations/BlogSettingsSheet.tsx:179,216,229`, `src/components/tools/content/shared.tsx:62`, `CLAUDE.md`
- Test: existing suites

- [ ] **Step 1: Update the words.** Create post → New post, Research keywords → Find new ideas, the Keywords tab → Needs you, `?tab=keywords` → `/tools/content`. Check tests that pin these strings and update them.

- [ ] **Step 2: Update `CLAUDE.md`'s** Blog & Social section: the new list, `BlogContentRun`, one-click writing, renamed actions, and the migration name. Remove references to the Tracker / Keywords / Blog posts tabs and `createBlogPostNow`.

- [ ] **Step 3: Run:** `npx jest src/lib/blog src/actions src/components 2>&1 | tail -30` Expected: PASS. The known failure in `src/app/api/video/runs/__tests__/routes.test.ts` is outside this run; report it if a full-suite run shows it.

### Task 8: Apply the migration and verify

**Files:** none

- [ ] **Step 1: Ask the owner** before `npx prisma migrate deploy`, listing the pending migrations it will apply. It's the shared production database.

- [ ] **Step 2: In the browser, with the owner's dev server,** check in light and dark:
  - Filters and counts, phone width, details switch surviving a reload.
  - Write this post on a test client's idea: the row flips at once, the page can be left, and a draft appears in Needs you. Ask the owner which client first, since it spends a real run. The result is a draft only, never published.
  - A double click starts one run.
  - Set up publishing opens Blog settings; Choose ideas saves; `?tab=keywords` still opens the page.
  - Project → Content: team view uses the new list. Client view is not reachable without a client login: say so in the report.

- [ ] **Step 3: Run:** `npx tsc --noEmit; npm run lint; npm test` Expected: clean, apart from the known video routes failure.
