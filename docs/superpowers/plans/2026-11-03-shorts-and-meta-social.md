# Shorts to Reels + Facebook / Instagram connectors Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Share a blog post's adopted 9:16 Short to the client's Facebook Page and Instagram account as Reels (one team click each), and make Facebook / Instagram live blog `ChannelConnector`s with social posting switched back on.

**Architecture:** One per-client `MetaConnection` (Facebook Login → long-lived user token → never-expiring Page token, encrypted), a small Graph API client with one error mapper, a signed short-lived public media route that Meta pulls video/images from, `BlogVideoShare` rows claimed atomically per channel (same pattern as the YouTube upload), and two connectors registered next to GBP.

**Tech Stack:** Next.js 16 server actions + route handlers, Prisma 7 (additive migration), sharp, Jest 30 with `fetch` mocked, Meta Graph API.

**Spec:** `docs/superpowers/specs/2026-11-03-shorts-and-meta-social-design.md`

## Global Constraints

- Every share / post happens only from a team click or the client's existing `autoPublish` switch; Reels never go out automatically. No cron, no queue, no auto-retry.
- Tokens: `encryptKey` / `decryptKey` from `@/lib/agents/security/crypto`; a token never leaves `src/lib/meta/*` unencrypted and is never returned by an action.
- Every Graph call sends `appsecret_proof` = HMAC-SHA256(access_token, `META_APP_SECRET`) hex, and has an `AbortSignal.timeout` (15 s default, 30 s for publish calls).
- Graph version: `process.env.META_GRAPH_VERSION ?? "v24.0"`.
- Friendly errors only from `src/lib/meta/errors.ts`: 190 / 102 → `"Reconnect Facebook"` (+ mark the connection broken); 4 / 17 / 32 / 613 → `"Meta's posting limit is reached. Try again tomorrow."`; 10 or 200-299 → `"MagnetOS lost permission to post on this Page. Reconnect Facebook"`; else `` `Facebook said: ${message}` `` (≤ 200 chars).
- Public media URLs need `publicAppUrl()` (`src/lib/app-url.ts`, throws on localhost/non-https). Token TTL 1 hour.
- Stale claim: a `SHARING` row older than 30 min counts as failed (same as `STALE_UPLOAD_MS`).
- Instagram text never contains a URL; hashtags max 5, no `#shorts`, none from `BANNED_HASHTAGS`; dashes and `<` `>` stripped (same `clean` rules as `src/lib/youtube/meta.ts`).
- Caption caps: Facebook 2,000 chars, Instagram 2,200 chars.
- Roles: connect / disconnect / pick Page = ADMIN or MANAGER (role read from the DB, like `signedInManager`); share = any team role via `requireAdminOrManager()` (which allows MEMBER and blocks CLIENT).
- Never write `migration.sql` with PowerShell `Set-Content` (BOM). Use the Write tool on a new file.
- UI: existing chips/tones (`Chip`, `TONE` from `@/components/tools/content/shared`), lucide icons, both light and dark mode, no hard-coded rgba whites.
- Don't commit unless the user asks; when committing, stage specific files and end with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

## Review Focus

1. **Two clicks on Share at once** (or a click while the Instagram reconcile runs) must post one Reel, not two. Tests in Task 6 pin the claim race and the PROCESSING → SHARING reconcile claim.
2. **A Page token revoked mid-share** (password change, role removed) must mark the connection "Reconnect Facebook", fail the row, and let a later reconnect retry. Pinned in Task 6 and Task 8.
3. **A forged or expired public media token** must not serve any file, and a valid video token must never serve an image of another post. Pinned in Task 4.
4. **A Page with no linked Instagram account** must show a clear "link an Instagram professional account" state, never a crash, for both the Reel row and the Instagram connector. Pinned in Task 6 and Task 8.
5. **A new video adopted after sharing** must reset the Reel shares so the card offers sharing again, the same as YouTube. Pinned in Task 6.

---

## File map

| File | Responsibility |
|---|---|
| `prisma/schema.prisma`, `prisma/migrations/20261103000000_meta_social/migration.sql` | `MetaConnection`, `BlogVideoShare` |
| `src/lib/oauth-state.ts` | purpose-bound HMAC OAuth state (new; YouTube keeps its own) |
| `src/lib/meta/errors.ts` | `MetaError`, `metaErrorFrom`, message constants |
| `src/lib/meta/graph.ts` | `isMetaConfigured`, `graphVersion`, `appSecretProof`, `graphFetch` |
| `src/lib/meta/oauth.ts` | auth URL, code → long-lived user token, `listPages` |
| `src/lib/meta/connection.ts` | save / pending / pick / broken / delete |
| `src/lib/meta/connect-messages.ts` | redirect codes → fixed toast text (client-safe) |
| `src/app/api/integrations/meta/{connect,oauth/callback}/route.ts`, `.../meta/redirect.ts` | connect flow |
| `src/lib/meta/public-media.ts`, `src/lib/meta/image.ts`, `src/app/api/blog/public-media/[token]/route.ts` | signed media URLs Meta pulls from |
| `src/lib/meta/captions.ts` | Facebook / Instagram Reel captions |
| `src/lib/meta/reels.ts`, `src/lib/meta/instagram.ts` | Graph calls for FB Reels and IG containers |
| `src/lib/meta/share.ts` | gate, claim, share, reconcile |
| `src/actions/blog-meta.ts` | connection view, pick, disconnect, post shares, share |
| `src/components/automations/MetaConnectRow.tsx`, `src/components/tools/content/BlogReelShare.tsx`, `src/components/tools/content/MetaConnectToast.tsx` | UI |
| `src/lib/blog/channels/{facebook,instagram}.ts` | phase 4 connectors |

---

### Task 1: Schema and migration

**Files:**
- Modify: `prisma/schema.prisma` (ClientAccount ~line 263, BlogVideo ~line 2718, new models after `YoutubeConnection`)
- Create: `prisma/migrations/20261103000000_meta_social/migration.sql`

**Interfaces:**
- Produces: Prisma models `MetaConnection`, `BlogVideoShare`; relations `ClientAccount.metaConnection`, `BlogVideo.shares`.

- [ ] **Step 1: Add the models.**

