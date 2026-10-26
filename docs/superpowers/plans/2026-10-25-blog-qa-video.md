# Blog post → Q&A video Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A team member clicks **Make Q&A video** on a blog post (not yet on WordPress); MagnetOS creates a video editor project from the post, shows its versions on the post, and **Use this version** makes a final the post's video (client Drive copy + embedded at publish).

**Architecture:** A link `VideoProject.blogPostId` ties an editor project to a post. A new `src/lib/blog/qa-video.ts` owns create / adopt; the editor's run + prompt learn to take the reference from the linked post instead of a URL. Adoption writes the existing `BlogVideo` row, so `publish.ts` embeds it unchanged.

**Tech Stack:** Next.js 16 server actions, Prisma 7 (shared DB, additive migration), Jest, googleapis Drive.

**Spec:** `docs/superpowers/specs/2026-10-25-blog-qa-video-design.md`

## Global Constraints

- Team only: every action `rejectIfClient()`; CLIENT never sees the card or the button.
- Never automatic: only the **Make Q&A video** click starts a project.
- Not for posts on WordPress: `BlogPost.wpPostId != null` → no Make button, no Use this version (both places).
- Preset is looked up by name `"Blog → Q&A short"`; missing → error `"The Blog → Q&A short preset is missing"`.
- One project per post (`blogPostId` unique); a second click opens the existing one.
- Migration additive only, written with the Write tool (no PowerShell, no BOM); strip the unrelated `SystemSettings.defaultSerpProvider` drift line.
- Video editor guards (switch, daily cap, public https app URL) apply unchanged.
- UI verified in light + dark. No em/en dashes in user copy.

## Review Focus

1. Double click on Make → must not create two projects (unique `blogPostId`, P2002 → return the existing id). Test in Task 3.
2. The post goes to WordPress while a FINAL render is running → adoption must be skipped, not attach a video to a live post. Test in Task 4.
3. Client with no Drive folder → adopt still fills `BlogVideo` (editor output file ids), no Drive copy, no error. Test in Task 4.
4. The FINAL run fails → the card shows the failure and **Use this version** works again (no stuck `pendingRunId`). Test in Task 4.
5. Older `BlogVideo` rows from client-video-pack (`template != "video-editor"`) still render and embed. Test in Task 5.

---

### Task 1: Schema

**Files:**
- Modify: `prisma/schema.prisma` (`VideoProject`, `BlogVideo`, `BlogPost`)
- Create: `prisma/migrations/20261025000000_blog_qa_video/migration.sql`

- [ ] **Step 1:** Add `VideoProject.blogPostId String? @unique` + `blogPost BlogPost? @relation(fields: [blogPostId], references: [id], onDelete: SetNull)`, back-relation `BlogPost.videoProject VideoProject?`; `BlogVideo.videoVersionId String?`, `BlogVideo.pendingRunId String?`.
- [ ] **Step 2:** `npx prisma migrate diff --from-config-datasource --to-schema prisma/schema.prisma --script -o <scratch>/m.sql`, copy only the 3 new columns + unique index + FK into the migration file via Write. Check `migrate status`, `migrate deploy`, `npx prisma generate`, `npx tsc --noEmit` clean.
- [ ] **Step 3:** Commit `feat(blog): link video editor projects to blog posts (schema)`.

### Task 2: Reference from the linked post

**Files:**
- Modify: `src/lib/video-editor/reference.ts`, `src/lib/video-editor/prompt.ts:80-90`, `src/lib/video-editor/run.ts:120-150`
- Test: `src/lib/video-editor/__tests__/reference.test.ts`, `__tests__/prompt.test.ts`

