# Blog Short → YouTube Upload Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The team connects each client's YouTube channel once, then uploads a blog post's adopted Q&A Short to that channel with one approved click.

**Architecture:** A per-client `YoutubeConnection` holds an encrypted refresh token obtained through a small OAuth flow (connect route → Google → callback route). An upload action claims the post's `BlogVideo` row atomically, builds the title + description with a pure helper, downloads the MP4 from Drive and sends it through YouTube's resumable upload, then stores the result on the row. The Video card and the Blog settings sheet get the UI.

**Tech Stack:** Next.js 16 server actions + route handlers, Prisma 7 (additive migration), Jest, YouTube Data API v3 over `fetch` (no googleapis YouTube client), existing Drive helper.

**Spec:** `docs/superpowers/specs/2026-10-30-blog-youtube-upload-design.md`

## Global Constraints

- Env: `GOOGLE_YOUTUBE_CLIENT_ID`, `GOOGLE_YOUTUBE_CLIENT_SECRET`. Redirect URI `${NEXT_PUBLIC_APP_URL}/api/integrations/youtube/oauth/callback`. Unset → Connect disabled with "YouTube isn't set up yet", nothing crashes.
- Scopes exactly: `https://www.googleapis.com/auth/youtube.upload https://www.googleapis.com/auth/youtube.readonly`; `access_type=offline`, `prompt=consent`, `include_granted_scopes=true`.
- Refresh token stored only encrypted (`encryptKey` / `decryptKey` from `src/lib/agents/security/crypto.ts`); never returned to the browser.
- Connect / Disconnect: ADMIN/MANAGER only (`requireSettingsAccess` semantics from `src/actions/blog.ts`). Upload: any team role (`requireAdminOrManager` from `@/lib/agents/auth`, same as `getBlogVideo`); CLIENT never.
- Never uploads automatically: no cron, no queue, no auto-retry.
- Upload metadata: `privacyStatus: "public"`, `selfDeclaredMadeForKids: false`, `embeddable: true`, `categoryId: "26"`, `defaultLanguage: "en"`.
- Title ≤ 100 chars including ` #Shorts`. Description ≤ 5,000 chars, no `<` or `>`, no em/en dashes. Hashtags capped at 5 incl. `#Shorts`.
- Friendly copy (exact):
  - quota: `YouTube's daily upload limit is used up. Try again tomorrow.`
  - forced private: `YouTube kept this private: the Google Cloud project needs YouTube's API audit.`
  - broken token: `Reconnect YouTube`
  - waiting for WordPress: `Publish the post first so the description can link to it.`