```prisma
// One Facebook Page (+ its linked Instagram professional account) per client,
// connected by the team via Facebook Login. pageId/pageTokenEnc are null while
// the team still has to pick one of several Pages (userTokenEnc holds the
// long-lived user token until then, then it's cleared).
model MetaConnection {
  id              String        @id @default(cuid())
  clientAccountId String        @unique
  clientAccount   ClientAccount @relation(fields: [clientAccountId], references: [id], onDelete: Cascade)
  pageId          String?
  pageName        String?
  pagePicture     String?
  pageTokenEnc    String?       @db.Text
  igUserId        String?
  igUsername      String?
  userTokenEnc    String?       @db.Text
  connectedById   String?
  connectedAt     DateTime      @default(now())
  lastError       String?
  updatedAt       DateTime      @updatedAt
}

// A blog Short shared as a Reel (team click = approval). YouTube stays on BlogVideo.youtube*.
model BlogVideoShare {
  id          String    @id @default(cuid())
  blogVideoId String
  blogVideo   BlogVideo @relation(fields: [blogVideoId], references: [id], onDelete: Cascade)
  channel     String // FACEBOOK | INSTAGRAM
  status      String // SHARING | PROCESSING | SHARED | FAILED
  externalId  String?
  containerId String?
  url         String?
  error       String?   @db.Text
  claimedAt   DateTime?
  sharedAt    DateTime?
  sharedById  String?
  updatedAt   DateTime  @updatedAt

  @@unique([blogVideoId, channel])
}
```

Add `metaConnection MetaConnection?` under `youtubeConnection` in `ClientAccount`, and `shares BlogVideoShare[]` in `BlogVideo` (above `updatedAt`).

- [ ] **Step 2: Write the migration** with the Write tool (no BOM): `CREATE TABLE "MetaConnection"` and `"BlogVideoShare"` with columns matching above (`TEXT`, `TIMESTAMP(3)`, `connectedAt ... DEFAULT CURRENT_TIMESTAMP`, `updatedAt TIMESTAMP(3) NOT NULL`), primary keys, `CREATE UNIQUE INDEX "MetaConnection_clientAccountId_key"`, `CREATE UNIQUE INDEX "BlogVideoShare_blogVideoId_channel_key" ON "BlogVideoShare"("blogVideoId", "channel")`, and FKs to `ClientAccount("id")` / `BlogVideo("id")` `ON DELETE CASCADE ON UPDATE CASCADE`. Follow the format of `20261030000000_blog_youtube_upload/migration.sql`.

- [ ] **Step 3: Validate and generate.**

Run: `npx prisma validate; npx prisma generate`
Expected: "The schema ... is valid" and "Generated Prisma Client".

- [ ] **Step 4: Check the SQL matches the schema** (does not touch the DB):

Run: `npx prisma migrate diff --from-migrations prisma/migrations --to-schema-datamodel prisma/schema.prisma --shadow-database-url $env:SHADOW_DATABASE_URL --script`
Expected: an empty migration (`-- This is an empty migration.`). If it prints SQL, fix migration.sql to match.

- [ ] **Step 5: Commit** (only if the user asked for commits): `git add prisma/schema.prisma prisma/migrations/20261103000000_meta_social/migration.sql`, `feat(meta): schema for Meta connections and Reel shares`.

---

### Task 2: OAuth state, Graph client, errors

**Files:**
- Create: `src/lib/oauth-state.ts`, `src/lib/meta/errors.ts`, `src/lib/meta/graph.ts`
- Test: `src/lib/__tests__/oauth-state.test.ts`, `src/lib/meta/__tests__/graph.test.ts`

**Interfaces:**
- Produces:
  - `signOAuthState(purpose: string, p: { clientAccountId: string; userId: string }, now?: number): string`
  - `verifyOAuthState(purpose: string, state: string, now?: number): { clientAccountId: string; userId: string } | null` (10-minute TTL, payload carries `p: purpose`)
  - `class MetaError extends Error { constructor(kind: "AUTH" | "LIMIT" | "PERMISSION" | "OTHER", code: number | null, message: string) }` (public `kind`, `code`; `name = "MetaError"`)
  - `metaErrorFrom(status: number, body: unknown): MetaError`
  - constants `META_BROKEN = "Reconnect Facebook"`, `META_LIMIT_MESSAGE`, `META_PERMISSION_MESSAGE` (texts from Global Constraints)
  - `isMetaConfigured(): boolean` (both `META_APP_ID` and `META_APP_SECRET`)
  - `graphVersion(): string`
  - `appSecretProof(token: string): string`
  - `graphFetch<T>(path: string, opts: { token: string; method?: "GET" | "POST" | "DELETE"; params?: Record<string, string>; timeoutMs?: number }): Promise<T>`: `https://graph.facebook.com/${graphVersion()}${path}`; GET → query string, POST → `application/x-www-form-urlencoded` body; always adds `access_token` and `appsecret_proof`; non-2xx or a body with `error` → `throw metaErrorFrom(status, body)`.

- [ ] **Step 1: Write the failing tests.**

`oauth-state.test.ts` (set `process.env.AUTH_SECRET = "s"` in `beforeAll`):
- `round-trips clientAccountId and userId for the same purpose`
- `rejects a state signed for another purpose` (`signOAuthState("meta", …)` → `verifyOAuthState("youtube", …)` is `null`)
- `rejects an expired state` (`now + 10 * 60 * 1000 + 1`)
- `rejects a tampered payload` (change one char before the dot → `null`)

`graph.test.ts` (mock `global.fetch`; `META_APP_ID="1"`, `META_APP_SECRET="sec"`):
- `GET puts access_token and appsecret_proof in the query`: `await graphFetch("/me", { token: "tok" })`; URL starts with `https://graph.facebook.com/v24.0/me?` and contains `appsecret_proof=` + `createHmac("sha256","sec").update("tok").digest("hex")`.
- `POST sends a form body`: method POST, body `URLSearchParams` contains `upload_phase=start`.
- `maps 190 to AUTH`: `fetch` → 400 `{ error: { code: 190, message: "expired" } }` → rejects with `{ kind: "AUTH", message: "Reconnect Facebook" }`.
- `maps 613 to LIMIT`, `maps 200 to PERMISSION`, `maps 100 to OTHER with Facebook said: …`.
- `isMetaConfigured is false without META_APP_SECRET`.