**Interfaces:**
- Produces: `readBlogPostReference(postId: string): Promise<ReferencePage | null>` (`via: "blog-post"`, `url: ""`, built with the existing `page()` helper from the post's `title` + `html`).
- `buildEditorPrompt` input gains `blogPostTitle: string | null`.

- [ ] **Step 1: Tests:**
  - `readBlogPostReference` returns `{ title: "Toilet keeps running", via: "blog-post" }` with the text containing the post's H2 text for a mocked post; returns `null` for an unknown id.
  - `buildEditorPrompt` with `referenceUrl: null`, `blogPostTitle: "Toilet keeps running"`, a `referencePage` → contains `"REFERENCE"` and `"- Blog post (not on WordPress yet): Toilet keeps running"` and the page text; with both null → no `"REFERENCE"`.
- [ ] **Step 2:** Run `npx jest src/lib/video-editor/__tests__/reference.test.ts src/lib/video-editor/__tests__/prompt.test.ts`, expect FAIL.
- [ ] **Step 3:** Implement. In `launchRun`: `project.blogPostId ? readBlogPostReference(project.blogPostId) : project.referenceUrl ? readReferencePage(...) : null`; keep the existing SYSTEM note when it can't be read.
- [ ] **Step 4:** Tests PASS; `npx tsc --noEmit`.
- [ ] **Step 5:** Commit `feat(video-editor): read the reference from a linked blog post`.

### Task 3: Create the project from a post

**Files:**
- Create: `src/lib/blog/qa-video.ts`
- Test: `src/lib/blog/__tests__/qa-video.test.ts`

**Interfaces:**
- Consumes: `submitTurn` (run.ts), `ensureOutputFolder` (video-editor sources), `clientDriveRoot` (`src/lib/blog/video/drive.ts`), `driveFileMeta` (used by versions.ts).
- Produces: `startPostQaVideo(postId: string, userId: string): Promise<{ ok: true; projectId: string } | { ok: false; error: string }>`; `QA_PRESET_NAME = "Blog → Q&A short"`; `postPhotoIds(post: { media: unknown; imageDriveFileId: string | null }): string[]` (Drive ids of `media` items with `kind: "photo"` + `imageDriveFileId`, deduped, graphics / video items skipped).

- [ ] **Step 1: Tests:**
  - post with `wpPostId` → `{ ok: false, error: "This post is on WordPress already. Use Tools → Video editor for live posts." }`.
  - existing project for the post → returns its id, `videoProject.create` not called.
  - `create` throws P2002 → returns the existing project's id.
  - preset missing → the preset error from Global Constraints.
  - happy path: `create` called with `blogPostId`, `presetId`, `clientAccountId`, `title` = post title sliced to 100, `referenceUrl: null`, settings from the preset (`aspectRatio`, `targetSeconds`, `captionStyle`, `music`), `sources.create` from `postPhotoIds` (meta looked up; ids not found skipped); `submitTurn` called with `"Make the Q&A short for this blog post."`.
  - `postPhotoIds` on a media list with photo, graphic and video items → photo ids + featured id only.
- [ ] **Step 2:** Run the test, expect FAIL.
- [ ] **Step 3:** Implement. No "pick a file or a client" check (spec: allowed with post text only). `clientDriveFolderId = await clientDriveRoot(post.clientAccountId)`.
- [ ] **Step 4:** PASS; tsc.
- [ ] **Step 5:** Commit `feat(blog): start a Q&A video project from a post`.

### Task 4: Use this version (adopt)

**Files:**
- Modify: `src/lib/blog/qa-video.ts`, `src/app/api/video/runs/[runId]/version/route.ts`
- Test: `src/lib/blog/__tests__/qa-video.test.ts`

**Interfaces:**
- Produces:
  - `useVersionForPost(versionId: string, userId: string): Promise<{ ok: true; rendering: boolean } | { ok: false; error: string }>`: version must be the project's latest and the project must have a `blogPostId` whose post has no `wpPostId`. FINAL → `adoptVersion` now (`rendering: false`). DRAFT → `startRun(projectId, "FINAL", userId)`, store the returned run id as `BlogVideo.pendingRunId` (upsert the row, see below), `rendering: true`. `startRun` returning null (blocked) → `{ ok: false, error }` with the editor's reason.
  - `adoptVersion(versionId: string): Promise<void>`: re-checks `wpPostId == null` (skip silently otherwise); copies MP4 + thumb to `editedVideosFolders(root)` with `uploadReplace` and `videoFileName(post.title, businessName, …)` when the client has a Drive root, else uses the version's own Drive ids; upserts `BlogVideo` `{ status: "READY", template: "video-editor", photoIds: [], title: post.title, caption: null, hashtags: null, driveFileId, driveUrl, thumbDriveFileId, videoVersionId, pendingRunId: null, wpMediaId: null, wpUrl: null, posterWpUrl: null, error: null, finishedAt: now }`.
  - `adoptIfPending(runId: string, versionId: string): Promise<void>`: when a `BlogVideo` has `pendingRunId === runId` → `adoptVersion(versionId)`.
- Route: after `registerVersion` ok, `await adoptIfPending(run.id, r.versionId).catch(log)` (never fails the agent's call).
- Pending-row upsert on DRAFT: `{ status: "RENDERING", template: "video-editor", photoIds: [], clientAccountId, pendingRunId }` but **keep** an existing READY video's file fields (the old video stays until the new one lands).

- [ ] **Step 1: Tests:**
  - not latest version → `{ ok: false, error: "Only the latest version can be used. Open the video editor to go back to an older one." }`.
  - post on WordPress → `{ ok: false, error: "This post is on WordPress already." }`.
  - FINAL version → `blogVideo.upsert` with the fields above and the wp fields null; no `startRun`.
  - DRAFT → `startRun(projectId, "FINAL", userId)` and `pendingRunId` saved; `rendering: true`.
  - `adoptVersion` when the post got a `wpPostId` meanwhile → no upsert. (Review Focus 2)
  - no client Drive root → no `uploadReplace`, `driveFileId` = version's `driveFileId`. (Review Focus 3)
  - `adoptIfPending` with a different run id → no-op.
- [ ] **Step 2:** FAIL. **Step 3:** implement. **Step 4:** PASS; tsc.
- [ ] **Step 5:** Commit `feat(blog): use a video editor version as the post's video`.

### Task 5: Actions + Video card + editor hooks

**Files:**
- Create: `src/actions/blog-qa-video.ts`, `src/components/tools/content/PostQaVideoCard.tsx`
- Modify: `src/components/tools/content/BlogPostPanel.tsx` (mount the new card instead of `BlogVideoCard`), `src/components/tools/content/BlogVideoCard.tsx` (kept only as the read-only legacy view), `src/components/tools/video/VersionPanel.tsx`, the video editor projects list + `getVideoProject` / `listVideoProjects` (`src/actions/video-editor.ts`), tracker/results row in `src/components/tools/content/` (small video badge)
- Test: `src/actions/__tests__/blog-qa-video.test.ts`

**Interfaces:**
- `getPostQaVideo(postId): Promise<PostQaVideoView>` where `PostQaVideoView = { onWordPress: boolean; project: { id: string; status: string; activeRunId: string | null } | null; latest: { id: string; number: number; kind: "DRAFT" | "FINAL" } | null; postVideo: { status: string; template: string | null; driveUrl: string | null; versionNumber: number | null; pendingRunFailed: boolean; error: string | null } | null }`. `pendingRunFailed` = the `pendingRunId` run is FAILED (then the action clears `pendingRunId` and sets `status` back to READY if files exist, else deletes the row: Review Focus 4).
- `makePostQaVideo(postId) → startPostQaVideo`; `usePostVersion(versionId) → useVersionForPost`. All `rejectIfClient`.
- `getVideoProject` / `listVideoProjects` return `blogPost: { id, title, wpPostId } | null`.

- [ ] **Step 1: Tests:** CLIENT rejected on all three; `pendingRunFailed` clears `pendingRunId` and restores READY when the row has a `driveFileId`; a legacy row (`template: "story"`) is returned as `postVideo` unchanged. (Review Focus 5)
- [ ] **Step 2:** FAIL → implement actions → PASS.
- [ ] **Step 3: Card** (`PostQaVideoCard`): no project → **Make Q&A video** (hidden when `onWordPress`); project → progress via `useRunProgress` while a run is active, latest version player (`/api/video/versions/[id]/stream?f=video`), **Open in video editor** (`/tools/video/<projectId>`), **Use this version** on the latest (hidden when on WordPress); post video line: "Post video: v{n}, in the client's Drive" with link, or "Making the final…", or the failure. A legacy `postVideo` (template not `"video-editor"`) shows the old card's read-only summary above.
- [ ] **Step 4: Editor:** `VersionPanel` shows **Use for post** on the latest version when the project has a `blogPost` without `wpPostId`; project header + list row show a "Blog post" chip with the post title linking to Tools → Content with that post open.
- [ ] **Step 5:** `npx tsc --noEmit`, `npm run lint` (only pre-existing errors), all touched tests pass. Ask the user to check the card and editor in light + dark (they run `npm run dev`).
- [ ] **Step 6:** Commit `feat(blog): Q&A video card on the post, linked to the video editor`.

### Task 6: Docs

**Files:** `CLAUDE.md` (Blog & Social "Blog video" bullet + Video Editor section)

- [ ] **Step 1:** Replace the Blog video bullet's "how it's made" with the new flow (Make Q&A video → editor project linked by `blogPostId`, Use this version → `BlogVideo`, client-video-pack kept for older rows only, not for live posts). Add one line under Video Editor about blog-linked projects + `readBlogPostReference`.
- [ ] **Step 2:** Commit `docs: blog Q&A video`.
