# Content Placements Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Show every place a blog post went (or will go) as colored icons with a per-state action menu, a "Needs you" strip for the team, placement counts for clients, and rename the project Blog tab to Content.

**Architecture:** One pure module (`src/lib/blog/placements.ts`) turns a post plus its `SocialPost` / `BlogVideo` / `BlogVideoShare` rows into `Placement[]` with states. A second pure module (`placement-actions.ts`) turns a placement part plus the viewer's role into a list of menu actions. The tracker loader attaches placements to each row; the UI only renders them and calls existing server actions. The one new write is Mark as posted for manual channels.

**Tech Stack:** Next.js 16 server actions, Prisma 7 (one additive migration), React 19 client components, shadcn `Popover` / `Dialog`, lucide icons, Jest (node env, pure-function tests; no component tests in this repo).

**Spec:** `docs/superpowers/specs/2026-11-04-content-placements-design.md`

## Global Constraints

- Shared prod/dev DB: the migration is additive only, written with the Write tool (never PowerShell `Set-Content`, BOM breaks it). Folder `prisma/migrations/20261104000000_social_marked_posted/`.
- Clients never see `FAILED`, `REJECTED`, `MANUAL`, `NOT_MADE`, error text, or reviewer notes. Enforced server-side (client placements built on the server), not only in the UI.
- Every write goes through an existing server action, except Mark as posted / Mark as not posted (team only, `rejectIfClient`-equivalent via `requireAdminOrManager`, which allows MEMBER).
- Mark as posted accepts `https://` URLs only.
- Colors use theme Tailwind tokens: amber (needs approval), sky (going out), emerald (live), rose (failed / rejected), muted outline (manual / not made). Each state also has a badge glyph (`!`, dot, `✓`, `✕`, `+`). Verify in light and dark.
- Copy rules: sentence case, no em/en dashes, US spelling.
- "This month" = calendar month in `Asia/Manila`.
- Don't start the dev server; the user runs `npm run dev`. Check with `npx tsc --noEmit` and `npm run lint` mid-plan.
- Never commit unless the user asks. Commit steps below are for when execution is approved with commits.

## Review Focus

1. A post with no `SocialPost` rows, no video, and no WordPress configured: should render "Not live yet"/no icons, never crash or show an empty slot.
2. A post `PUBLISHED`/`PARTIAL` whose GBP row is still `PENDING` (WordPress live, GBP not chosen yet): GBP must be `NEEDS_APPROVAL` for the team, hidden for the client, and not counted. An unshared team draft (`PENDING_APPROVAL`) shows the client no icons at all.
3. Client view of a post whose Instagram Reel `FAILED`: client sees Instagram as going out with no error; the count excludes it.
4. Mark as not posted on a row that MagnetOS actually posted through the API (no `markedPostedById`): must be refused.
5. Old links `/projects/<id>?tab=blog` from notifications already sent: must open the Content tab.

---

### Task 1: Placements core

**Files:**
- Create: `src/lib/blog/placements.ts`
- Test: `src/lib/blog/__tests__/placements.test.ts`

