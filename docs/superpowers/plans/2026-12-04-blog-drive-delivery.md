# Blog delivery to the client's Drive folder Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Approved blog posts land in the client's Drive `Blogs/` folder as a Google Doc, a paste-ready HTML file and their images, as one more publish destination.

**Architecture:** A new `src/lib/blog/drive-delivery.ts` builds the per-post folder with the existing Drive helpers (`src/lib/blog/video/drive.ts`) and the existing exports (`src/lib/blog/export.ts`). `publishBlogTargets` (`src/lib/blog/publish.ts`) gains a `drive` target whose state feeds `rollupStatus`. Blog settings gets a switch; the post panel shows the Drive state, a link and Retry.

**Tech Stack:** Next.js 16, Prisma 7, googleapis Drive v3 (`drive.file`), `docx`, `sharp`, Jest.

**Spec:** `docs/superpowers/specs/2026-12-04-blog-drive-delivery-design.md`

## Global Constraints

- Run `npm`/`npx prisma`/`npm test` only while `.env` points at `platform_dev` with `OUTBOUND_MODE=off`. Write `migration.sql` with the Write tool; never connect to MagnetOS or magnet databases.
- Every Drive write goes through `assertOutboundAllowed("drive", parentId)` (already inside `uploadReplace` / `ensureFolder`); refused → the Drive destination is failed with the plain reason, nothing written.
- Files are owned via `getClientDrive` / the `DriveOwner` `{ clientAccountId }`; no new resolver. A BROKEN agency login fails, it does not drop to the grey account.
- Nothing client-visible (Doc, HTML, file names, file metadata) says "Magnet", "MagnetOS", "Reporting CEO" or "Agency SEO".
- Never make files public; never duplicate files on retry (same folder and file ids on re-delivery).
- UI: semantic tokens, light and dark, sentence case, no all-caps labels.
- Commits: lowercase prefixes, trailer `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`, specific files staged.

## Review Focus

