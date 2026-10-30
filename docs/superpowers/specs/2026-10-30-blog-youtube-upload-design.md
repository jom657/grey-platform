# Blog Short → YouTube upload (Fooch parity, phase 3)

**Status:** design approved in chat 2026-10-30. Phase 2 (podcast) skipped for now.
**Builds on:** Blog Q&A video (`BlogVideo`, `src/lib/blog/qa-video.ts`, `BlogVideoCard`) and phase 1 local posts (`src/lib/blog/template/map.ts`).

## Goal

The team uploads the blog post's 9:16 Q&A Short to the **client's own YouTube channel** with one click, after approving it. YouTube Shorts are a free extra surface for the client's name, phone and a link back to the post (the Fooch pattern). Nothing uploads automatically.

## Out of scope

- Long-form narrated videos (Shorts only for now).
- Automatic uploads, scheduled uploads, or uploads on a cadence.
- Uploading videos made anywhere other than a blog post's Video card.
- Clients connecting their own channel (the team does it for now).
- Editing or deleting a video on YouTube after upload (done in YouTube Studio).
- Playlists, captions/subtitle files, custom thumbnails (Shorts don't use them).

## Google constraints (drive the design)

1. **Audit / forced private.** Videos uploaded through `videos.insert` from an **unverified API project created after 2020-07-28 are locked to private**, whatever `privacyStatus` says, until the project passes YouTube's API compliance audit (free, days to weeks). The build ships regardless; going live needs either an older Google Cloud project or a passed audit. The upload reads back the stored `privacyStatus` and, when we asked for public and got private, says so on the card ("YouTube kept this private: the Google Cloud project needs YouTube's API audit").
2. **Quota.** An upload costs ~1,600 units of the default 10,000/day, so ~6 uploads/day across all clients until a quota increase is granted (free form). A `quotaExceeded` 403 becomes "YouTube's daily upload limit is used up. Try again tomorrow." and the row returns to "not uploaded".
3. **Brand channels.** A client's channel is usually a Brand Account. Google's consent screen asks the signer which channel to use; the refresh token is bound to that channel. We read it back with `channels.list?mine=true` and show its name so the team can confirm.

## Connecting a channel

- **Where:** Blog settings sheet → existing "YouTube channel" field gets a **Connect YouTube** button (ADMIN/MANAGER, same as the rest of Blog settings). Once connected it shows the channel name + thumbnail, **Disconnect**, and a warning when the connected channel id differs from the channel in the "YouTube channel" field (that field still drives embeds; we don't overwrite it).
- **OAuth:** a separate Google OAuth web client for YouTube (`GOOGLE_YOUTUBE_CLIENT_ID` / `GOOGLE_YOUTUBE_CLIENT_SECRET`), so the audit covers one small app. Scopes: `youtube.upload` + `youtube.readonly` (readonly is needed to read back which channel was picked; nothing else). `access_type=offline`, `prompt=consent` (always get a refresh token).
- **Routes:** `GET /api/integrations/youtube/connect?clientAccountId=…` (auth'd, ADMIN/MANAGER) redirects to Google with a `state` = HMAC-signed `{clientAccountId, userId, nonce, exp 10 min}` (signed with `AUTH_SECRET`). `GET /api/integrations/youtube/oauth/callback` verifies state + the caller's session, exchanges the code, calls `channels.list?part=snippet&mine=true`, upserts the connection, then redirects back to Tools → Content with `?youtube=connected|error&code=…` (a fixed code mapped to fixed text in `connect-messages.ts`, never free text from the link).
- **Storage:** new model `YoutubeConnection` (one per client):
  - `clientAccountId` (unique, FK, cascade), `channelId`, `channelTitle`, `channelThumb?`, `channelHandle?` (for the mismatch check)
  - `refreshTokenEnc` (AES-256-GCM via `encryptKey` / `decryptKey`, same as HighLevel tokens)
  - `connectedById`, `connectedAt`, `lastError?`, `updatedAt`
  - Access tokens are minted per upload and cached in memory per connection (5-minute buffer, like `gbp/oauth.ts`). `invalid_grant` on refresh → `lastError = "Reconnect YouTube"`, card + settings show **Reconnect**.
- **Disconnect** revokes the token at `oauth2.googleapis.com/revoke` (best effort) and deletes the row.

## Approving and uploading

- **Where:** post panel → Video card (`BlogVideoCard`), shown once the post has an adopted video (`BlogVideo.status = READY` with a `driveFileId`).
- **Button:** **Upload to YouTube** (every team role, `rejectIfClient`). Clicking it is the approval; a small confirm popover shows the channel name, title and description preview before sending.
- **When it's enabled:**
  - client has a `YoutubeConnection` without `lastError`, else the button reads "Connect YouTube in Blog settings";
  - post is live on WordPress (`wpUrl` set) so the description links to it, **or** the client has no WordPress configured (then no post link);
  - not already uploaded (then the card shows the YouTube link instead).
- **Flow** (`src/lib/youtube/upload.ts`, action `uploadBlogVideoToYoutube(postId)` in `src/actions/blog-youtube.ts`):
  1. Claim atomically: `updateMany` on `BlogVideo` where `youtubeStatus` is null or `FAILED` → `UPLOADING` (count 0 → "already uploading/uploaded"). A row stuck `UPLOADING` > 30 min is treated as failed.
  2. Build metadata (below), mint an access token.
  3. Open a **resumable upload** (`POST upload/youtube/v3/videos?uploadType=resumable&part=snippet,status`), then stream the MP4 from Drive (`files.get alt=media`) into the session URL. Shorts are small (well under 100 MB), so one PUT is fine; the server action runs it awaited (a few seconds to a minute).
  4. Save `youtubeVideoId`, `youtubeUrl` (`https://youtube.com/shorts/<id>`), `youtubePrivacy` (as returned), `youtubeUploadedAt`, `youtubeStatus = UPLOADED`. Error → `FAILED` + `youtubeError` (friendly text), button returns as **Try again**.
  5. A short Discord line on the existing `DISCORD_WEBHOOK_BLOG_SYNDICATION` channel (no-op when unset).
- **Fields on `BlogVideo`** (additive migration): `youtubeStatus String?` (UPLOADING | UPLOADED | FAILED), `youtubeVideoId String?`, `youtubeUrl String?`, `youtubePrivacy String?`, `youtubeError String? @db.Text`, `youtubeClaimedAt DateTime?` (for the 30-min stale check), `youtubeUploadedAt DateTime?`, `youtubeUploadedById String?`.
- **Never auto-retries.** No cron, no queue.

## Title and description

Built by a pure helper `buildYoutubeMeta(...)` (`src/lib/youtube/meta.ts`, unit-tested):

- **Title:** `BlogVideo.title` (already linted by the Short pipeline), else the post title; trimmed to fit 100 chars including ` #Shorts`.
- **Description** (≤ 5,000 chars, plain text, no `<` `>`, which YouTube rejects):
  1. `BlogVideo.caption` (or the post's meta description).
  2. Blank line, then NAP: business name, phone (Client Brain / `ClientAccount` phone), city + state when known.
  3. `Read the full guide: <wpUrl>` when live on WordPress.
  4. `Find us on Google: <mapsUri>` from the client's linked GBP location (reuses `localMapFor` from phase 1); omitted when there's none.
  5. Hashtags: `BlogVideo.hashtags` (max 3 shown above the title by YouTube; we cap at 5) + `#Shorts` if not present.
- **Status:** `privacyStatus: "public"`, `selfDeclaredMadeForKids: false`, `embeddable: true`. **Category:** 26 (Howto & Style). `defaultLanguage: "en"`.
- Dashes are stripped (house style, same `us-english` / dash rules as the blog).

## UI states on the Video card

| State | Shows |
|---|---|
| No connection | muted line "Connect YouTube in Blog settings to upload" (link opens the sheet for ADMIN/MANAGER) |
| Connection broken | amber "Reconnect YouTube" |
| Waiting for WordPress | button disabled, "Publish the post first so the description can link to it" |
| Ready | **Upload to YouTube** → confirm popover |
| Uploading | spinner, "Uploading to <channel>…" |
| Uploaded | YouTube icon + link, "Uploaded <date> to <channel>"; amber note when `youtubePrivacy = private` (audit) |
| Failed | rose error text + **Try again** |

Both light and dark mode, existing chip/tone patterns (`docs/ui-patterns.md`).

## Env

```env
GOOGLE_YOUTUBE_CLIENT_ID="..."      # OAuth web client; redirect URI ${NEXT_PUBLIC_APP_URL}/api/integrations/youtube/oauth/callback
GOOGLE_YOUTUBE_CLIENT_SECRET="..."
```
Unset → Connect button disabled with "YouTube isn't set up yet" (no crash). `YOUTUBE_API_KEY` stays as is for listing uploads.

## Tests

- `meta.test.ts`: title trimming with `#Shorts`, description order, missing phone / wpUrl / maps link, hashtag cap, `<>` and dash stripping, 5,000-char cap.
- `oauth-state.test.ts`: sign/verify, expiry, tampering.
- `upload.test.ts` (fetch mocked): claim race (second call refused), resumable session + PUT, quota 403 → friendly error + FAILED, `invalid_grant` → connection `lastError`, private-readback note.
- Action tests: CLIENT rejected, no connection, waiting-for-WordPress gate.

## Rollout

1. Create (or reuse a pre-2020) Google Cloud project, enable YouTube Data API v3, add the OAuth client + redirect URI, set the env vars.
2. Apply for the YouTube API audit if the project is new (uploads stay private until it passes) and request a quota increase.
3. `npx prisma migrate deploy` for the additive migration.

## Open question

Does the agency have a Google Cloud project created before 2020-07-28, or one that passed YouTube's audit? Doesn't block the build; decides whether uploads are public on day one.