**Interfaces:**
- Produces:
  ```ts
  export type PlacementState = "NEEDS_APPROVAL" | "GOING_OUT" | "LIVE" | "FAILED" | "REJECTED" | "MANUAL" | "NOT_MADE";
  export type Destination = "WEBSITE" | "GOOGLE" | "YOUTUBE" | "FACEBOOK" | "INSTAGRAM" | "LINKEDIN" | "X" | "PINTEREST";
  export type PartRef =
    | { type: "wordpress" }
    | { type: "social"; channel: SocialChannel }
    | { type: "youtube" }
    | { type: "reel"; channel: "FACEBOOK" | "INSTAGRAM" }
    | { type: "video" }; // NOT_MADE only
  export type PlacementPart = {
    kind: "page" | "post" | "reel" | "short" | "video";
    ref: PartRef;
    state: PlacementState;
    url: string | null;
    error: string | null;
    liveAt: Date | null;
    marked: boolean; // manual row marked posted by a person
  };
  export type Placement = { destination: Destination; state: PlacementState; parts: PlacementPart[] };
  export type PlacementInput = {
    status: BlogPostStatus;
    wpPostId: number | null;
    wpUrl: string | null;
    publishedAt: Date | null;
    error: string | null;
    wordpressConfigured: boolean;
    socialPosts: { channel: SocialChannel; status: SocialPostStatus; url: string | null; error: string | null; publishedAt: Date | null; markedPostedById: string | null }[];
    video: null | {
      status: string; // RENDERING | READY | FAILED
      youtubeStatus: string | null; youtubeUrl: string | null; youtubeError: string | null; youtubeUploadedAt: Date | null;
      shares: { channel: string; status: string; url: string | null; error: string | null; sharedAt: Date | null }[];
    };
    connections: { youtube: boolean; facebook: boolean; instagram: boolean };
  };
  export function buildPlacements(p: PlacementInput): Placement[];
  export function worstState(states: PlacementState[]): PlacementState;
  export type ClientPlacement = { destination: Destination; state: "NEEDS_APPROVAL" | "GOING_OUT" | "LIVE"; parts: { kind: PlacementPart["kind"]; state: ClientPlacement["state"]; url: string | null; liveAt: Date | null }[] };
  export function clientPlacements(placements: Placement[], ctx: { inClientReview: boolean }): ClientPlacement[];
  export function countLive(placementsPerPost: ClientPlacement[][], now: Date): { thisMonth: number; thisMonthPosts: number; allTime: number };
  ```

