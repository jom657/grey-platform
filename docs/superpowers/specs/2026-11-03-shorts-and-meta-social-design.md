# Shorts everywhere + Facebook / Instagram connectors (Fooch parity, phases 3b + 4)

**Status:** approved 2026-11-03, built 2026-11-04 (plan `docs/superpowers/plans/2026-11-03-shorts-and-meta-social.md`). Built change: with several Pages, the Page is picked in Blog settings (`MetaConnectRow`), not in a Tools → Content dialog. The user asked for phases 3 and 4 with Shorts first, and skipped the questions, so the scope calls below are mine (marked **My call**).
**Builds on:**
- phase 3, the YouTube upload (`src/lib/youtube/*`, `BlogVideo.youtube*`, `BlogYoutubeUpload`);
- the blog channel connectors (`src/lib/blog/channels/*`, `SocialPost`, `publishBlogTargets`).

## Goal

Make one blog post's 9:16 Q&A Short reach every short-form surface the client owns, and give the blog real Facebook and Instagram posting.

1. **Shorts first (phase 3b).** The Short already goes to YouTube Shorts. The same video also goes to **Facebook Reels** (the client's Page) and **Instagram Reels** (the client's Business or Creator account). Each one is a team click. Nothing goes out on its own.
2. **Social posts (phase 4).** Facebook and Instagram become live `ChannelConnector`s:
   - **Facebook:** a link post on the Page.
   - **Instagram:** a feed photo with a caption, using the featured image.

   Social posting is switched back on (`SOCIAL_ENABLED = true`), so the writer drafts social copy again. GBP keeps working as it does today.

**My call: one Meta connection serves both parts.** A single "Connect Facebook & Instagram" per client gives us the Page and the Instagram account linked to it. Reels need it first, then link and photo posts reuse it.

## Out of scope

- **Other networks:** LinkedIn, X, Pinterest and TikTok stay Manual drafts, copied by hand.
- **Long-form YouTube.** The user put Shorts first.
- **Scheduled publishing, cadence uploads and auto-retries.** For Reels, Meta's own docs disagree on whether scheduling works.
- **After posting:** comments, insights and editing or deleting posts. These are done in Meta Business Suite.
- **Ownership:** clients connecting their own accounts. The team does it.
- **Other videos:** Reels from anything other than the blog post's adopted Short.
- **Stories and carousels.**

## Meta constraints (drive the design)

1. **App and access level.**
   - We need one Meta app (Business type) with these permissions: `pages_show_list`, `pages_read_engagement`, `pages_manage_posts`, `business_management`, `instagram_basic`, `instagram_content_publish`.
   - Standard access covers people who hold a role on the app. So if every team member who clicks **Connect** is added as an app tester or developer, and also has a role on the client's Page or Business Manager, no App Review is needed for an internal tool.
   - **Verify on day one with one real client.** If it fails, we submit App Review (free, but takes days to weeks with a screencast). That doesn't block the build.
2. **Tokens.**
   - A long-lived user token (60 days), exchanged for a **Page token**, gives a Page token that doesn't expire. It stops working only when the person changes their password, loses their Page role, or removes the app.
   - We store the Page token encrypted.
   - Errors 190 and 102 (an expired or revoked token) mark the connection "Reconnect Facebook".
3. **Instagram needs a public URL.** IG pulls `video_url` and `image_url` itself, so our files must be reachable over https.
   - **My call:** a short-lived signed MagnetOS route that streams the file from Drive, with a token valid for 1 hour.
   - Facebook Reels use the same URL through the `file_url` upload header, so no big file passes through Railway twice.
   - Localhost can't do this (it needs a public https `NEXT_PUBLIC_APP_URL`, same as the video editor).
4. **Rate limits.** Facebook Reels: 30 per Page per rolling 24 h. Instagram: 100 API posts per account per rolling 24 h, Reels included. Both are far above our volume. The friendly message maps from error 4, 17, 32 or 613 → "Meta's posting limit is reached. Try again tomorrow."
5. **Instagram Reels process asynchronously.** We create a container, wait until it reports `status_code = FINISHED`, then call `media_publish`.
6. **Instagram captions can't hold clickable links**, so the post URL is never put in an Instagram caption.

## Connecting Facebook & Instagram

- **Where:** Blog settings sheet, as a new row under **Connect YouTube**. It uses the same pattern as `YoutubeConnectRow`: ADMIN/MANAGER only, a disabled state when the env vars aren't set, and **Reconnect** and **Disconnect** buttons.
- **Routes:**
  - `GET /api/integrations/meta/connect?clientAccountId=…` sends the user to the Facebook Login dialog. State is HMAC-signed, the same as YouTube's (`signState` / `verifyState`, either extracted to a shared helper or copied with a different purpose prefix).
  - `GET /api/integrations/meta/oauth/callback` does three things:
    - exchanges the code for a user token, then for a long-lived user token;
    - calls `GET /me/accounts?fields=id,name,access_token,picture,instagram_business_account{id,username,profile_picture_url}`;
    - **one Page:** saves it straight away; **several Pages:** stores the encrypted long-lived user token on a pending row and redirects to Tools → Content with `?meta=pick`, where a small dialog lists the Pages (name, picture, linked IG handle); picking one saves it.
  - Redirect codes go through a fixed map, the same as `connect-messages.ts`.