1. Title edited after a first delivery: the same per-post folder is reused (stored id) and renamed, never a second folder. → Task 2 test.
2. A post with no photos or graphics (or only a video item): delivery still succeeds with an empty or absent `images/`, and the HTML/Doc have no broken image refs. → Task 2 test.
3. A title with characters Drive queries trip on (`'`, `\`, `/`) or over 100 characters: folder name is escaped/trimmed and delivery works. → Task 2 test.
4. The client has no platform Drive folder (or a hand-made one `drive.file` can't see): a plain, actionable error, not a stack trace. → Task 2 test.
5. WordPress fails but Drive is chosen: Drive still delivers (WordPress failure only blocks socials), and the post rolls up PARTIAL. → Task 3 test.

---

### Task 1: No house brand in Word exports

**Files:**
- Modify: `src/lib/blog/export.ts` (`ExportPost`, `postToDocx`)
- Modify: `src/app/api/blog/posts/[id]/download/route.ts`, `src/app/api/seo-fixes/[id]/download/route.ts` (pass the brand)
- Test: `src/lib/blog/__tests__/export.test.ts` (extend or create)

**Interfaces:**
- Produces: `ExportPost.authorName?: string | null`; `postToDocx(p: ExportPost, opts?: { images?: Map<number, Buffer>; featured?: Buffer | null }): Promise<Buffer>` — `creator` is `p.authorName ?? ""`; when `opts.images` has an entry for a `[media:N]` placeholder, that image is embedded inline (JPEG `ImageRun`, max 600px wide, aspect kept); `opts.featured` goes under the title. Without `opts`, output is as today minus the brand.

- [ ] **Step 1: Write failing tests**
  - `postToDocx` with no `authorName` → unzipped `docProps/core.xml` contains no "Magnet" and an empty `dc:creator`.
  - With `authorName: "Canary A Marketing"` → `dc:creator` is "Canary A Marketing".
  - With `opts.images = new Map([[1, jpegBuf]])` and html `<p>[media:1]</p>` → the docx contains `word/media/` with one image.
- [ ] **Step 2: Run them.** `npx jest src/lib/blog/__tests__/export.test.ts --forceExit --testPathIgnorePatterns=/node_modules/ --testPathIgnorePatterns=/[.]claude/` → FAIL.
- [ ] **Step 3: Implement.** Remove `houseBrandName` from `export.ts`. Both download routes pass the client's agency `brandName` as `authorName` (read from the post's client → agency; null when none).
- [ ] **Step 4: Run them.** → PASS. Also grep: `grep -n houseBrandName src/lib/blog/export.ts` → nothing.
- [ ] **Step 5: Commit.** `fix(blog): word exports carry the agency's name, never the house brand`

---

### Task 2: The Drive delivery

**Files:**
- Modify: `prisma/schema.prisma` (`BlogPost`, `BlogAutomationConfig`) + new migration `prisma/migrations/20261204120000_blog_drive_delivery/migration.sql`
- Modify: `src/lib/blog/video/drive.ts` (`uploadReplace` gains an optional convert target)
- Create: `src/lib/blog/drive-delivery.ts`
- Test: `src/lib/blog/__tests__/drive-delivery.test.ts`

**Interfaces:**
- Consumes: Task 1 `postToDocx(p, { images, featured })`; existing `clientDriveRoot(clientAccountId)`, `ensureFolder(parentId, name, owner)`, `uploadReplace(...)`, `downloadFile(fileId, owner)`, `postToHtmlDocument(p)`, `renderBlogHtml`, `parseMedia`.
- Produces:
  - Schema: `BlogPost.driveFolderId String?`, `driveDocId String?`, `driveDeliveredAt DateTime?`, `driveError String?`; `BlogAutomationConfig.deliverToDrive Boolean @default(false)`.
  - `uploadReplace(parentId, name, mimeType, buf, owner, opts?: { convertTo?: string })` — with `convertTo`, create sets `requestBody.mimeType = convertTo` (Drive import) and the returned url is `https://docs.google.com/document/d/<id>/edit` when `convertTo` is the Google Doc type.
  - `deliverPostToDrive(postId: string): Promise<{ ok: true; folderUrl: string } | { ok: false; error: string }>` — never throws; writes `driveFolderId`/`driveDocId`/`driveDeliveredAt` and clears `driveError` on success, sets `driveError` on failure.
  - `driveFolderName(title: string, when: Date): string` — `"<YYYY-MM> <title>"`, `/` and `\` replaced by `-`, trimmed to 100 characters.
  - `driveDeliveryOn(config: { deliverToDrive: boolean }, hasWordPress: boolean): boolean` — `!hasWordPress || config.deliverToDrive`.

Folder contents (per post, inside `<client root>/Blogs/`): `<driveFolderName>/` holding the Google Doc named `<post title>`, `<slug>.html` (from `postToHtmlDocument` with `[media:N]` replaced by `<img src="images/<file>" alt="…">`), and `images/` with `featured.jpg` and `image-<N>.jpg` (from Drive via `downloadFile`, through `sharp` `.rotate().resize(2048, 2048, inside).jpeg(85)`). Video items are left out of `images/`; the HTML keeps a plain link to the YouTube video. The Doc comes from uploading `postToDocx(..., { images, featured })` with `convertTo: "application/vnd.google-apps.document"`.

- [ ] **Step 1: Write failing tests** (mock `video/drive.ts`, `downloadFile`, prisma):
  - First delivery: `ensureFolder` called for `Blogs` then `"2026-12 Sulfur smell in well water"`; `uploadReplace` called for `sulfur-smell.html`, `images/featured.jpg`, `images/image-1.jpg`, and the Doc with `convertTo` the Google Doc type; post updated with folder id, doc id, `driveDeliveredAt`, `driveError: null`; result `{ ok: true, folderUrl: "https://drive.google.com/drive/folders/<id>" }`.
  - HTML file body contains `src="images/image-1.jpg"` and no `/api/blog/posts/` URL.
  - Re-delivery with a stored `driveFolderId` and a changed title: no new folder is created; the folder is renamed to the new `driveFolderName` (a `files.update` name change through a new `renameFolder(folderId, name, owner)` in `video/drive.ts`).
  - Same re-delivery with a stored `driveDocId`: the Doc is updated in place by id (content and new name), never created again; an `.html` file in the folder whose name no longer matches the slug is trashed, so the folder holds exactly one Doc and one `.html`.
  - No photos and only a video item: no `images/` uploads, delivery ok, HTML has no `<img`.
  - Title `O'Brien's \\ pipes / drains` + 120 chars → `driveFolderName` has no `/` or `\`, length ≤ 100.
  - `clientDriveRoot` null → `{ ok: false, error: "This client has no Drive folder yet. Create it on the client's page first." }` and `driveError` set to that.
  - `uploadReplace` throws `OutboundBlockedError` → `{ ok: false, error }` with the guard's message; nothing marked delivered.
  - `driveDeliveryOn({ deliverToDrive: false }, false) === true`; `(false, true) === false`; `(true, true) === true`.
- [ ] **Step 2: Run them.** → FAIL.
- [ ] **Step 3: Migration.** Edit the schema, then write `migration.sql` with the Write tool (four nullable columns on `BlogPost`, one boolean default false on `BlogAutomationConfig`). Apply with `npx prisma migrate dev` against `platform_dev` (shadow `platform_shadow`) and `npx prisma generate`.
- [ ] **Step 4: Implement** `drive-delivery.ts` and the `uploadReplace` / `renameFolder` changes. The `Blogs` folder is found or made with `ensureFolder(root, "Blogs", owner)`.
- [ ] **Step 5: Run the tests** plus `src/lib/blog/__tests__` → PASS; `npx tsc --noEmit` clean.
- [ ] **Step 6: Commit.** `feat(blog): deliver a post to the client's Drive folder`

---

### Task 3: Drive as a publish destination

**Files:**
- Modify: `src/lib/blog/publish.ts` (`PublishTargets`, `rollupStatus`, `publishBlogTargets`, `publishBlogPostEverywhere`)
- Modify: `src/actions/blog.ts` (`publishBlogPostTo` accepts `drive`; a `retryBlogDrive(id)` action)
- Test: `src/lib/blog/__tests__/publish.test.ts` (extend), `src/actions/__tests__/blog-drive.test.ts`

**Interfaces:**
- Consumes: Task 2 `deliverPostToDrive`, `driveDeliveryOn`.
- Produces:
  - `PublishTargets = { wordpress: boolean; channels: SocialChannel[]; drive?: boolean }`.
  - `rollupStatus(wp, social, drive: "delivered" | "failed" | "untried" = "untried")` — drive counts like WordPress (delivered = ok, failed = bad).
  - `retryBlogDrive(id: string): Promise<{ ok: true } | { ok: false; error: string }>` — same auth as `publishBlogPostTo`, feature-gated the same way.

- [ ] **Step 1: Write failing tests:**
  - `rollupStatus("untried", [], "delivered") === "PUBLISHED"`; `("published", [], "failed") === "PARTIAL"`; `("untried", [], "failed") === "FAILED"`.
  - `publishBlogTargets(id, { wordpress: false, channels: [], drive: true })` calls `deliverPostToDrive(id)` once and sets status PUBLISHED and `publishedAt`.
  - WordPress fails and `drive: true` → Drive still delivers, socials are skipped (existing rule), status PARTIAL.
  - Post already has `driveDeliveredAt` and `drive: true` on a retry of WordPress only → `deliverPostToDrive` not called again.
  - `publishBlogPostEverywhere` for a client with no WordPress login and `deliverToDrive: false` → drive target on; with WordPress and `deliverToDrive: false` → off; with `deliverToDrive: true` → on.
  - `retryBlogDrive` refuses a user without access (same refusal as `publishBlogPostTo`) and a client without `tool:content`; for a client of agency A it never touches agency B's posts (lookup by id, then client).
  - With `OUTBOUND_MODE=off`, a publish with `drive: true` ends with `driveError` set to the guard message and status FAILED, nothing written (real `assertOutboundAllowed`, mocked Drive client asserting no calls).
- [ ] **Step 2: Run them.** → FAIL.
- [ ] **Step 3: Implement.** Drive state is `"delivered"` when `driveDeliveredAt`, `"failed"` when `driveError`, else `"untried"`; Drive runs after WordPress and before socials and is not blocked by a WordPress failure. The publish health keys stay as they are.
- [ ] **Step 4: Run them** and `src/lib/blog/__tests__` → PASS.
- [ ] **Step 5: Commit.** `feat(blog): drive is a publish destination`

---

### Task 4: Settings switch, post panel and docs

**Files:**
- Modify: `src/components/automations/BlogSettingsSheet.tsx` (+ the action that saves blog settings)
- Modify: `src/components/tools/content/BlogPostPanel.tsx` (Drive row) and the publish dialog/targets it builds
- Modify: `.claude/rules/blog.md` (one paragraph: Drive destination), `.claude/rules/google-drive.md` (one line: `Blogs/<YYYY-MM> <title>/`)
- Test: `src/components/tools/content/__tests__/` (render test, `renderToStaticMarkup`)

**Interfaces:**
- Consumes: Task 2 schema fields, Task 3 `PublishTargets.drive`, `retryBlogDrive`.

Copy (exact):
- Settings switch label: "Also save each post to the client's Drive"; hint when the client has no WordPress login: "On automatically: this client has no WordPress site connected."
- Panel row: delivered → "Saved to Drive" with link text "Open folder" (`driveFolderId` → folder URL, new tab); failed → the `driveError` text and a "Retry" button calling `retryBlogDrive`; untried and on → "Not saved yet".

- [ ] **Step 1: Write failing render tests:** delivered post shows "Saved to Drive" and an `href` to `https://drive.google.com/drive/folders/<id>`; failed post shows the error and "Retry"; client with no WordPress shows the switch as on with the hint; no "Magnet"/"Reporting CEO" in the output.
- [ ] **Step 2: Run them.** → FAIL.
- [ ] **Step 3: Implement** the switch (saved on `BlogAutomationConfig.deliverToDrive`) and the panel row; the publish dialog includes Drive in its target list when `driveDeliveryOn` is true.
- [ ] **Step 4: Run them** → PASS. Browser check of Tools → Content post panel and Blog settings in light and dark on `localhost:3000`.
- [ ] **Step 5: Commit.** `feat(blog): drive delivery switch and status in the post panel`

---

## Finish

- [ ] `npx jest --forceExit --testPathIgnorePatterns=/node_modules/ --testPathIgnorePatterns=/[.]claude/`, `npx tsc --noEmit`, eslint on touched files: green (pre-existing lint errors excepted).
- [ ] Report to Jom with the panel screenshots. Don't push.