State rules (the spec's table, made exact):
- **Rejected post** (`status === "REJECTED"`): every non-live part is `REJECTED`.
- **Website** (present when `wordpressConfigured || wpUrl`): `wpUrl` → `LIVE` (`liveAt = publishedAt`); else `status === "PUBLISHING"` → `GOING_OUT`; else `status === "FAILED" && !wpPostId` → `FAILED` (error = post `error`); else `status === "APPROVED"` → `GOING_OUT`; else `NEEDS_APPROVAL`.
- **Social row** (skip `SKIPPED`): `PUBLISHED` → `LIVE`; `FAILED` → `FAILED`; `MANUAL` → `MANUAL`; `PENDING` → `GOING_OUT` if post `PUBLISHING` or `APPROVED`, else `NEEDS_APPROVAL`. Destination: GBP→GOOGLE, others same name. `marked = !!markedPostedById`.
- **YouTube** (present when `video?.status === "READY"` and (`connections.youtube` or `youtubeStatus`)): `UPLOADED` → `LIVE`; `UPLOADING` → `GOING_OUT`; `FAILED` → `FAILED`; else `NEEDS_APPROVAL`.
- **Reel** per channel (present when video `READY` and (connected for that channel or a share row exists)): `SHARED` → `LIVE`; `SHARING`/`PROCESSING` → `GOING_OUT`; `FAILED` → `FAILED`; none → `NEEDS_APPROVAL`.
- **Not made**: no video (or video `FAILED`) and `!wpPostId` and status not `REJECTED` → one `VIDEO`-ref part under destination `YOUTUBE`, state `NOT_MADE`. Live posts get nothing.
- Facebook post + Facebook Reel share one `FACEBOOK` placement (same for Instagram); placement state = `worstState(parts)`.
- `worstState` order: FAILED > REJECTED > NEEDS_APPROVAL > GOING_OUT > MANUAL > NOT_MADE > LIVE.
- Output order: WEBSITE, GOOGLE, YOUTUBE, FACEBOOK, INSTAGRAM, LINKEDIN, X, PINTEREST.
- `clientPlacements(placements, { inClientReview })`: drop parts in `MANUAL` / `NOT_MADE` / `REJECTED`; map `FAILED` → `GOING_OUT`; `NEEDS_APPROVAL` stays only when `inClientReview` (the post is `CLIENT_REVIEW`), otherwise the part is dropped (a team draft or a channel the team hasn't chosen isn't the client's business); strip error; drop placements left with no parts; state = worst of remaining (NEEDS_APPROVAL > GOING_OUT > LIVE). Signature: `clientPlacements(placements: Placement[], ctx: { inClientReview: boolean }): ClientPlacement[]`.
- `countLive`: `allTime` = live parts; `thisMonth` = live parts whose `liveAt` is in the same `Asia/Manila` calendar month as `now`; `thisMonthPosts` = posts with ≥ 1 such part.

- [ ] **Step 1: Write the failing tests** in `placements.test.ts`:
  - `"draft post: website and GBP need approval"` — status `PENDING_APPROVAL`, WP configured, GBP `PENDING` → `[WEBSITE NEEDS_APPROVAL, GOOGLE NEEDS_APPROVAL]`.
  - `"live website, GBP not chosen yet needs approval"` — `PARTIAL`, `wpUrl` set, GBP `PENDING` → WEBSITE `LIVE`, GOOGLE `NEEDS_APPROVAL` (Review Focus 2).
  - `"approved post goes out"` — `APPROVED`, GBP `PENDING` → both `GOING_OUT`.
  - `"skipped rows hidden, no wordpress means no website icon"` — WP not configured, GBP `SKIPPED` → `[]` plus NOT_MADE video (Review Focus 1: assert no throw and only the NOT_MADE placement).
  - `"facebook post and reel merge into one icon with the worst state"` — FB social `PUBLISHED`, FB share `FAILED` → one FACEBOOK placement, 2 parts, state `FAILED`.
  - `"reel ready but not shared needs approval only when connected"` — video READY, `connections.facebook=false`, no share → no FACEBOOK; with `true` → `NEEDS_APPROVAL`.
  - `"youtube states"` — `UPLOADED`/`UPLOADING`/`FAILED`/null → LIVE/GOING_OUT/FAILED/NEEDS_APPROVAL.
  - `"rejected post marks every part rejected"`.
  - `"wordpress failure is failed with the post error"`.
  - `"manual channel is manual, marked manual is live and marked"`.
  - `"live post with no video gets no not-made part"`.
  - `"order is website, google, youtube, facebook, instagram, manual"`.
  - `"client: failed becomes going out without error, manual and not-made hidden"` (Review Focus 3).
  - `"client: needs-approval parts only in client review"` — `PENDING_APPROVAL` draft → `[]`; same draft with `inClientReview: true` → NEEDS_APPROVAL parts; live post with GBP pending → GBP hidden (Review Focus 2).
  - `"countLive uses the Manila calendar month"` — part live `2026-10-31T17:00:00Z` (Nov 1, 01:00 PHT) counts in November with `now = 2026-11-04`; one live `2026-10-31T15:00:00Z` (Oct 31 PHT) doesn't.

- [ ] **Step 2: Run** `npx jest src/lib/blog/__tests__/placements.test.ts`. Expected: FAIL, cannot find module `../placements`.

- [ ] **Step 3: Implement `src/lib/blog/placements.ts`** with the signatures and rules above. Month check: `new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Manila", year: "numeric", month: "2-digit" }).format(d)` compared as strings.

- [ ] **Step 4: Run** the same command. Expected: PASS (all tests).

- [ ] **Step 5: Commit** `git add src/lib/blog/placements.ts src/lib/blog/__tests__/placements.test.ts` → `feat(blog): derive post placements and their states`.

---

### Task 2: Menu actions per placement

**Files:**
- Create: `src/lib/blog/placement-actions.ts` (client-safe: no prisma / server imports)
- Test: `src/lib/blog/__tests__/placement-actions.test.ts`

**Interfaces:**
- Consumes: `PlacementPart`, `ClientPlacement` from Task 1.
- Produces:
  ```ts
  export type PlacementAction =
    | "review" | "edit_text" | "approve_post" | "reject"
    | "watch_video" | "share_video" | "open_video_editor" | "make_video" | "copy_youtube_description"
    | "view_progress" | "open_live" | "copy_link" | "edit_on_wordpress"
    | "see_why" | "retry" | "edit_and_retry" | "see_reason"
    | "copy_text" | "mark_posted" | "mark_not_posted";
  export type PanelFocus = "blog" | "social" | "video";
  export function teamActions(part: PlacementPart, ctx: { hasVideoProject: boolean; canEditOnWordPress: boolean }): PlacementAction[];
  export function clientActions(part: ClientPlacement["parts"][number], ctx: { inClientReview: boolean }): ("review" | "approve" | "request_changes" | "open_live")[];
  export function panelFocusFor(ref: PartRef): PanelFocus; // wordpress→blog, social→social, youtube/reel/video→video
  export const ACTION_LABEL: Record<PlacementAction, string>;
  ```

Action table (from the spec):

| Part state / ref | Team actions, in order |
|---|---|
| NEEDS_APPROVAL, wordpress or social | review, edit_text, approve_post, reject |
| NEEDS_APPROVAL, youtube / reel | watch_video, share_video, open_video_editor (if hasVideoProject) |
| GOING_OUT | view_progress |
| LIVE, wordpress | open_live, copy_link, edit_on_wordpress (if canEditOnWordPress) |
| LIVE, social (not marked) | open_live, copy_link |
| LIVE, social marked | open_live, copy_link, mark_not_posted |
| LIVE, youtube | open_live, copy_link, open_video_editor (if hasVideoProject), copy_youtube_description |
| LIVE, reel | open_live, copy_link, open_video_editor (if hasVideoProject) |
| FAILED | see_why, retry, edit_and_retry (edit_and_retry only for wordpress/social) |
| REJECTED | see_reason |
| MANUAL | copy_text, mark_posted |
| NOT_MADE | make_video, open_video_editor (if hasVideoProject) |

`open_live` / `copy_link` only when `url` is set. Client: `LIVE` with url → `["open_live"]`; `NEEDS_APPROVAL` and `inClientReview` → `["review", "approve", "request_changes"]`; else `[]`.

Ruling recorded in spec terms: "Restore to draft" is omitted (no restore action exists today); "Reject" and "Edit text" open the panel (reject needs a note, edit needs the editor).

- [ ] **Step 1: Write failing tests**: one `test.each` row per table line above, plus `"no url means no open or copy"`, `"client sees approve only in client review"`, `"client live without url gets nothing"`, `"panel focus by ref"`.
- [ ] **Step 2: Run** `npx jest src/lib/blog/__tests__/placement-actions.test.ts`. Expected: FAIL, module not found.
- [ ] **Step 3: Implement** `placement-actions.ts` per the table. Labels: "Review", "Edit text", "Approve and post", "Reject", "Watch video", "Share" (YouTube part: "Upload to YouTube"; reel: "Share as Reel", done in UI via ref), "Open in video editor", "Make Q&A video", "Copy YouTube description", "View progress", "Open live post", "Copy link", "Edit on WordPress", "See why", "Retry", "Edit text and retry", "See reason", "Copy text", "Mark as posted", "Mark as not posted".
- [ ] **Step 4: Run** same. Expected: PASS.
- [ ] **Step 5: Commit** → `feat(blog): placement menu actions per state`.

---

### Task 3: Mark as posted (schema + action)

**Files:**
- Modify: `prisma/schema.prisma` (model `SocialPost`)
- Create: `prisma/migrations/20261104000000_social_marked_posted/migration.sql`
- Create: `src/lib/blog/mark-posted.ts`
- Modify: `src/actions/blog.ts` (append two actions)
- Test: `src/lib/blog/__tests__/mark-posted.test.ts`

**Interfaces:**
- Produces:
  ```ts
  // schema: SocialPost.markedPostedById String?, SocialPost.markedPostedAt DateTime?
  export async function markSocialPosted(socialPostId: string, url: string, userId: string): Promise<{ ok: true } | { ok: false; error: string }>;
  export async function unmarkSocialPosted(socialPostId: string): Promise<{ ok: true } | { ok: false; error: string }>;
  // src/actions/blog.ts
  export async function markSocialPostedAction(blogPostId: string, channel: SocialChannel, url: string): Promise<ActionResult>;
  export async function unmarkSocialPostedAction(blogPostId: string, channel: SocialChannel): Promise<ActionResult>;
  ```

Migration SQL:
```sql
ALTER TABLE "SocialPost" ADD COLUMN "markedPostedById" TEXT;
ALTER TABLE "SocialPost" ADD COLUMN "markedPostedAt" TIMESTAMP(3);
```

Rules: `markSocialPosted` only when the row's status is `MANUAL` (atomic `updateMany where { id, status: "MANUAL" }`, count 1 else "This channel isn't waiting to be posted by hand"); URL must parse and start with `https://` ("Paste the https link to the post"); sets `status PUBLISHED, url, publishedAt now, markedPostedById, markedPostedAt now`. `unmarkSocialPosted` only when `status PUBLISHED AND markedPostedById not null` (atomic `updateMany`), back to `MANUAL`, clearing `url, publishedAt, markedPostedById, markedPostedAt`; otherwise "Only links added by hand can be removed" (Review Focus 4). Actions: `requireAdminOrManager()`, find the row by `blogPostId_channel` unique, call the lib, `revalidatePath("/tools/content")`.

- [ ] **Step 1: Write failing tests** (mock `@/lib/prisma`): `"marks a manual row posted"`, `"refuses http and junk urls"`, `"refuses a row that isn't manual"`, `"unmark restores manual"`, `"unmark refuses an API-posted row"`.
- [ ] **Step 2: Run** `npx jest src/lib/blog/__tests__/mark-posted.test.ts`. Expected: FAIL, module not found.
- [ ] **Step 3: Add the two schema fields**, write the migration file with the Write tool, run `npx prisma generate`. Implement `mark-posted.ts` and the two actions.
- [ ] **Step 4: Run** the test file, then `npx tsc --noEmit`. Expected: PASS; no type errors.
- [ ] **Step 5: Commit** schema, migration, lib, action, test → `feat(blog): mark manual social posts as posted`. (Migration is applied at deploy with `npx prisma migrate deploy`; ask before applying to the shared DB.)

---

### Task 4: Tracker data carries placements and counts

**Files:**
- Modify: `src/lib/blog/tracker.ts` (types + `buildTrackerRows` + `clientTrackerRows`)
- Modify: `src/actions/blog-tracker.ts` (`loadTrackerRows`, `getBlogTracker`, `getProjectBlog`, `ProjectBlogData`)
- Create: `src/lib/blog/needs-you.ts`
- Test: `src/lib/blog/__tests__/tracker.test.ts` (extend), `src/lib/blog/__tests__/needs-you.test.ts`

**Interfaces:**
- Consumes: `buildPlacements`, `clientPlacements`, `countLive`, `PlacementInput`, `Placement`, `ClientPlacement` (Task 1).
- Produces:
  ```ts
  // tracker.ts
  TrackerPost += { placementInput?: PlacementInput };
  TrackerRow += { placements: Placement[]; postStatus: BlogPostStatus | null; wpEditUrl: string | null; videoProjectId: string | null; manualTexts: Partial<Record<SocialChannel, string>> };
  ClientTrackerRow += { placements: ClientPlacement[]; blogPostId: string | null; inClientReview: boolean; kind: "AUTHORITY" | "LOCAL"; localArea: string | null };
  // needs-you.ts
  export type NeedsYouKey = "DRAFTS" | "KEYWORDS" | "CHANGES" | "CLIENT_APPROVED" | "VIDEOS" | "FAILED";
  export function needsYouKeys(row: TrackerRow): NeedsYouKey[]; // KEYWORDS never comes from a row
  export function needsYouCounts(rows: TrackerRow[], pendingKeywordLists: number): Record<NeedsYouKey, number>;
  // blog-tracker.ts
  export type TrackerData = { rows: TrackerRow[]; needsYou: Record<NeedsYouKey, number> };
  export async function getBlogTracker(clientAccountId?: string): Promise<TrackerData>; // was TrackerRow[]
  ProjectBlogData client branch += { counts: { thisMonth: number; thisMonthPosts: number; allTime: number } };
  ProjectBlogData team branch += { needsYou: Record<NeedsYouKey, number> };
  ```

Rules:
- `needsYouKeys`: `postStatus === "PENDING_APPROVAL"` → DRAFTS; `CHANGES_REQUESTED` → CHANGES; `APPROVED` → CLIENT_APPROVED; any part with ref `youtube`/`reel` in `NEEDS_APPROVAL` → VIDEOS; any part `FAILED` → FAILED.
- Loader selects per post: `wpPostId, error, socialPosts { channel, status, url, error, publishedAt, markedPostedById, text }, video { status, youtubeStatus, youtubeUrl, youtubeError, youtubeUploadedAt, shares { channel, status, url, error, sharedAt } }, videoProject { id }`. Per client (one batched `findMany` each over the clients in the result): `blogAutomationConfig { wpSiteUrl, wpUsername, wpAppPasswordEnc }` → `wordpressConfigured` via `getBlogWpCreds`; `youtubeConnection { lastError }` → `youtube = !!row && !row.lastError && isYoutubeUploadConfigured()` (use whatever "configured" helper `src/lib/youtube/oauth.ts` exports; if none, just the row check); `metaConnection { pageId, pageTokenEnc, igUserId, lastError }` → same test as `usableMetaConnection` (`isMetaConfigured() && pageId && pageTokenEnc && !lastError`), instagram also needs `igUserId`.
- `wpEditUrl` = `${wpSiteUrl without trailing slash}/wp-admin/post.php?post=${wpPostId}&action=edit` when both are set.
- `manualTexts` = text of `MANUAL` rows (for Copy text).
- Topic rows without a post: `placements: []`.
- `clientTrackerRows` fills `placements` via `clientPlacements(row.placements, { inClientReview })`, `inClientReview = postStatus === "CLIENT_REVIEW"`, plus `blogPostId`, `kind`, `localArea`. Its existing `liveUrl` stays.
- Client counts come from `countLive(clientRows.map(r => r.placements), new Date())`.
- Team `needsYou` uses `prisma.blogKeywordResearch.count({ where: { status: "PENDING_APPROVAL", clientAccountId? } })`.

- [ ] **Step 1: Write failing tests**: in `tracker.test.ts` — `"row carries placements from placementInput"`, `"topic without a post has no placements"`, `"client row hides failed placements"`; in `needs-you.test.ts` — one test per key and `"counts add pending keyword lists"`.
- [ ] **Step 2: Run** `npx jest src/lib/blog/__tests__/tracker.test.ts src/lib/blog/__tests__/needs-you.test.ts`. Expected: FAIL (missing fields / module).
- [ ] **Step 3: Implement** the type changes, `needs-you.ts`, and the loader changes. Update both callers of `getBlogTracker` (`TrackerView.tsx`, `src/app/(dashboard)/tools/content/page.tsx` or wherever `initialRows` is loaded) to the new `{ rows, needsYou }` shape.
- [ ] **Step 4: Run** the two test files, the full blog suite `npx jest src/lib/blog src/actions`, then `npx tsc --noEmit`. Expected: all PASS except the known unrelated failure in `src/app/api/video/runs/__tests__/routes.test.ts` (fails on the base branch too); no type errors.
- [ ] **Step 5: Commit** → `feat(blog): tracker rows carry placements and needs-you counts`.

---

### Task 5: Rename the project tab to Content

**Files:**
- Modify: `src/components/project/project-page-tabs.tsx`
- Modify: `src/lib/blog/notify.ts:6`, `src/lib/blog/research/approve.ts:50`
- Create: `src/lib/project-tabs.ts`
- Test: `src/lib/__tests__/project-tabs.test.ts`

**Interfaces:**
- Produces: `export function resolveTabParam<T extends string>(raw: string | null, valid: readonly T[], fallback: T): T` — maps `"blog"` → `"content"` before validating.

- [ ] **Step 1: Write failing tests**: `"blog maps to content"` (Review Focus 5), `"unknown tab falls back"`, `"valid tab passes"`.
- [ ] **Step 2: Run** `npx jest src/lib/__tests__/project-tabs.test.ts`. Expected: FAIL, module not found.
- [ ] **Step 3: Implement** `resolveTabParam`; in `project-page-tabs.tsx` change the `Tab` union member `"blog"` → `"content"`, the `validTabs` entry, the tab item to `{ id: "content", label: "Content", Icon: Newspaper }`, the render check `tab === "content"`, and use `resolveTabParam` in both the initial state and the `useEffect`. Change both link builders to `?tab=content`. Update the `ProjectBlogTab` doc comment and the `blogEnabled` prop comment to say "Content".
- [ ] **Step 4: Run** the test, then `npx tsc --noEmit`. Expected: PASS; no type errors. `rg "tab=blog" src` returns nothing.
- [ ] **Step 5: Commit** → `refine(project): rename Blog tab to Content`.

---

### Task 6: Placement icons and team menu in the Tracker

**Files:**
- Create: `src/components/tools/content/PlacementIcons.tsx` (team + client variants)
- Create: `src/components/tools/content/MarkPostedDialog.tsx`
- Modify: `src/components/tools/content/TrackerTable.tsx` (column + CSV)
- Modify: `src/components/tools/content/BlogPostPanel.tsx` (new `focus?: PanelFocus` prop)
- Modify: `src/components/tools/content/TrackerView.tsx`, `src/components/project/project-blog/ProjectBlogTab.tsx` (pass handlers)

**Interfaces:**
- Consumes: `Placement`, `PlacementPart` (Task 1); `teamActions`, `panelFocusFor`, `ACTION_LABEL`, `PanelFocus` (Task 2); `markSocialPostedAction`, `unmarkSocialPostedAction` (Task 3); `TrackerRow` new fields (Task 4); existing `publishBlogPostTo(id, { wordpress, channels })`, `uploadPostToYoutube(postId)`, `sharePostReel(postId, channel)`, `makePostQaVideo(postId)`.
- Produces:
  ```tsx
  export function PlacementIcons(props: { row: TrackerRow; onOpen: (blogPostId: string, focus: PanelFocus) => void; onChanged: () => void }): JSX.Element;
  export function ClientPlacementIcons(props: { placements: ClientPlacement[]; inClientReview: boolean; onReview: () => void; onApprove: () => void; onRequestChanges: () => void }): JSX.Element;
  // TrackerTable: onOpen becomes (blogPostId: string, focus?: PanelFocus) => void; new prop onChanged?: () => void
  // BlogPostPanel: focus?: PanelFocus — "social" sets the Social tab; "video" stays on the Blog tab and scrolls the video card (id="blog-video-card") into view
  ```

Rendering:
- Icon per placement: 28px round button, lucide icons (`Globe` website, `MapPin` Google, `Youtube`, `Facebook`, `Instagram`, `Linkedin`, `Twitter` for X, `Pin` for Pinterest), tone by state (TONE.AMBER / SKY / EMERALD / ROSE; MANUAL and NOT_MADE = dashed `border-border` muted). Badge glyph bottom-right per Global Constraints. A "2" chip when the placement has 2 parts. `aria-label` "Facebook: live" etc.; `title` the same.
- Click → shadcn `Popover`; one section per part (heading "Post" / "Reel" / "Short" only when 2 parts), error text inline in rose for FAILED parts (`see_why` shows it), then buttons from `teamActions`.
- Handlers: `review`/`edit_text`/`reject`/`edit_and_retry`/`view_progress`/`watch_video`/`see_reason`/`copy_youtube_description` → `onOpen(blogPostId, panelFocusFor(ref))`; `approve_post`/`retry` → `publishBlogPostTo` with only that target (`{ wordpress: true, channels: [] }` or `{ wordpress: false, channels: [channel] }`), YouTube → `uploadPostToYoutube`, reel → `sharePostReel`; `share_video` → same as retry for that ref; `open_live` → `window.open(url, "_blank", "noopener")`; `copy_link` / `copy_text` → clipboard + toast "Copied"; `edit_on_wordpress` → open `row.wpEditUrl`; `open_video_editor` → `/tools/video/${row.videoProjectId}`; `make_video` → `makePostQaVideo` then navigate to the returned project; `mark_posted` → `MarkPostedDialog`; `mark_not_posted` → action. Toast the result (`ok` / `error`) and call `onChanged()`. Clicks `stopPropagation` so the row doesn't open.
- `MarkPostedDialog`: one URL input (placeholder `https://www.linkedin.com/posts/...`), inline error from the action, buttons Cancel / Mark as posted.
- TrackerTable: header "Placements" replaces "Live URL"; cell renders `PlacementIcons` (or `—` when none). CSV keeps "Live URL" and adds columns "Google", "YouTube", "Facebook post", "Facebook Reel", "Instagram post", "Instagram Reel", "LinkedIn", "X", "Pinterest" with the part's url when LIVE, else blank.

- [ ] **Step 1: Implement** the components and wiring above (no component test harness in this repo; the logic they use is covered by Tasks 1–4).
- [ ] **Step 2: Run** `npx tsc --noEmit` and `npm run lint`. Expected: no errors in touched files.
- [ ] **Step 3: Ask the user to run `npm run dev`**, then verify in the browser pane, light and dark: Tools → Content → Tracker shows icons with correct colors on a draft, a live post and a post with a failed channel; the menu shows the table's actions; Copy link toasts; Approve and post on one icon posts only that target; Mark as posted on a manual channel turns it green. Screenshot both themes.
- [ ] **Step 4: Commit** → `feat(blog): placement icons and actions in the tracker`.

---

### Task 7: "Needs you" strip

**Files:**
- Create: `src/components/tools/content/NeedsYouStrip.tsx`
- Modify: `TrackerView.tsx`, `ProjectBlogTab.tsx`

**Interfaces:**
- Consumes: `needsYouKeys`, `NeedsYouKey` (Task 4); `TrackerData` / `ProjectBlogData.needsYou`.
- Produces: `export function NeedsYouStrip(props: { counts: Record<NeedsYouKey, number>; active: NeedsYouKey | null; onSelect: (k: NeedsYouKey | null) => void }): JSX.Element`

Behavior: chips in order Drafts to approve · Keyword lists · Client asked for changes · Client approved · Videos to share · Failed, each "Label (N)", tones amber / primary / rose / emerald / sky / rose. Zero-count chips hidden; all zero → muted "All caught up". Clicking a chip sets the filter (`rows.filter(r => needsYouKeys(r).includes(k))`); clicking the active chip clears it. `KEYWORDS` doesn't filter rows: in `TrackerView` it switches to the Keywords tab (via the existing `ContentTabs` state if reachable; otherwise links to `/tools/content?tab=keywords`), and in `ProjectBlogTab` it scrolls to the Keyword research section (`id="keyword-research"`). Counts refresh with each refetch.

- [ ] **Step 1: Implement** the strip and wire it above the table in both places.
- [ ] **Step 2: Run** `npx tsc --noEmit` and `npm run lint`. Expected: clean.
- [ ] **Step 3: Verify in the browser** (light + dark): counts match the rows; each chip filters; "All caught up" shows when nothing waits; strip on the project Content tab is scoped to that client.
- [ ] **Step 4: Commit** → `feat(blog): needs-you strip over the tracker`.

---

### Task 8: Client Content tab

**Files:**
- Create: `src/components/project/project-blog/ClientPlacementsList.tsx`
- Modify: `src/components/project/project-blog/ClientBlogView.tsx`, `ProjectBlogTab.tsx`

**Interfaces:**
- Consumes: `ClientTrackerRow` (Task 4), `ProjectBlogData` client `counts`, `ClientPlacementIcons` (Task 6), `clientActions` (Task 2), existing `clientDecideBlogPost(projectId, postId, "APPROVE")`.
- Produces: `export function ClientPlacementsList(props: { projectId: string; rows: ClientTrackerRow[]; counts: {...}; onChanged: () => void }): JSX.Element`

Behavior:
- Two stat tiles at the top: "This month" = `{thisMonth}` with "places, {thisMonthPosts} posts", "All time" = `{allTime}`.
- When drafts or keyword lists wait: one line "1 post to review · 1 topic list to approve" with buttons that scroll to `#client-drafts` / `#client-keywords` (add those ids to the existing sections).
- List rows: date (`MMM d` of `publishedAt`, else "Planned"), title, Local chip, `ClientPlacementIcons`. Rows with no placements show "Not live yet". Mobile: icons wrap under the title below `sm`.
- Client menu: Review → scroll to that draft's card (`id={"draft-" + id}` on `DraftCard`); Approve → `clientDecideBlogPost(..., "APPROVE")` + toast + `onChanged`; Request changes → scroll to the draft card and focus its note box; Open live post → new tab.
- Replaces `<ClientTrackerTable rows={rows} />` and its section title becomes "Your content". Delete `ClientTrackerTable` if nothing else uses it.

- [ ] **Step 1: Implement** the above.
- [ ] **Step 2: Run** `npx tsc --noEmit` and `npm run lint`. Expected: clean.
- [ ] **Step 3: Verify in the browser as a CLIENT user** (light + dark, plus mobile width): tiles show live counts only; a failed channel shows as going out with no error; manual channels are hidden; Approve works from the icon menu; no team-only text appears.
- [ ] **Step 4: Commit** → `feat(blog): placements on the client Content tab`.

---

### Task 9: Docs

**Files:**
- Modify: `CLAUDE.md` (Blog & Social section: rename "project page → Blog tab" mentions to Content, add a "Placements" bullet: modules, states, menus, Needs-you strip, Mark as posted, migration name)
- Modify: `docs/superpowers/specs/2026-11-04-content-placements-design.md` (status → implemented)

- [ ] **Step 1: Edit** both files.
- [ ] **Step 2: Run** the full suite `npx jest` and `npx tsc --noEmit`. Expected: all pass except the known unrelated `src/app/api/video/runs/__tests__/routes.test.ts`.
- [ ] **Step 3: Commit** → `docs: content placements`.