- [ ] **Step 2: Run them.**
Run: `npx jest src/lib/__tests__/oauth-state.test.ts src/lib/meta/__tests__/graph.test.ts`
Expected: FAIL, "Cannot find module".

- [ ] **Step 3: Implement** the three files. Copy the HMAC / `timingSafeEqual` / base64url approach from `src/lib/youtube/oauth.ts` `signState`/`verifyState` into `oauth-state.ts`, adding the `p` field. YouTube's own state stays untouched.

- [ ] **Step 4: Run them.** Same command. Expected: PASS.

- [ ] **Step 5: Commit** (if asked): `feat(meta): Graph client, error mapping, shared OAuth state`.

---

### Task 3: Connect flow (OAuth, connection storage, routes, toast)

**Files:**
- Create: `src/lib/meta/oauth.ts`, `src/lib/meta/connection.ts`, `src/lib/meta/connect-messages.ts`, `src/app/api/integrations/meta/redirect.ts`, `src/app/api/integrations/meta/connect/route.ts`, `src/app/api/integrations/meta/oauth/callback/route.ts`, `src/components/tools/content/MetaConnectToast.tsx`
- Modify: `src/app/(dashboard)/tools/content/page.tsx` (read `meta` param, mount toast)
- Test: `src/lib/meta/__tests__/oauth.test.ts`, `src/lib/meta/__tests__/connection.test.ts`, `src/lib/meta/__tests__/connect-messages.test.ts`