- Migrations: write `migration.sql` with the Write tool on a new file only (never PowerShell Set-Content: BOM breaks the shared DB). Do not run `migrate deploy`.
- Commits: lowercase prefixes, stage specific files, trailer `Co-Authored-By: Claude Opus 4.7 (1M context) <noreply@anthropic.com>`. Never push.
- UI verified in light + dark (user runs `npm run dev`; don't auto-start the preview).

## Review Focus

1. **Double click / two tabs** on Upload: the second call must be refused without a second YouTube upload (atomic `updateMany` claim). Test in Task 4.
2. **Row stuck `UPLOADING`** after a crash or timeout: after 30 min a new click must be allowed. Test in Task 4.
3. **Refresh token revoked** by the client (`invalid_grant`): upload fails with `Reconnect YouTube`, connection gets `lastError`, card shows Reconnect. Test in Task 4.
4. **Callback replay / forged state** (another client's id, expired, tampered): rejected, no connection written. Test in Task 2.
5. **Missing data in the description** (no phone, no GBP link, no WordPress, caption with `<`/dashes, very long caption): description still valid and within limits. Test in Task 1.

---

## File Structure

| File | Responsibility |
|---|---|
| `prisma/schema.prisma`, `prisma/migrations/20261030000000_blog_youtube_upload/migration.sql` | `YoutubeConnection` model + `BlogVideo.youtube*` fields |
| `src/lib/youtube/meta.ts` | pure title/description/hashtag builder |
| `src/lib/youtube/oauth.ts` | config check, signed state, auth URL, code exchange, cached access token, revoke |
| `src/lib/youtube/connection.ts` | read/save/delete a client's connection, channel lookup |
| `src/lib/youtube/upload.ts` | claim → meta → Drive download → resumable upload → store |
| `src/app/api/integrations/youtube/connect/route.ts`, `.../oauth/callback/route.ts` | OAuth redirect + callback |
| `src/actions/blog-youtube.ts` | `getYoutubeConnection`, `disconnectYoutube`, `getPostYoutube`, `uploadPostToYoutube` |
| `src/components/automations/YoutubeConnectRow.tsx` | Connect/Disconnect row in Blog settings |
| `src/components/tools/content/BlogYoutubeUpload.tsx` | upload states inside the Video card |

---

### Task 1: Schema + metadata builder

**Files:**
- Modify: `prisma/schema.prisma` (model `BlogVideo` ~L2662, model `ClientAccount` ~L167)
- Create: `prisma/migrations/20261030000000_blog_youtube_upload/migration.sql`
- Create: `src/lib/youtube/meta.ts`
- Test: `src/lib/youtube/__tests__/meta.test.ts`

**Interfaces:**
- Produces (Prisma): `model YoutubeConnection { id String @id @default(cuid()); clientAccountId String @unique (FK ClientAccount, onDelete Cascade); channelId String; channelTitle String; channelThumb String?; channelHandle String?; refreshTokenEnc String @db.Text; connectedById String?; connectedAt DateTime @default(now()); lastError String?; updatedAt DateTime @updatedAt }`, back-relation `ClientAccount.youtubeConnection YoutubeConnection?`.
- Produces (Prisma, `BlogVideo`): `youtubeStatus String?` (UPLOADING | UPLOADED | FAILED), `youtubeVideoId String?`, `youtubeUrl String?`, `youtubePrivacy String?`, `youtubeError String? @db.Text`, `youtubeClaimedAt DateTime?`, `youtubeUploadedAt DateTime?`, `youtubeUploadedById String?`.
- Produces: `buildYoutubeMeta(input: YoutubeMetaInput): { title: string; description: string; tags: string[] }` where
  `type YoutubeMetaInput = { title: string | null; postTitle: string; caption: string | null; metaDescription: string | null; businessName: string; phone: string | null; cityState: string | null; postUrl: string | null; mapsUri: string | null; hashtags: string[] }`.

- [ ] **Step 1: Write the failing tests** in `meta.test.ts`:
  - `uses the Short title and appends #Shorts`: `title: "Why does my drain smell?"` → `"Why does my drain smell? #Shorts"`.
  - `falls back to the post title`: `title: null` → starts with `postTitle`.
  - `trims a long title to 100 chars including #Shorts`: 150-char title → `length <= 100` and ends with ` #Shorts`, no cut mid-word (ends with a full word before ` #Shorts`).
  - `orders the description`: full input → index of caption < businessName < phone < `Read the full guide: https://x.com/p` < `Find us on Google: https://maps.google.com/?cid=1` < `#Shorts`.
  - `omits missing lines`: `phone: null, postUrl: null, mapsUri: null, cityState: null` → no `Read the full guide`, no `Find us on Google`, no `null`/`undefined` text.
  - `caption falls back to the meta description` when `caption: null`.
  - `strips angle brackets and dashes`: caption `"Fast <b>fix</b> — same day"` → description contains no `<`, `>`, `—`, `–`.
  - `caps hashtags at 5 and adds #Shorts once`: 8 hashtags incl. `#shorts` → exactly 5 `#` tokens in the hashtag line, `#Shorts` appears once (case-insensitive).
  - `normalizes hashtags`: `["drain cleaning", "#Tampa"]` → `#draincleaning #Tampa`.
  - `caps the description at 5000 chars`: 6,000-char caption → `description.length <= 5000` and still contains the NAP line and the hashtag line (caption is what gets trimmed).
  - `tags` = hashtags without `#`, deduped.

- [ ] **Step 2: Run** `npx jest src/lib/youtube/__tests__/meta.test.ts` → FAIL (module not found).

- [ ] **Step 3: Implement `buildYoutubeMeta`** in `src/lib/youtube/meta.ts`. Description blocks joined by blank lines: caption → NAP block (`businessName`, then `phone` and `cityState` on their own lines when present) → `Read the full guide: <postUrl>` → `Find us on Google: <mapsUri>` → hashtag line. Clean every text with `s.replace(/[<>]/g, "").replace(/\s*[–—]\s*/g, ", ")`. When over 5,000, shorten the caption (ellipsis `…`) first.

- [ ] **Step 4: Run** the test → PASS.

- [ ] **Step 5: Schema + migration.** Add the model and fields above. Write `migration.sql` with the Write tool: `CREATE TABLE "YoutubeConnection" (...)`, unique index on `clientAccountId`, FK `ON DELETE CASCADE`, and `ALTER TABLE "BlogVideo" ADD COLUMN ...` for the eight columns. Run `npx prisma validate` → "valid"; `npx prisma generate` → success. Do not apply.

- [ ] **Step 6: Commit**
```bash
git add prisma/schema.prisma prisma/migrations/20261030000000_blog_youtube_upload/migration.sql src/lib/youtube/meta.ts src/lib/youtube/__tests__/meta.test.ts
git commit -m "feat(youtube): connection model and short metadata builder"
```

---

### Task 2: OAuth + connect flow

**Files:**
- Create: `src/lib/youtube/oauth.ts`, `src/lib/youtube/connection.ts`
- Create: `src/app/api/integrations/youtube/connect/route.ts`, `src/app/api/integrations/youtube/oauth/callback/route.ts`
- Test: `src/lib/youtube/__tests__/oauth.test.ts`, `src/lib/youtube/__tests__/connection.test.ts`

**Interfaces:**
- Produces (`oauth.ts`):
  - `isYoutubeUploadConfigured(): boolean`
  - `class YoutubeAuthError extends Error { code: "NOT_CONFIGURED" | "INVALID_GRANT" | "FAILED" }`
  - `signState(p: { clientAccountId: string; userId: string }, now?: number): string` (base64url JSON `{c,u,n,exp}` + `.` + HMAC-SHA256 with `AUTH_SECRET`, exp = now + 10 min)
  - `verifyState(state: string, now?: number): { clientAccountId: string; userId: string } | null` (constant-time compare via `timingSafeEqual`)
  - `buildAuthUrl(state: string): string`
  - `exchangeCode(code: string): Promise<{ refreshToken: string; accessToken: string; expiresIn: number }>` (throws `FAILED` if Google returns no refresh_token)
  - `getAccessToken(connectionId: string, refreshTokenEnc: string): Promise<string>` (in-memory cache keyed by connection id, 5-min buffer like `src/lib/gbp/oauth.ts`; `invalid_grant` → `YoutubeAuthError("INVALID_GRANT")`)
  - `revokeToken(token: string): Promise<void>` (best effort, never throws)
- Produces (`connection.ts`):
  - `type YoutubeChannelInfo = { channelId: string; channelTitle: string; channelThumb: string | null; channelHandle: string | null }`
  - `fetchMyChannel(accessToken: string): Promise<YoutubeChannelInfo>` (`GET https://www.googleapis.com/youtube/v3/channels?part=snippet&mine=true`; no item → throws `"This Google account has no YouTube channel"`; `channelHandle` from `snippet.customUrl`)
  - `saveConnection(clientAccountId: string, userId: string, refreshToken: string, ch: YoutubeChannelInfo): Promise<void>` (upsert, clears `lastError`)
  - `getConnection(clientAccountId: string)` → Prisma row or null
  - `markConnectionBroken(id: string): Promise<void>` (sets `lastError = "Reconnect YouTube"`)
  - `deleteConnection(clientAccountId: string): Promise<void>` (revokes then deletes)
  - `channelMatchesSetting(ch: Pick<YoutubeChannelInfo, "channelId" | "channelHandle">, setting: string | null): boolean | null` (uses `parseChannelInput` from `src/lib/youtube/channel.ts`; `{id}` → id compare, `{handle}` → case-insensitive compare with `channelHandle` minus `@`; `{username}` or empty → `null` = unknown)

- [ ] **Step 1: Write failing tests** in `oauth.test.ts` (set `process.env.AUTH_SECRET`, client id/secret in `beforeEach`):
  - `round-trips a state`: `verifyState(signState({clientAccountId:"c1",userId:"u1"}, 1000), 2000)` → `{clientAccountId:"c1",userId:"u1"}`.
  - `rejects an expired state`: verify at `1000 + 10*60*1000 + 1` → `null`.
  - `rejects a tampered state`: flip the client id inside the payload part and keep the old signature → `null`; garbage string → `null`.
  - `builds the auth url`: contains `access_type=offline`, `prompt=consent`, both scopes, the redirect URI, the state.
  - `isYoutubeUploadConfigured` false when either env var is missing.
  - `getAccessToken caches until near expiry` (mock `fetch`: one token call for two gets).
  - `getAccessToken maps invalid_grant` (400 `{"error":"invalid_grant"}`) → rejects with `code: "INVALID_GRANT"`.
  - `exchangeCode throws when no refresh token comes back`.
- [ ] **Step 2: Write failing tests** in `connection.test.ts` (mock `@/lib/prisma`, `fetch`):
  - `fetchMyChannel` maps `id`, `snippet.title`, `snippet.thumbnails.default.url`, `snippet.customUrl`; empty `items` → throws `no YouTube channel`.
  - `saveConnection` upserts on `clientAccountId` with an encrypted token (assert stored value ≠ plaintext and `decryptKey(stored) === plaintext`) and `lastError: null`.
  - `channelMatchesSetting`: `UC123` vs `{channelId:"UC123"}` → true; `@acme` vs `channelHandle:"@Acme"` → true; `@other` → false; `null` → null.
- [ ] **Step 3: Run** both → FAIL.
- [ ] **Step 4: Implement** `oauth.ts` and `connection.ts` per the interfaces.
- [ ] **Step 5: Run** both → PASS.
- [ ] **Step 6: Routes.**
  - `connect/route.ts` `GET`: `auth()`; role must be ADMIN or MANAGER else 403; `clientAccountId` query required and must exist (404); not configured → redirect to `/tools/content?youtube=error&message=YouTube%20isn%27t%20set%20up%20yet`; else `302` to `buildAuthUrl(signState(...))`.
  - `oauth/callback/route.ts` `GET`: `verifyState` → null → redirect `?youtube=error&message=Link expired, try again`; session user id must equal state user id; `error` query (user cancelled) → redirect with `message=Cancelled`; `exchangeCode` → `fetchMyChannel` → `saveConnection` → redirect `/tools/content?youtube=connected&client=<id>&message=Connected <channelTitle>`. Any throw → redirect with the error text (≤ 200 chars). Both routes `export const dynamic = "force-dynamic"`.
- [ ] **Step 7:** `npx tsc --noEmit` → no new errors.
- [ ] **Step 8: Commit**
```bash
git add src/lib/youtube/oauth.ts src/lib/youtube/connection.ts src/lib/youtube/__tests__/oauth.test.ts src/lib/youtube/__tests__/connection.test.ts src/app/api/integrations/youtube
git commit -m "feat(youtube): per-client channel connect via oauth"
```

---

### Task 3: Connect UI in Blog settings

**Files:**
- Create: `src/actions/blog-youtube.ts` (connection half)
- Create: `src/components/automations/YoutubeConnectRow.tsx`
- Modify: `src/components/automations/BlogSettingsSheet.tsx` (below the "YouTube channel" field, ~L329-353)
- Create: `src/components/tools/content/YoutubeConnectToast.tsx` (client; props `{ status: "connected" | "error" | null; message: string | null }`; one-time `useEffect` toast, then `router.replace("/tools/content?tab=posts")` to drop the params)
- Modify: `src/app/(dashboard)/tools/content/page.tsx` (widen `searchParams` to `{ tab?: string; youtube?: string; message?: string }`, mount `YoutubeConnectToast`; `youtube` present → `initialTab = "posts"`)
- Test: `src/actions/__tests__/blog-youtube.test.ts`

**Interfaces:**
- Consumes: Task 2 `getConnection`, `deleteConnection`, `channelMatchesSetting`, `isYoutubeUploadConfigured`.
- Produces:
  - `type YoutubeConnectionView = { configured: boolean; connected: false } | { configured: boolean; connected: true; channelTitle: string; channelThumb: string | null; broken: boolean; matchesSetting: boolean | null }`
  - `getYoutubeConnection(clientAccountId: string): Promise<YoutubeConnectionView>` (team roles)
  - `disconnectYoutube(clientAccountId: string): Promise<{ ok: true } | { ok: false; error: string }>` (ADMIN/MANAGER)

- [ ] **Step 1: Failing tests** (mock `@/lib/agents/auth`, `@/lib/youtube/connection`, prisma):
  - `getYoutubeConnection` never includes `refreshTokenEnc` in the result (assert `JSON.stringify(result)` lacks the stored token).
  - `broken` true when `lastError` set; `matchesSetting` from `BlogAutomationConfig.youtubeChannel`.
  - `disconnectYoutube` as MEMBER → `{ ok: false }` and `deleteConnection` not called; as MANAGER → called.
- [ ] **Step 2: Run** → FAIL. **Step 3: Implement.** **Step 4: Run** → PASS.
- [ ] **Step 5: `YoutubeConnectRow({ clientAccountId, canManage })`**: loads `getYoutubeConnection`. States:
  - not configured → muted `YouTube isn't set up yet` + disabled button.
  - not connected → **Connect YouTube** (`<a href="/api/integrations/youtube/connect?clientAccountId=…">`, opens in the same tab).
  - connected → avatar + channel title, emerald chip `Connected`, **Disconnect** (confirm dialog).
  - broken → amber chip `Reconnect YouTube` + Connect button.
  - `matchesSetting === false` → amber line `This is a different channel from the one above. Embeds use the channel above.`
  
  Non-managers see state only, no buttons. Use `Chip`/`TONE` from `src/components/tools/content/shared.tsx`.
- [ ] **Step 6:** mount it in `BlogSettingsSheet` under the YouTube channel help text; add the `?youtube=connected|error` toast on Tools → Content.
- [ ] **Step 7:** `npx tsc --noEmit`, `npm run lint` on touched files → clean.
- [ ] **Step 8: Commit**
```bash
git add src/actions/blog-youtube.ts src/actions/__tests__/blog-youtube.test.ts src/components/automations/YoutubeConnectRow.tsx src/components/automations/BlogSettingsSheet.tsx src/components/tools/content/YoutubeConnectToast.tsx "src/app/(dashboard)/tools/content/page.tsx"
git commit -m "feat(youtube): connect a client channel from blog settings"
```

---

### Task 4: Upload

**Files:**
- Create: `src/lib/youtube/upload.ts`
- Modify: `src/actions/blog-youtube.ts` (upload half)
- Test: `src/lib/youtube/__tests__/upload.test.ts`, extend `src/actions/__tests__/blog-youtube.test.ts`

**Interfaces:**
- Consumes: `buildYoutubeMeta` (Task 1); `getConnection`, `markConnectionBroken` (Task 2); `getAccessToken`, `YoutubeAuthError` (Task 2); `downloadFile(fileId): Promise<Buffer>` from `src/lib/blog/video/drive.ts`; `localMapFor(clientAccountId, area)` from `src/lib/blog/template/map.ts`; `getBlogWpCreds` from `src/lib/blog/config.ts`; `notifyDiscord("blog-syndication", payload)`.
- Produces:
  - `const STALE_UPLOAD_MS = 30 * 60 * 1000`
  - `type UploadResult = { ok: true; url: string; privacy: string; forcedPrivate: boolean } | { ok: false; error: string }`
  - `uploadBlogVideo(postId: string, userId: string): Promise<UploadResult>`
  - `uploadGate(input: { hasVideo: boolean; connection: { lastError: string | null } | null; wpConfigured: boolean; wpUrl: string | null; youtubeStatus: string | null; claimedAt: Date | null }, now: Date): { ok: true } | { ok: false; reason: "NO_VIDEO" | "NOT_CONNECTED" | "BROKEN" | "WAIT_WORDPRESS" | "UPLOADED" | "UPLOADING" }` (pure; `UPLOADING` older than `STALE_UPLOAD_MS` counts as ok)
  - Actions: `getPostYoutube(postId)` → `{ gate: ReturnType<typeof uploadGate>; channelTitle: string | null; status: string | null; url: string | null; privacy: string | null; error: string | null; uploadedAt: Date | null; preview: { title: string; description: string } | null }`; `uploadPostToYoutube(postId)` → `UploadResult`. Both `requireAdminOrManager`, CLIENT rejected.

- [ ] **Step 1: Failing tests** in `upload.test.ts` (mock prisma, `fetch`, drive, map, oauth):
  - `uploadGate`: each reason; `WAIT_WORDPRESS` only when `wpConfigured && !wpUrl`; no WordPress configured + no wpUrl → ok; `UPLOADING` claimed 31 min ago → ok, 5 min ago → `UPLOADING`.
  - `claims before uploading`: `blogVideo.updateMany` called with `where` covering `youtubeStatus: null | "FAILED"` or stale `UPLOADING`, `data: { youtubeStatus: "UPLOADING", youtubeClaimedAt }`; count 0 → `{ ok: false, error: "Already uploading or uploaded" }` and `fetch` never called (Review Focus 1).
  - `resumable upload`: first fetch `POST https://www.googleapis.com/upload/youtube/v3/videos?uploadType=resumable&part=snippet,status` with JSON body containing `categoryId: "26"`, `privacyStatus: "public"`, `selfDeclaredMadeForKids: false`, header `X-Upload-Content-Type: video/mp4` + `X-Upload-Content-Length`; response `Location` header → second fetch `PUT` to that URL with the buffer; 200 `{id:"abc", status:{privacyStatus:"public"}}` → row updated `youtubeStatus "UPLOADED"`, `youtubeUrl "https://youtube.com/shorts/abc"`, `youtubePrivacy "public"`; result `forcedPrivate: false`.
  - `forced private`: PUT returns `privacyStatus: "private"` → `forcedPrivate: true`, stored privacy `private`.
  - `quota`: POST 403 `{error:{errors:[{reason:"quotaExceeded"}]}}` → row `FAILED`, `youtubeError` = the exact quota copy.
  - `invalid grant`: `getAccessToken` rejects `INVALID_GRANT` → `markConnectionBroken` called, row `FAILED`, error `Reconnect YouTube` (Review Focus 3).
  - `any other failure` (PUT 500) → row `FAILED` with a short message, never left `UPLOADING`.
- [ ] **Step 2: Run** → FAIL.
- [ ] **Step 3: Implement `upload.ts`.** Load post (`title`, `metaDescription`, `wpUrl`, `localArea`, `clientAccountId`), its `BlogVideo` (`driveFileId`, `title`, `caption`, `hashtags`), `ClientAccount` (`businessName`, `phone`, `address` → `cityState` via `stateFromAddress` + city parse already used in `src/lib/photos/service-area.ts`, or null), `localMapFor(...)?.mapsUri`. Gate → claim → meta → token → download → POST → PUT → store. Discord: `content: "▶️ <businessName>: Short uploaded to YouTube <url>"` (plus `(private: needs audit)` when forced). Read field names from the Prisma schema; adjust if `BlogPost` names differ.
- [ ] **Step 4: Run** → PASS.
- [ ] **Step 5: Action tests** (extend): CLIENT → rejected and `uploadBlogVideo` not called; `getPostYoutube` returns `preview` built with `buildYoutubeMeta` and no token fields.
- [ ] **Step 6: Implement the actions**; `revalidatePath("/tools/content")` after upload. **Run** → PASS.
- [ ] **Step 7: Commit**
```bash
git add src/lib/youtube/upload.ts src/lib/youtube/__tests__/upload.test.ts src/actions/blog-youtube.ts src/actions/__tests__/blog-youtube.test.ts
git commit -m "feat(youtube): upload a blog short to the client's channel"
```

---

### Task 5: Video card UI + docs

**Files:**
- Create: `src/components/tools/content/BlogYoutubeUpload.tsx`
- Modify: `src/components/tools/content/BlogVideoCard.tsx` (render under the READY video block only)
- Modify: `CLAUDE.md` (Blog & Social section: one bullet; Environment Variables: the two env vars)

**Interfaces:**
- Consumes: `getPostYoutube`, `uploadPostToYoutube` (Task 4).
- Produces: `BlogYoutubeUpload({ postId, refreshKey }: { postId: string; refreshKey?: unknown })`.

- [ ] **Step 1: Build `BlogYoutubeUpload`** with the spec's state table:
  - `NOT_CONNECTED` → muted `Connect YouTube in Blog settings to upload`.
  - `BROKEN` → amber `Reconnect YouTube` (same hint).
  - `WAIT_WORDPRESS` → disabled button + the exact waiting copy.
  - ok → **Upload to YouTube** opens a Popover with channel name, title, description preview (scrollable, `max-h-48`, `whitespace-pre-wrap`), **Upload** / Cancel.
  - uploading (transition pending or status `UPLOADING`) → spinner `Uploading to <channel>…`.
  - `UPLOADED` → link icon + `youtubeUrl`, `Uploaded <relative date> to <channel>`; amber line with the forced-private copy when `privacy === "private"`.
  - `FAILED` → rose error text + **Try again**.
  
  Toast on result. Replace the existing manual "Copy YouTube description" button only when connected (keep it otherwise).
- [ ] **Step 2:** mount in `BlogVideoCard` for `video.status === "READY"` with a `driveFileId`.
- [ ] **Step 3:** `npx tsc --noEmit` and `npm run lint` → clean; `npx jest src/lib/youtube src/actions/__tests__/blog-youtube.test.ts src/actions/__tests__/blog-qa-video.test.ts` → all pass.
- [ ] **Step 4:** ask the user to open Tools → Content (dev server) and check the Video card + Blog settings row in light and dark; fix what they report.
- [ ] **Step 5: Docs.** CLAUDE.md bullet under Blog & Social: "**YouTube upload (phase 3)**: Blog settings → Connect YouTube (per client, `YoutubeConnection`, encrypted refresh token, scopes upload + readonly; routes `/api/integrations/youtube/{connect,oauth/callback}`); post panel Video card → Upload to YouTube (team, one click = approval, never automatic) via `src/lib/youtube/upload.ts` (atomic claim, Drive → resumable upload, public / Howto & Style / not for kids, description = caption + NAP + post link + Find us on Google + hashtags from `meta.ts`). Unaudited Google Cloud projects (post-2020-07-28) force uploads private; ~6 uploads/day on the default quota. Migration `20261030000000_blog_youtube_upload`. Spec `docs/superpowers/specs/2026-10-30-blog-youtube-upload-design.md`." Env section: the two `GOOGLE_YOUTUBE_*` vars with the redirect URI comment.
- [ ] **Step 6: Commit**
```bash
git add src/components/tools/content/BlogYoutubeUpload.tsx src/components/tools/content/BlogVideoCard.tsx CLAUDE.md docs/superpowers/specs/2026-10-30-blog-youtube-upload-design.md docs/superpowers/plans/2026-10-30-blog-youtube-upload.md
git commit -m "feat(youtube): upload button on the blog video card"
```
