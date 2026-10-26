# Blog post → Q&A video (video editor from the post) — design

Date: 2026-10-25. Status: draft for review.

## Why

Today, to make a Q&A short for a blog post the team opens **Tools → Video editor**, creates a
project, picks the "Blog → Q&A short" preset and pastes the post link. The post panel also has its
own **Video** card (client-video-pack skill) that makes a photo short with no way to ask for
changes. The team wants the video made **from the post itself**, with the video editor's better
output (chat revisions, Drive search, free voiceover), and to see the result **both on the post and
in the video editor**.

## Decisions (from the user)

- Team only. Clients never see or start it.
- Starts **only when someone clicks** a button on the post. Never automatic (not on approve).
- Only for posts **not yet on WordPress**. For live posts the team uses the Video editor page as
  today; the button is not shown once `wpPostId` is set.
- The video is visible in **both** places: the post (row + side panel) and the video editor's
  Projects list.

## Decisions (mine, approved in chat as a direction)

- **Replace** the post panel's existing Video card (`BlogVideoCard`, client-video-pack) with one
  card powered by the video editor. One video engine to maintain.
- Keep what the old card did well: the final video goes to the client's Drive
  `Media/Edited Videos/` (+ `Thumbnails/`) and is embedded in the post when it's published to
  WordPress (existing `uploadBlogVideo` path in `src/lib/blog/publish.ts`, before the 2nd section).

## How it works

1. **Make Q&A video** (post side panel's Video card; the tracker/results row shows a small video
   status badge that opens the panel). Visible when: team user, post has a client, not on WordPress.
2. MagnetOS creates a `VideoProject` the same way `createVideoProject`
   (`src/actions/video-editor.ts`) does, with no form:
   - preset "Blog → Q&A short" (looked up by name; error "The Blog → Q&A short preset is missing"
     if an admin deleted it);
   - client = the post's client (so `clientDriveFolderId` is set and the agent can search their
     Drive; the existing ≥ 3-photos rule is dropped);
   - title = the post title (trimmed to 100);
   - new field `VideoProject.blogPostId` (nullable, unique) links it to the post;
   - then starts the first run (`submitTurn` with the preset's instructions / a short "Make the
     Q&A short for this post" message).
3. **Reference = the post itself.** The post isn't on WordPress, so there's no URL. When a project
   has `blogPostId`, the prompt's REFERENCE section is built from that `BlogPost` directly (title,
   text from `html`, image URLs) instead of `readReferencePage(url)`. Same section shape as the
   existing `via: "blog-post"` path in `src/lib/video-editor/reference.ts`.
4. **On the post card:** run progress (same `useRunProgress` / events route as the editor), the
   latest version with a player (`/api/video/versions/[id]/stream`), and **Open in video editor**
   (→ the project page) to ask for changes in the thread. Changes made there show on the card
   because it reads the project's latest version.
5. **In the video editor:** the project is a normal project in the Projects list, with a small
   "Blog post" label + the client name, and a link back to the post.
6. **Use this version** (on the post card, and on a version in the editor's VersionPanel when the
   project has `blogPostId`): if the version is a DRAFT, it first runs a FINAL render
   (`startRun(projectId, "FINAL", …)`); when the FINAL version is registered, MagnetOS:
   - copies the MP4 + thumbnail to the client's `Media/Edited Videos/<Topic> - <Client>.mp4`
     (+ `Thumbnails/`) with the existing `uploadReplace` (same name rule as today, so the link stays
     the same if they redo it);
   - fills the post's `BlogVideo` row (status READY, `driveFileId`, `thumbDriveFileId`, `driveUrl`,
     new `videoVersionId`) so the existing publish step embeds it unchanged.
   Only one version is "the post's video" at a time; choosing another replaces it.
7. Post rejected / deleted: the video project stays in the editor (it's the team's work); the link
   just goes null.

## Settled after review (my calls, marked so the user can check them)

- **Only an explicit "Use this version" adopts a video.** A FINAL rendered from the editor without
  that click does not become the post's video. The click stores the FINAL run's id on the post's
  `BlogVideo` (new nullable `BlogVideo.pendingRunId`); when `registerVersion` / `finishRun` sees a
  FINAL version from that run, it delivers it (Drive copy + fill the row) and clears the field.
  If the clicked version is already FINAL, it's delivered at once with no run.
- **Only the project's latest version shows "Use this version".** A FINAL run renders the current
  composition, so offering it on an older draft would deliver something else. No rollback.
- **Locked once the post is on WordPress.** "Use this version" is hidden in both places when
  `wpPostId` is set (matches "live posts use the Video editor page"). Every adopt clears
  `wpMediaId` / `wpUrl` / `posterWpUrl` on the row so a stale upload from a failed publish is
  never embedded.
- **No client Drive folder: still allowed.** The post text (and the post's photos, below) are
  enough for a Q&A short with a voiceover. `createVideoProject`'s "pick a file or a client" check
  is skipped when the project comes from a post.
- **The post's photos become sources.** `BlogPost.html` holds `[media:N]` markers, not images, so
  the reference has text only. The post's photos (`BlogPost.media` photo items' Drive ids +
  `imageDriveFileId` when it's a Drive photo) are added as `VideoSource` rows at creation; graphics
  and AI images are left out.
- **Prompt change, not just a reader.** `launchRun` (run.ts) and `buildEditorPrompt` (prompt.ts)
  only add REFERENCE when `referenceUrl` is set; both learn to use `blogPostId` too
  (`readBlogPostReference(postId)` returning the same `ReferencePage`, `via: "blog-post"`).
- **`BlogVideo` row:** upserted on adopt with `clientAccountId` from the post, `photoIds: []`,
  `title` = post title (used for the WordPress alt text and the `<Topic> - <Client>.mp4` name),
  `template: "video-editor"`, caption/hashtags null.
- Every `BlogPost` has a client (`clientAccountId` is required), so there's no "no client" case.

## Old Video card

- `startBlogVideo` / client-video-pack is no longer started from the UI. Existing `BlogVideo` rows
  made by it keep working (they still embed at publish and still show on the card as "made with the
  old video maker").
- The client-video-pack routes and sidecar skill stay in place for now (no deletion in this change).

## Limits and guards (unchanged, reused)

- Video editor switch (`videoEditorEnabled`) and daily run cap apply; the card shows the editor's
  own error when they block.
- Needs a public https `NEXT_PUBLIC_APP_URL` (localhost can't run it), as both features do today.
- One video project per post (`blogPostId` unique). Clicking again while one exists opens it.

## Non-goals

- Starting automatically on approve.
- Adding a video to a post already on WordPress.
- Posting the video to GBP / YouTube / social.
- Client-visible video, client approval of the video.
- Removing client-video-pack code.

## Left to the builder

- Exact card layout (match the current `BlogVideoCard` and editor `VersionPanel` styling; verify
  light + dark).
- Whether the YouTube title/caption the old card produced can be filled from the version's notes;
  if there's nothing, the "Copy YouTube description" button is hidden for editor videos.
- Migration (additive: `VideoProject.blogPostId`, `BlogVideo.videoVersionId`, both nullable).