**Interfaces:**
- Consumes: `graphFetch`, `MetaError`, `META_BROKEN`, `signOAuthState`/`verifyOAuthState` (purpose `"meta"`), `signedInManager` from `@/app/api/integrations/youtube/redirect`.
- Produces:
  - `META_SCOPES = ["pages_show_list","pages_read_engagement","pages_manage_posts","business_management","instagram_basic","instagram_content_publish"]`
  - `metaRedirectUri(): string` (`${NEXT_PUBLIC_APP_URL}/api/integrations/meta/oauth/callback`)
  - `buildMetaAuthUrl(state: string): string` (`https://www.facebook.com/${graphVersion()}/dialog/oauth?client_id&redirect_uri&state&scope(comma-joined)&response_type=code`)
  - `exchangeCodeForUserToken(code: string): Promise<string>`: `/oauth/access_token?client_id&client_secret&redirect_uri&code` then `/oauth/access_token?grant_type=fb_exchange_token&client_id&client_secret&fb_exchange_token=…`; returns the long-lived token. These two calls use plain `fetch` (no user token yet), but errors still go through `metaErrorFrom`.
  - `type MetaPage = { id: string; name: string; picture: string | null; accessToken: string; igUserId: string | null; igUsername: string | null }`
  - `listPages(userToken: string): Promise<MetaPage[]>`: `GET /me/accounts?fields=id,name,access_token,picture{url},instagram_business_account{id,username}&limit=100`.
  - `connection.ts`:
    - `getMetaConnection(clientAccountId)`
    - `savePendingUserToken(clientAccountId, userId, userToken)` (upsert, page fields null, `lastError` null)
    - `saveMetaPage(clientAccountId, userId, page: MetaPage)` (page fields + `pageTokenEnc`, `userTokenEnc: null`, `lastError: null`)
    - `pendingPages(clientAccountId): Promise<MetaPage[]>` (decrypts `userTokenEnc` and calls `listPages`; `[]` when there's no pending token)
    - `markMetaBroken(id)` (`lastError = META_BROKEN`)
    - `deleteMetaConnection(clientAccountId)` (best-effort `DELETE /me/permissions` with whichever token exists, then delete the row)
    - `decryptPageToken(conn): string`
  - `connect-messages.ts`:
    - `MetaConnectStatus = "connected" | "pick" | "error"`
    - codes `expired | wrong_user | cancelled | no_code | not_configured | no_pages | failed`
    - `metaConnectMessage(status, code): string`. Connected = "Facebook connected. Check the Page in Blog settings."; pick = "Pick the client's Page in Blog settings → Facebook & Instagram."; no_pages = "That Facebook account manages no Pages. Sign in with an account that has a role on the client's Page."
    - `metaConnectErrorCode(e): code` (`NOT_CONFIGURED` → not_configured, else failed).
  - `metaRedirect(req, status, code?)` → `/tools/content?tab=posts&meta=<status>[&code=]`.

- [ ] **Step 1: Write the failing tests.**

`oauth.test.ts` (fetch mocked):
- `auth URL carries scopes, state and redirect`: contains `scope=pages_show_list%2C…instagram_content_publish` and `redirect_uri=https%3A%2F%2Fapp.test%2Fapi%2Fintegrations%2Fmeta%2Foauth%2Fcallback` with `NEXT_PUBLIC_APP_URL="https://app.test"`.
- `exchange makes the token long-lived`: two fetches; the second URL contains `grant_type=fb_exchange_token&` and `fb_exchange_token=short`; returns `"long"`.
- `listPages maps instagram_business_account and picture`: `{ data: [{ id:"p1", name:"Acme", access_token:"pt", picture:{data:{url:"u"}}, instagram_business_account:{id:"ig1",username:"acme"} }, { id:"p2", name:"B", access_token:"pt2" }] }` → `[{ id:"p1", …, igUserId:"ig1", igUsername:"acme", picture:"u" }, { id:"p2", igUserId:null, igUsername:null, picture:null, … }]`.

`connection.test.ts` (prisma mocked, `encryptKey`/`decryptKey` real or mocked to identity):
- `saveMetaPage stores the encrypted page token and clears the user token`: the upsert `update` includes `pageId:"p1"`, `userTokenEnc:null`, `lastError:null`, and a `pageTokenEnc` not equal to `"pt"`.
- `pendingPages returns [] without a pending token`.
- `deleteMetaConnection deletes even when the revoke call fails`.

`connect-messages.test.ts`:
- `unknown code falls back to failed text`.
- `pick status has its own text`.

- [ ] **Step 2: Run them.**
Run: `npx jest src/lib/meta/__tests__/oauth.test.ts src/lib/meta/__tests__/connection.test.ts src/lib/meta/__tests__/connect-messages.test.ts`
Expected: FAIL (modules missing).

- [ ] **Step 3: Implement the lib files.** Then the routes, mirroring `src/app/api/integrations/youtube/{connect,oauth/callback}/route.ts`:
  - `connect`: `signedInManager()` must be a manager, `clientAccountId` required, and `isMetaConfigured()` (else `metaRedirect(req,"error","not_configured")`); then redirect to `buildMetaAuthUrl(signOAuthState("meta", …))`.
  - `callback`:
    - checks the state, the user and `error` / `code` the same way as YouTube;
    - gets the long-lived user token from `exchangeCodeForUserToken`, then `listPages`;
    - 0 Pages → `error/no_pages`;
    - 1 Page → `saveMetaPage` → `connected`;
    - several → `savePendingUserToken` → `pick`;
    - on a throw, `console.error("[meta] connect failed:", e)` → `error/metaConnectErrorCode(e)`.
  - `MetaConnectToast`: a copy of `YoutubeConnectToast` that uses `metaConnectMessage`. `pick` uses `toast.info`.
  - `page.tsx`: add `meta?: string` to `searchParams`, compute `metaStatus` (`connected|pick|error|null`), make `initialTab` `"posts"` when either toast status is set, and render `<MetaConnectToast status={metaStatus} code={code ?? null} />`.

- [ ] **Step 4: Run the tests + types.**
Run: `npx jest src/lib/meta; npx tsc --noEmit`
Expected: PASS; tsc no errors.

- [ ] **Step 5: Commit** (if asked): `feat(meta): connect a client's Facebook Page and Instagram`.

---

### Task 4: Signed public media route

**Files:**
- Create: `src/lib/meta/public-media.ts`, `src/lib/meta/image.ts`, `src/app/api/blog/public-media/[token]/route.ts`
- Test: `src/lib/meta/__tests__/public-media.test.ts`, `src/lib/meta/__tests__/image.test.ts`

**Interfaces:**
- Consumes: `publicAppUrl()` (`@/lib/app-url`), `streamDriveFile(fileId, req)` (`@/lib/video-editor/drive-stream`), `fetchFullImage(fileId)` (`@/lib/photos/drive`).
- Produces:
  - `type MediaKind = "video" | "image"`
  - `signMediaToken(p: { kind: MediaKind; id: string }, now?: number): string` (1 h TTL; HMAC with `AUTH_SECRET`, purpose prefix `"media"` inside the payload so it can't be swapped with an OAuth state)
  - `verifyMediaToken(token: string, now?: number): { kind: MediaKind; id: string } | null`
  - `publicMediaUrl(kind: MediaKind, id: string): string` (`${publicAppUrl()}/api/blog/public-media/${token}`; `video` id = `BlogVideo.id`, `image` id = `BlogPost.id`)
  - `padToAspect(w: number, h: number): { top: number; bottom: number; left: number; right: number }` (pads to the 0.8–1.91 width/height range, split evenly, odd pixel on bottom/right)
  - `featuredImageJpeg(driveFileId: string): Promise<Buffer>` (`sharp(...).rotate().resize({ width: 1440, height: 1800, fit: "inside", withoutEnlargement: true })`, then `extend(padToAspect(...))` with a white background, then `.jpeg({ quality: 85, mozjpeg: true })`; sharp drops metadata by default)

- [ ] **Step 1: Write the failing tests.**

`public-media.test.ts`:
- `round-trips kind and id`.
- `rejects after one hour` (`now + 3600_000 + 1` → null).
- `rejects a tampered token`.
- `a video token never verifies as an image of the same id`: change `"video"` to `"image"` in the decoded payload, re-encode it with the old signature → null.
- `publicMediaUrl throws on localhost` (`NEXT_PUBLIC_APP_URL="http://localhost:3000"` → `toThrow(/public MagnetOS URL/)`).

`image.test.ts`:
- `padToAspect leaves 1:1 alone` → all zeros for `(1000, 1000)`.
- `pads a tall photo to 4:5` → `(800, 2000)` gives `left + right = 800`, `top = bottom = 0`, `left = 400`.
- `pads a wide banner to 1.91:1` → `(3000, 1000)`: `top + bottom = Math.ceil(3000 / 1.91) - 1000`.

- [ ] **Step 2: Run them.**
Run: `npx jest src/lib/meta/__tests__/public-media.test.ts src/lib/meta/__tests__/image.test.ts`
Expected: FAIL (modules missing).

- [ ] **Step 3: Implement the libs and the route.** The route has no session auth; the token is the auth.
  - `verifyMediaToken` fails → 404 `Not found`.
  - `video` → `prisma.blogVideo.findUnique({ where:{id}, select:{driveFileId:true, status:true} })`; it must be READY with a driveFileId (else 404) → `streamDriveFile(driveFileId, req)`.
  - `image` → `prisma.blogPost.findUnique(... imageDriveFileId)` (else 404) → `new Response(await featuredImageJpeg(id), { headers: { "Content-Type": "image/jpeg", "Cache-Control": "no-store" } })`.
  - `export const maxDuration = 300; export const dynamic = "force-dynamic";`.

- [ ] **Step 4: Run them.** Same command, then `npx tsc --noEmit`. Expected: PASS, no type errors.

- [ ] **Step 5: Commit** (if asked): `feat(meta): signed public media URLs for Meta to pull`.

---

### Task 5: Reel captions

**Files:**
- Create: `src/lib/meta/captions.ts`
- Test: `src/lib/meta/__tests__/captions.test.ts`

**Interfaces:**
- Produces:
  - `type ReelCaptionInput = { caption: string | null; metaDescription: string | null; businessName: string; phone: string | null; cityState: string | null; postUrl: string | null; mapsUri: string | null; hashtags: string[] }`
  - `buildReelCaptions(input: ReelCaptionInput): { facebook: string; instagram: string }`

Order, blank line between blocks:
- **Facebook:** caption (or meta description) / NAP lines / `Read the full guide: <postUrl>` / `Find us on Google: <mapsUri>` / hashtags.
- **Instagram:** caption with any `https?://\S+` removed / NAP / `Full guide on our website` (only when `postUrl` is set) / hashtags.

Hashtags: cleaned with the same rules as `hashtagList` in `src/lib/youtube/meta.ts`, but drop `shorts` and anything in `BANNED_HASHTAGS` (case-insensitive), dedupe, max 5, no `#Shorts` added. When over the cap, the caption is cut on a word boundary with `…`, keeping the tail intact.

- [ ] **Step 1: Write the failing tests** (base input: caption `"Three reasons your drain smells — fix it."`, Acme Plumbing, `(813) 555-0100`, `Tampa, FL`, postUrl `https://acme.com/p`, mapsUri `https://maps.google.com/?cid=1`, hashtags `["#plumbing","#Shorts","#fyp","#plumbing","#tampa"]`):
- `facebook has caption, NAP, post link, maps link, hashtags in order`: `indexOf` checks; ends with `"#plumbing #tampa"`.
- `instagram has no URL at all`: `expect(ig).not.toMatch(/https?:\/\//)`; contains `"Full guide on our website"`.
- `instagram strips a URL inside the caption` (caption `"See https://x.com now"` → contains `"See now"` after whitespace collapse).
- `drops #Shorts and banned tags, dedupes, max 5` (7 distinct valid tags in → 5 out).
- `strips dashes and angle brackets` (no `—`, `<`, `>`).
- `caps facebook at 2000 and instagram at 2200 keeping the tail` (5,000-char caption → lengths ≤ caps, both end with the hashtag line).
- `no post link: facebook has no "Read the full guide", instagram has no "Full guide"`.

- [ ] **Step 2: Run them.**
Run: `npx jest src/lib/meta/__tests__/captions.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement.** Reuse `clean` / `trimToWords` logic by exporting them from `src/lib/youtube/meta.ts` (add `export` to the two helpers; no behavior change) rather than copying.

- [ ] **Step 4: Run them plus the YouTube meta tests.**
Run: `npx jest src/lib/meta/__tests__/captions.test.ts src/lib/youtube/__tests__/meta.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit** (if asked): `feat(meta): Reel captions for Facebook and Instagram`.

---

### Task 6: Share a Short as a Reel (Graph calls, gate, claim, reconcile)

**Files:**
- Create: `src/lib/meta/reels.ts`, `src/lib/meta/instagram.ts`, `src/lib/meta/share.ts`
- Modify: `src/lib/blog/qa-video.ts` (`adoptVersion`: reset shares)
- Test: `src/lib/meta/__tests__/reels.test.ts`, `src/lib/meta/__tests__/instagram.test.ts`, `src/lib/meta/__tests__/share.test.ts`, extend the existing qa-video test if one covers `adoptVersion` (else add `src/lib/blog/__tests__/qa-video-shares.test.ts`)

**Interfaces:**
- Consumes:
  - from earlier tasks: `graphFetch`, `MetaError`, `META_BROKEN`, `getMetaConnection`, `markMetaBroken`, `decryptPageToken`, `publicMediaUrl`, `buildReelCaptions`;
  - from YouTube: `loadUploadInputs`-style post loading (copy the select; don't couple to YouTube's gate), `cityStateFromAddress` from `@/lib/youtube/upload`, `localMapFor`, `notifyDiscord`.
- Produces:
  - `reels.ts`: `publishFacebookReel(p: { pageId: string; pageToken: string; videoUrl: string; description: string }): Promise<{ videoId: string; url: string }>`.
    - Start: `POST /{pageId}/video_reels upload_phase=start` → `{ video_id }`.
    - Upload: `fetch("https://rupload.facebook.com/video-upload/${graphVersion()}/${video_id}", { method:"POST", headers:{ Authorization:`OAuth ${pageToken}`, file_url: videoUrl }, signal: timeout 60 s })`; non-2xx → `metaErrorFrom`.
    - Finish: `POST /{pageId}/video_reels upload_phase=finish video_id video_state=PUBLISHED description`.
    - Returns `url = https://www.facebook.com/reel/${video_id}`.
  - `instagram.ts`:
    - `createIgContainer(p: { igUserId; pageToken; params: Record<string,string> }): Promise<string>` (`POST /{ig}/media`)
    - `waitForIgContainer(id, pageToken, opts?: { timeoutMs?: number; intervalMs?: number }): Promise<"FINISHED" | "IN_PROGRESS">` (defaults 120_000 / 5_000; always checks at least once, so `timeoutMs: 0` = one check; `ERROR`/`EXPIRED` → `throw new MetaError("OTHER", null, "Instagram couldn't process this video")`)
    - `publishIgContainer(igUserId, pageToken, containerId): Promise<{ mediaId: string; url: string | null }>` (`POST /{ig}/media_publish creation_id`, then `GET /{mediaId}?fields=permalink`)
  - `share.ts`:
    - `type ReelChannel = "FACEBOOK" | "INSTAGRAM"`
    - `type ShareGateReason = "NO_VIDEO" | "NOT_CONNECTED" | "PICK_PAGE" | "BROKEN" | "NO_INSTAGRAM" | "WAIT_WORDPRESS" | "SHARED" | "SHARING" | "PROCESSING"`
    - `shareGate(channel, input: { hasVideo; connection: { pageId: string | null; igUserId: string | null; lastError: string | null } | null; wpConfigured; wpUrl; share: { status: string; claimedAt: Date | null } | null }, now: Date): { ok: true } | { ok: false; reason: ShareGateReason }`. Order: NO_VIDEO, SHARED, PROCESSING, SHARING (fresh < 30 min), NOT_CONNECTED, PICK_PAGE (pageId null), BROKEN, NO_INSTAGRAM (IG only), WAIT_WORDPRESS.
    - `SHARE_GATE_MESSAGE: Record<ShareGateReason, string>`, with NO_INSTAGRAM = "Link an Instagram professional account to this Page in Meta Business Suite, then Reconnect Facebook".
    - `loadShareInputs(postId)` → `{ post, video, connection, wpConfigured, shares: Record<ReelChannel, BlogVideoShare | null> }` or null.
    - `type ShareResult = { ok: true; url: string | null; processing: boolean } | { ok: false; error: string }`
    - `shareReel(postId: string, channel: ReelChannel, userId: string): Promise<ShareResult>`
    - `reconcileInstagramShares(postId: string): Promise<void>`

**`shareReel` flow:**
1. Load and gate.
2. Claim: `prisma.blogVideoShare.upsert` can't do conditional claims. Do `createMany({ data:[{blogVideoId, channel, status:"FAILED"}], skipDuplicates:true })`, then `updateMany({ where:{ blogVideoId, channel, OR:[{status:"FAILED"},{status:"SHARING", claimedAt:{lt: stale}},{status:"SHARING", claimedAt:null}] }, data:{ status:"SHARING", claimedAt: now, error:null } })`. A count of 0 → "Already sharing or shared".
3. Build captions from the post (map via `localMapFor`).
4. `videoUrl = publicMediaUrl("video", video.id)`.
5. **FACEBOOK** → `publishFacebookReel` → `SHARED` with `externalId`, `url`, `sharedAt`, `sharedById`.
6. **INSTAGRAM** → `createIgContainer({ media_type:"REELS", video_url, caption, share_to_feed:"true" })`, saved as `containerId` → `waitForIgContainer`:
   - `IN_PROGRESS` → `status:"PROCESSING"`, return `{ ok:true, url:null, processing:true }`;
   - `FINISHED` → `publishIgContainer` → `SHARED`.
7. Discord line: `` `🎬 ${business}: Short shared as a ${channel === "FACEBOOK" ? "Facebook" : "Instagram"} Reel ${url ?? ""}` ``.
8. Catch:
   - `MetaError` kind AUTH → `markMetaBroken(connection.id)`, error = `META_BROKEN`;
   - else `e.message`;
   - then `update` → `FAILED` with the error.

**`reconcileInstagramShares`:**
- For an INSTAGRAM row in `PROCESSING` with a `containerId`, claim with `updateMany({ where:{ id, status:"PROCESSING" }, data:{ status:"SHARING", claimedAt: now } })`. If the count is 0, skip.
- Then `waitForIgContainer(containerId, token, { timeoutMs: 0 })`, which polls once:
  - `IN_PROGRESS` → back to `PROCESSING`;
  - `FINISHED` → publish → `SHARED`.
- Errors are handled as in `shareReel`.

**`adoptVersion`:** before the `blogVideo.upsert`, `await prisma.blogVideoShare.deleteMany({ where: { blogVideo: { blogPostId: post.id } } })`.

- [ ] **Step 1: Write the failing tests** (fetch and prisma mocked as in `src/lib/youtube/__tests__/upload.test.ts`; `publicMediaUrl` mocked to `"https://app.test/m/tok"`):

`reels.test.ts`:
- `start → rupload with file_url → finish`: 3 fetches; the 2nd URL is `https://rupload.facebook.com/video-upload/v24.0/vid1` with headers `file_url: "https://app.test/m/tok"` and `Authorization: "OAuth pt"`; the 3rd body has `upload_phase=finish`, `video_state=PUBLISHED`, `description=…`. Result is `{ videoId:"vid1", url:"https://www.facebook.com/reel/vid1" }`.
- `a rupload failure throws MetaError`.

`instagram.test.ts`:
- `waits until FINISHED` (status responses IN_PROGRESS then FINISHED, `intervalMs: 0`) → `"FINISHED"`.
- `returns IN_PROGRESS when time runs out` (`timeoutMs: 0`).
- `ERROR throws` with "couldn't process".
- `publish returns the permalink`.

`share.test.ts`:
- `shareGate` table: no video; shared; processing; fresh sharing vs stale (31 min) sharing → ok; no connection; pageId null → PICK_PAGE; lastError → BROKEN; IG with no `igUserId` → NO_INSTAGRAM while Facebook is ok; WordPress configured with no wpUrl → WAIT_WORDPRESS; WordPress not configured → ok.
- `second concurrent click is refused`: `updateMany` → `{count:0}` → `{ ok:false, error:"Already sharing or shared" }`, and no Graph fetch.
- `facebook share stores SHARED with url`.
- `instagram still processing stores PROCESSING and the container id`.
- `reconcile publishes a finished container once`: `updateMany` count 1 → publish called; with count 0 → no fetch.
- `190 marks the connection broken and fails the row`: `markMetaBroken` called with the connection id; the row update has `status:"FAILED"`, `error:"Reconnect Facebook"`.
- `613 fails with the limit message`.

`adoptVersion` test: `deleteMany` called with `{ where: { blogVideo: { blogPostId: "p1" } } }`.

- [ ] **Step 2: Run them.**
Run: `npx jest src/lib/meta src/lib/blog/__tests__/qa-video`
Expected: new tests FAIL (modules missing / deleteMany not called).

- [ ] **Step 3: Implement** `reels.ts`, `instagram.ts`, `share.ts` and the `adoptVersion` change.

- [ ] **Step 4: Run them.** Same command. Expected: PASS.

- [ ] **Step 5: Commit** (if asked): `feat(meta): share a blog Short as a Facebook and Instagram Reel`.

---

### Task 7: Actions and UI (Blog settings row, Video card rows)

**Files:**
- Create: `src/actions/blog-meta.ts`, `src/components/automations/MetaConnectRow.tsx`, `src/components/tools/content/BlogReelShare.tsx`
- Modify: `src/components/automations/BlogSettingsSheet.tsx` (mount `MetaConnectRow` under `YoutubeConnectRow`, with a "Facebook & Instagram" label), `src/components/tools/content/BlogVideoCard.tsx` (mount `BlogReelShare` after `BlogYoutubeUpload`)
- Test: `src/actions/__tests__/blog-meta.test.ts`

**Interfaces:**
- Consumes: Task 3 connection functions, Task 6 `loadShareInputs`/`shareGate`/`shareReel`/`reconcileInstagramShares`/`SHARE_GATE_MESSAGE`, `buildReelCaptions`.
- Produces (`"use server"`):
  - `type MetaConnectionView = { configured: boolean } & ({ state: "none" } | { state: "pick"; pages: { id: string; name: string; picture: string | null; igUsername: string | null }[] } | { state: "connected"; pageName: string; pagePicture: string | null; igUsername: string | null; broken: boolean })`
  - `getMetaConnectionView(clientAccountId)`: ADMIN/MANAGER; never returns a token.
  - `pickMetaPage(clientAccountId, pageId): Promise<{ ok: true } | { ok: false; error: string }>`: ADMIN/MANAGER; the Page must be in `pendingPages`.
  - `disconnectMeta(clientAccountId)`: ADMIN/MANAGER.
  - `type PostReelView = { channel: ReelChannel; gate: { ok: true } | { ok: false; reason: ShareGateReason }; accountName: string | null; status: string | null; url: string | null; error: string | null; sharedAt: Date | null; preview: string | null }`
  - `getPostReelShares(postId): Promise<PostReelView[] | null>`: `requireAdminOrManager()`; runs `reconcileInstagramShares` first (errors swallowed and logged); `accountName` is the Page name for FACEBOOK and `@igUsername` for INSTAGRAM; `preview` is set only when the gate is ok.
  - `sharePostReel(postId, channel): Promise<ShareResult>`: `requireAdminOrManager()`, then `shareReel(postId, channel, s.userId)`, then `revalidatePath("/tools/content")`.

- [ ] **Step 1: Write the failing action tests** (mock `requireAdminOrManager`, `@/lib/meta/connection`, `@/lib/meta/share`, `prisma.user.findUnique` for the role):
- `getMetaConnectionView never includes a token`: `JSON.stringify(result)` doesn't contain `"pageTokenEnc"`, `"userTokenEnc"` or the token text.
- `pick state lists pending pages` (`pendingPages` → 2 pages → `state:"pick"`, 2 entries without `accessToken`).
- `pickMetaPage refuses a page not in the pending list`.
- `disconnectMeta refuses a MEMBER` (role MEMBER → `ok:false`).
- `getPostReelShares returns FACEBOOK and INSTAGRAM rows and runs reconcile first`.
- `sharePostReel refuses a CLIENT` (`requireAdminOrManager` rejects → the action rejects, `shareReel` not called).

- [ ] **Step 2: Run them.**
Run: `npx jest src/actions/__tests__/blog-meta.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement the actions, then the UI.**
  - **`MetaConnectRow`:** follows the `YoutubeConnectRow` structure.
    - Connect href: `/api/integrations/meta/connect?clientAccountId=…`; Facebook icon (`Facebook` from lucide, sky tone chip). Disabled with "Facebook isn't set up yet (META_APP_ID / META_APP_SECRET)." when not configured.
    - `pick` state: a list of Pages (picture, name, `@ig` or "no Instagram") with a **Use this Page** button each → `pickMetaPage`.
    - Connected: Page name, "Instagram @handle" or an amber "No Instagram account linked" chip, Connected / Reconnect Facebook chip, Reconnect, and Disconnect behind an AlertDialog ("MagnetOS stops posting to <Page>. Posts already on Facebook and Instagram stay there.").
    - Helper line: "Sign in with a Facebook account that has a role on the client's Page. Reels are shared only when someone clicks Share."
  - **`BlogReelShare`:** props `{ postId; refreshKey?; onOpenSettings? }`.
    - Loads `getPostReelShares`; returns null when every row is NO_VIDEO.
    - NOT_CONNECTED or PICK_PAGE → one muted line: "Connect Facebook & Instagram in Blog settings to share this Short as a Reel." (Blog settings link via `onOpenSettings`).
    - Otherwise one row per channel, using the `BlogYoutubeUpload` state layout:
      - SHARED → "Open on Facebook/Instagram" + "Shared <time ago> to <account>";
      - SHARING / busy → spinner "Sharing to <account>…";
      - PROCESSING → sky line "Instagram is still processing. Check back in a minute." plus a ghost **Check again** button that re-runs `load`;
      - BROKEN → amber "Reconnect Facebook in Blog settings";
      - NO_INSTAGRAM → muted `SHARE_GATE_MESSAGE.NO_INSTAGRAM`;
      - WAIT_WORDPRESS → disabled button + "Publish the post first so the caption can link to it.";
      - ready / FAILED → **Share as Facebook Reel** / **Share as Instagram Reel** (or **Try again** with the rose error), opening a Popover confirm showing "Shares publicly to <account>." and the caption preview in a `whitespace-pre-wrap` box, Cancel / **Share**;
      - toasts: success "Shared to Facebook" / "Shared to Instagram"; processing → `toast.info("Instagram is processing the Reel. It finishes here when you check back.")`.
    - Wrapper: `border-t border-border/60 pt-2.5 space-y-2`.
  - **`BlogVideoCard`:** under `BlogYoutubeUpload`, `{video?.status === "READY" && <BlogReelShare postId={postId} refreshKey={…same as YouTube…} onOpenSettings={onOpenSettings} />}`.

- [ ] **Step 4: Run the tests, types and lint.**
Run: `npx jest src/actions/__tests__/blog-meta.test.ts; npx tsc --noEmit; npm run lint`
Expected: PASS; no type errors; no new lint errors in touched files.

- [ ] **Step 5: Browser check** (the user starts `npm run dev`; don't auto-start). Check Tools → Content → a post with a READY video and Blog settings, in light and dark mode: the not-connected line and the disabled Connect row render, with no layout shift or overflow at 375 px.

- [ ] **Step 6: Commit** (if asked): `feat(meta): Reel sharing on the Video card and Facebook connect in Blog settings`.

---

### Task 8: Facebook and Instagram blog connectors (phase 4)

**Files:**
- Create: `src/lib/blog/channels/facebook.ts`, `src/lib/blog/channels/instagram.ts`
- Modify: `src/lib/blog/channels/index.ts`, `src/lib/blog/constants.ts` (`CONNECTED_CHANNELS`), `src/lib/blog/publish.ts` (image URL)
- Test: `src/lib/blog/channels/__tests__/facebook.test.ts`, `src/lib/blog/channels/__tests__/instagram.test.ts`, `src/lib/blog/__tests__/publish-image-url.test.ts` (or extend an existing publish test)

**Interfaces:**
- Consumes: `ChannelConnector` / `ChannelPublishInput` (`./types`), `getMetaConnection`, `decryptPageToken`, `markMetaBroken`, `graphFetch`, `MetaError`, `META_BROKEN`, `createIgContainer`, `waitForIgContainer`, `publishIgContainer`, `publicMediaUrl`.
- Produces:
  - `facebookConnector: ChannelConnector` (channel `"FACEBOOK"`)
  - `instagramConnector: ChannelConnector` (channel `"INSTAGRAM"`)
  - `CONNECTED_CHANNELS = ["GBP", "FACEBOOK", "INSTAGRAM"]`
  - `publish.ts` uses `featuredImageUrl(post): string | null`: `publicMediaUrl("image", post.id)` when `imageDriveFileId` is set; on a throw (localhost) it falls back to `driveDirectUrl(imageDriveFileId)`.

**Connector behavior:**
- `isConnected`: `isMetaConfigured()`, plus a connection with `pageId` and `pageTokenEnc` and no `lastError`; Instagram also needs `igUserId`.
- **Facebook `publish`:**
  - link → `POST /{pageId}/feed message link` → `{ id }`;
  - no link but an image → `POST /{pageId}/photos url message` → `{ id, post_id }`;
  - neither → `POST /{pageId}/feed message`.
  - Returns `{ externalId: post_id ?? id, url: https://www.facebook.com/${post_id ?? id} }`.
- **Instagram `publish`:**
  - no image → `throw new Error("Instagram needs a featured image")`;
  - with an image → `createIgContainer({ image_url, caption: text })` → `waitForIgContainer` (still `IN_PROGRESS` → throw "Instagram is still processing the image. Try again in a minute.") → `publishIgContainer` → `{ externalId: mediaId, url }`.
- **Both:**
  - no connection → `throw new Error("Connect Facebook & Instagram in Blog settings first")`;
  - Instagram without `igUserId` → `SHARE_GATE_MESSAGE.NO_INSTAGRAM`;
  - `MetaError` AUTH → `markMetaBroken`, then rethrow `META_BROKEN`.

- [ ] **Step 1: Write the failing tests.**

`facebook.test.ts`:
- `posts a link post when the blog is live` (URL path `/p1/feed`, body has `link=https%3A%2F%2Facme.com%2Fp`).
- `posts a photo with the message when there's no link`.
- `posts text only with neither`.
- `190 marks the connection broken`.
- `isConnected is false with a pending page pick`.

`instagram.test.ts`:
- `refuses without an image`.
- `container → finished → publish` returns the permalink.
- `no Instagram account` throws the NO_INSTAGRAM text.

`publish-image-url`:
- `uses the signed public image url for connectors` (`publicMediaUrl` mocked; a connector mock receives `imageUrl: "https://app.test/m/img"`).
- `falls back to the Drive url when the app url isn't public`.

- [ ] **Step 2: Run them.**
Run: `npx jest src/lib/blog/channels src/lib/blog/__tests__/publish-image-url.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement.** Register both connectors in `CONNECTORS` and update `CONNECTED_CHANNELS`. In `publish.ts`, replace `const imageUrl = post.imageDriveFileId ? driveDirectUrl(post.imageDriveFileId) : null;` with `const imageUrl = featuredImageUrl(post);`.

- [ ] **Step 4: Run them plus the existing blog tests.**
Run: `npx jest src/lib/blog`
Expected: PASS (existing GBP / publish / submit tests still green).

- [ ] **Step 5: Commit** (if asked): `feat(blog): Facebook and Instagram connectors`.

---

### Task 9: Switch social back on, prompt, docs

**Files:**
- Modify: `src/lib/blog/constants.ts` (`SOCIAL_ENABLED = true`, update the comment), `scripts/seed-blog-social-skill.ts` (step W8 + a social-copy step), `CLAUDE.md` (Blog & Social section + env block + MCP/Integrations mentions), `docs/superpowers/specs/2026-11-03-shorts-and-meta-social-design.md` (Status → built; note the Page-pick ruling below)
- Test: `src/lib/blog/__tests__/context-channels.test.ts` (or extend the existing `context` test)

**Interfaces:**
- Consumes: `buildRunContext` channel output (`src/lib/blog/context.ts:168`), `validateSocial` rules (`src/lib/blog/validate.ts:162`).

- [ ] **Step 1: Write the failing test.** `run context lists the client's channels with their limits when social is on`: a config with `channels: ["GBP","FACEBOOK"]` → `ctx.channels` equals `[{ channel:"GBP", maxChars:1500 }, { channel:"FACEBOOK", maxChars:3000 }]`.

- [ ] **Step 2: Run it.**
Run: `npx jest src/lib/blog/__tests__/context-channels.test.ts`
Expected: FAIL (channels empty while `SOCIAL_ENABLED` is false).

- [ ] **Step 3: Implement.**
  - Set `SOCIAL_ENABLED = true`.
  - Rewrite seed W8: "Call blog_submit ONCE with doc (not html), social (one text per channel listed in blog_run_context.channels, within maxChars) and notes. …" (rest unchanged).
  - Add a step before W8 with the social rules that `validateSocial` enforces:
    - GBP: no hashtags, links or phone;
    - INSTAGRAM: no links, 3–6 specific hashtags;
    - FACEBOOK: may end with the post link's topic but no URL (the link card carries it), max 6 hashtags;
    - none from the generic list; no AI buzzwords; plain, specific, the client's voice.
  - CLAUDE.md:
    - Blog & Social: the Reel sharing and connector paragraphs; remove "Social is paused".
    - Env block: `META_APP_ID`, `META_APP_SECRET`, `META_GRAPH_VERSION` with the redirect URI.

- [ ] **Step 4: Run the full suite and types.**
Run: `npx jest; npx tsc --noEmit`
Expected: all suites pass; no type errors.

- [ ] **Step 5: Seed the prompt** (shared DB; the user already approved seeding this skill in this session; ask again if in doubt).
Run: `npx tsx scripts/seed-blog-social-skill.ts`
Expected: "Seeded blog_syndication skill + automation".

- [ ] **Step 6: Commit** (if asked): `feat(blog): social posting back on with Facebook and Instagram`.

---

## Plan rulings (decided here, flagged for the user)

- **Page picker lives in Blog settings, not a Tools → Content dialog.** When an account manages several Pages, the callback stores the pending token and redirects with a toast; `MetaConnectRow` shows the Page list. One surface owns the connection. The spec said "a small dialog on Tools → Content"; the cost if wrong is moving one list into a dialog.
- **New shared `src/lib/oauth-state.ts` for Meta only.** YouTube keeps its working state code. Cost if wrong: a later dedupe.
- **The Instagram reconcile polls once per card load** (`timeoutMs: 0`). There's no background poll, matching "no cron".
- **GBP also gets the signed image URL** (spec §Phase 4), with a fallback to the Drive URL when the app isn't on public https (localhost dev).