- **Storage:** a new model `MetaConnection`, one per client:
  - `clientAccountId` (unique, cascade on delete)
  - `pageId?`, `pageName?`, `pagePicture?`, `pageTokenEnc?` (null while a Page is still being picked)
  - `igUserId?`, `igUsername?` (null when the Page has no linked Instagram professional account; Instagram buttons then say "Link an Instagram professional account to this Page in Meta Business Suite, then Reconnect")
  - `userTokenEnc?`, kept only while a Page is pending; cleared once one is picked
  - `connectedById`, `connectedAt`, `lastError?`, `updatedAt`
- **Disconnect:** calls `DELETE /me/permissions` on a best-effort basis (this revokes the app for that user, which only matters if the same person reconnects), then deletes the row.

## Phase 3b: Share the Short to Reels

- **Where:** the post panel → Video card. The existing YouTube block becomes a **Share Short** list with three rows: YouTube (unchanged), Facebook Reel and Instagram Reel. Each row shows its own state and button, using the same state table as the YouTube design (no connection / broken / waiting for WordPress / ready / sharing / shared / failed).
- **Gate:** the same as YouTube.
  - The video must be READY with a `driveFileId`.
  - The post must be live on WordPress, or the client must have no WordPress set up.
  - The client must have a connection, and for Instagram also an `igUserId`.
  - The video must not already be shared to that channel.
- **Approval:** each click is the approval. Clicking opens a confirm popover showing the account name and a caption preview. Every team role can share (`rejectIfClient`).
- **Storage:** a new model `BlogVideoShare`.
  - Fields: `blogVideoId` (cascade on delete), `channel` (`FACEBOOK` | `INSTAGRAM`), `status` (`SHARING` | `PROCESSING` | `SHARED` | `FAILED`), `externalId?`, `containerId?` (IG), `url?`, `error?`, `claimedAt?`, `sharedAt?`, `sharedById?`.
  - Unique on `(blogVideoId, channel)`.
  - YouTube keeps its own fields on `BlogVideo`, untouched.
  - `adoptVersion` deletes the shares when a new video is adopted (the same way it clears the youtube fields today).
- **Claim:** an atomic `updateMany`/`upsert` on null or FAILED moves the row to SHARING. A row left in SHARING for more than 30 minutes counts as failed.
- **Facebook Reel** (`src/lib/meta/reels.ts`):
  1. `POST /{page-id}/video_reels upload_phase=start` returns `video_id`.
  2. `POST rupload.facebook.com/video-upload/{ver}/{video_id}` with the header `file_url: <signed MagnetOS URL>`.
  3. `POST /{page-id}/video_reels upload_phase=finish video_state=PUBLISHED description=…`.
  4. Then set `SHARED` and `url = https://www.facebook.com/reel/{video_id}`.
- **Instagram Reel** (`src/lib/meta/instagram.ts`):
  1. `POST /{ig-id}/media media_type=REELS video_url=<signed> caption=… share_to_feed=true` returns a container id, which is saved.
  2. Poll `GET /{container}?fields=status_code` every 5 s for up to 2 minutes.
  3. `FINISHED` → `POST /{ig-id}/media_publish creation_id=…` → read `permalink` → `SHARED`.
  4. Still `IN_PROGRESS` → `PROCESSING`, and the card says "Instagram is still processing". The next time the card loads, `reconcileInstagramShares` checks again and publishes, a pattern borrowed from `reconcileSending`. **My call:** no cron.
  5. `ERROR` or `EXPIRED` → `FAILED` with Meta's message.
- **Captions** come from a pure helper `buildReelCaptions(...)` (`src/lib/meta/captions.ts`, unit-tested). It reuses the inputs `buildMetaFor` already gathers: caption, business name, phone, city and state, post URL, maps link, hashtags.
  - **Facebook:** caption + NAP + `Read the full guide: <wpUrl>` + `Find us on Google: <mapsUri>` + up to 5 hashtags. Capped at 2,000 characters.
  - **Instagram:** caption + NAP + "Full guide on our website" (no URL) + up to 5 hashtags. Capped at 2,200 characters. No `#Shorts`, and the `BANNED_HASHTAGS` list still applies.
  - Dashes and `<` `>` are stripped, the same as YouTube.
- **Discord:** one line per share on `DISCORD_WEBHOOK_BLOG_SYNDICATION`.

## Phase 4: Facebook and Instagram posts as connectors

- **`src/lib/blog/channels/facebook.ts`:**
  - `isConnected` = a connection with a `pageTokenEnc` and no `lastError`.
  - `publish` = `POST /{page-id}/feed message=text link=<wpUrl>`. Facebook builds the link preview card from the post's OG tags.
  - With no link (no WordPress): `POST /{page-id}/photos url=<signed featured image> message=text`. If there's no image either, a text-only feed post.
  - Returns `{ externalId: post id, url: https://www.facebook.com/{post id} }`.
- **`src/lib/blog/channels/instagram.ts`:**
  - `isConnected` also needs `igUserId`.
  - `publish` = an image container (`image_url=<signed JPEG of the featured image>`, `caption=text`) → wait for FINISHED (images are usually instant; same 2-minute poll) → `media_publish` → `permalink`.
  - **Instagram needs an image.** With no featured image it throws "Instagram needs a featured image", so the row is FAILED and can be retried after an image is added.
- **Register:** add both in `channels/index.ts` and in `CONNECTED_CHANNELS`.
- **Featured image URL:** `publishBlogTargets` stops passing `driveDirectUrl` to connectors and passes the signed MagnetOS image URL instead. That URL serves a JPEG with all metadata stripped, ≤ 1440 px wide, aspect clamped to IG's 4:5 to 1.91:1 by padding (sharp). GBP gets the same URL, which also fixes Drive's flaky direct links.
- **`SOCIAL_ENABLED = true`.**
  - The writer drafts the social texts again for the client's chosen `channels` (default `[GBP]` is unchanged), and the social tab returns in the post panel.
  - The team adds Facebook or Instagram per client in Blog settings → channels.
  - Re-run `scripts/seed-blog-social-skill.ts` only if the prompt needs a social-copy tweak (check it during the build).
  - **My call:** social posts follow the client's existing `autoPublish` switch (default off). So, unlike Reels, a client set to auto-publish gets Facebook and Instagram posts automatically, which matches how GBP already behaves. Flip this if you want social posts click-only too.
- **Errors:** they map to friendly text in one place (`src/lib/meta/errors.ts`):
  - 190 / 102 → mark the connection "Reconnect Facebook";
  - 4 / 17 / 32 / 613 → the limit message above;
  - 10 / 200-299 → "MagnetOS lost permission to post on this Page. Reconnect Facebook";
  - anything else → Meta's `error.message`.

## Signed media route

`GET /api/blog/public-media/[token]` streams one file:
- the `video` of a `BlogVideo`, as MP4 with Range support;
- the featured `image` of a `BlogPost`, as a JPEG, processed as above.

**The token:** HMAC (`AUTH_SECRET`) over `{kind, id, exp}`, valid for 1 hour, made in `src/lib/meta/public-media.ts`. The route only serves the one file the token names. Nothing else can be reached through it.

## Env

```env
META_APP_ID="..."
META_APP_SECRET="..."      # also used for appsecret_proof on every Graph call
META_GRAPH_VERSION="v24.0" # optional; pinned default in code
```

When these are unset, Connect is disabled with "Facebook isn't set up yet". The redirect URI is `${NEXT_PUBLIC_APP_URL}/api/integrations/meta/oauth/callback`.

## Tests

- `captions.test.ts`: Facebook and Instagram text order, no URL in the Instagram caption, hashtag cap and ban list, dash and `<>` stripping, length caps.
- `public-media.test.ts`: sign and verify, expiry, tampering, a kind/id mismatch.
- `reels.test.ts` (fetch mocked): the start / rupload `file_url` / finish sequence; a claim race (the second call is refused); 190 → connection broken; 613 → the limit message.
- `instagram.test.ts`: container → FINISHED → publish; IN_PROGRESS → PROCESSING, then reconcile → SHARED; ERROR → FAILED; the image connector needs an image.
- `facebook.test.ts`: a link post, the photo fallback, text only.
- `meta-oauth` tests: state, the single-Page save, the multi-Page pending + pick, Disconnect.
- Action tests: CLIENT rejected, no connection, no IG account, the waiting-for-WordPress gate.

## Rollout

1. Create the Meta app (Business type), add the Facebook Login for Business + Instagram products, and set the redirect URI and env vars. Add each team member who'll connect clients as a tester or developer.
2. `npx prisma migrate deploy` (additive: `MetaConnection`, `BlogVideoShare`).
3. Connect one pilot client, share one Reel to Facebook and Instagram, and publish one blog post to Facebook and Instagram. If Meta refuses for lack of access, submit App Review for `pages_manage_posts` and `instagram_content_publish`.

## Open questions (don't block the build)

1. Do the people who'll click Connect have a role on each client's Page, either directly or through the agency's Business Manager? Standard access depends on it.
2. Should Facebook and Instagram posts follow auto-publish (my call above), or always wait for a click like Reels?
