# Tools → Video editor (herk-edit-kit + HyperFrames on the sidecar)

Status: design, awaiting approval · 2026-10-19

## Why

The team edits client videos by hand today and the results are basic. We want a general
tool inside MagnetOS where a team member points Claude at footage (a Drive link), picks a
preset, adds their own instructions, and Claude (`claude -p` on the existing sidecar)
edits the video. They then keep asking for changes in plain words until it's right.

It is **not** client-scoped and **not** limited to promo videos. It should expose as much
of [herk-edit-kit](https://github.com/nateherkai/herk-edit-kit) and
[HyperFrames](https://github.com/heygen-com/hyperframes) as is practical.

## Repo overlap and what we use

| | What it is | Use? |
|---|---|---|
| **HyperFrames** (HeyGen, Apache 2.0) | Engine: HTML + GSAP/CSS/Lottie/Three compositions → deterministic MP4 via headless Chrome + FFmpeg. CLI (`init/preview/render/snapshot/lint/add`), block catalog (transitions, captions, charts, maps, shader transitions), `<hyperframes-player>` web component, Studio editor, Lambda renderer, 21 agent skills. | **Yes, as the renderer.** Already installed in the sidecar image and used by `client-video-pack`. |
| **herk-edit-kit** (MIT, minus AIS brand assets) | An editing playbook *on top of* HyperFrames: 15 Claude Code skills (`edit-video`, `cut-silences`, `cut-mistakes`, `video-storytelling`, `hyperframes-video-beats`, `short-form-edit`, `short-form-video`, `make-a-video`, `style-library` with 406 motion cards + 2 scene templates, `motion-showreel`, `website-to-hyperframes`, `gsap`, `hyperframes`, `hyperframes-cli`, `hyperframes-registry`), validators (EDL review, beat sync, preflight). | **Yes, as the skill set.** |
| **Remotion** (React → video) | Same job as HyperFrames with React as the authoring layer; Player, Lambda, paid Editor Starter. | **No.** A duplicate engine means two pipelines and two skill sets for the same output. Its license is free only for companies with ≤ 3 employees, so Magnet Marketing would need a paid company license. Revisit only if we later want a hand-driven drag-and-drop timeline editor. |

herk-edit-kit and HyperFrames don't compete. The kit's skills write HyperFrames
compositions, so using both is a single stack.

## Goals

- A team member can start a video from a **Drive link** (folder or file) plus a
  **preset** plus an optional **prompt**, and get a rendered draft.
- They can **keep asking for changes** in a thread. Each change edits the same project
  (it doesn't start over) and produces a new numbered **version**.
- Every kit workflow is reachable: full edit, cut silences, cut mistakes, storytelling,
  short-form reel, make-a-video from images/clips, style-library motion graphics,
  match-a-reference (showreel), website → video, captions, beats/music sync.
- Finished videos land in **Drive** (next to the source) and can be **downloaded**.
- Admins/managers curate **presets**; the team can add instructions per job and per
  message.

## Non-goals (v1)

- A drag-and-drop timeline editor (no Remotion, no HyperFrames Studio embed in v1).
- Client (CLIENT role) access. Sidecar runs bill to the Max subscription, so this stays
  team-only (same rule as all `CLAUDE_CODE` features).
- Posting anywhere (YouTube, GBP, social). Output stops at Drive + download.
- Paid generation services (Kie.ai, Gemini descriptions) are off by default; see
  "Paid services".
- Direct browser uploads (phase 2; v1 is Drive links).

## Anti-goals (it fails even if it "works" if…)

- The run stops to ask a question nobody can answer, or silently picks something the
  team didn't want. Headless decisions must be stated in the reply.
- A change request rebuilds the video from scratch and loses earlier fixes.
- It blocks blog videos or other sidecar skills for an hour without saying so.
- Agency/AIS brand assets from the kit end up in client videos.
- Large footage is buffered in Railway memory.

## Users and roles

ADMIN / MANAGER / MEMBER can create projects, chat, and download. ADMIN / MANAGER manage
presets. CLIENT: no access (route hidden, actions refuse).

## User flow

1. **Tools → Video editor** (`/tools/video`): a list of video projects (title, preset,
   last version thumbnail, status, owner, updated). The **New video** button opens a dialog:
   - Drive link(s): one or more folder/file URLs.
   - Preset (dropdown), aspect ratio override, target length.
   - Optional client tag. When set, the client's brand colors, Brain context, and
     contact info are added to the prompt. Not required.
   - Optional reference: a YouTube/Drive video to match the style of (motion-showreel), or
     a website URL (website → video).
   - Instructions (free text).
2. MagnetOS validates the links (the agency Google account must be able to read them;
   otherwise it shows "Share this folder with <agency account>"), lists the media files
   (video, image, audio), and shows them as a checklist (all checked by default).
3. **Create** starts run #1. The project page shows:
   - Left: the **thread** (team messages, Claude replies, system notes like "queued, 1
     ahead"), with a composer at the bottom.
   - Right: the **current version**: video player, version picker (v1, v2…), contact
     sheet (frame strip), and buttons: Download, Open in Drive, Render final.
   - Live progress while running: a condensed activity line from the sidecar stream
     ("Transcribing…", "Cutting silences…", "Rendering draft 40%…").
4. The team types changes ("intro shorter", "swap photo 3 for the roof shot", "use the
   glass popout template", "remove the um at 0:42"). Each message starts a run against
   the same project and yields a new draft version.
5. **Render final** runs a final-quality render of the current composition (no creative
   changes), delivers it to Drive, and marks that version FINAL.

## Presets

A preset is a named starting point stored in MagnetOS (`VideoPreset`), edited by
admins/managers on a Presets tab:

- `workflow`: one of `full_edit`, `cut_silences`, `cut_mistakes`, `short_form_edit`
  (long → reels), `short_form_video` / `make_a_video` (from images/clips),
  `motion_graphics` (style-library cards over footage), `showreel_match`,
  `website_to_video`, `captions_only`, `custom`.
- `aspectRatio` (9:16 / 16:9 / 1:1 / 4:5), `targetSeconds`, `quality`.
- `style`: style-library card or scene template id (from the kit's
  `style-library/registry.json`, exposed as a picker), caption style, music on/off
  (music from the sidecar's approved `/music` mount).
- `instructions`: preset-level text sent with every run of a project using it.

Seeded presets: Promo reel 9:16 (photos + clips), Talking-head clean-up 16:9 (silences
+ mistakes + captions), YouTube full edit 16:9, Long video → 3 shorts, Website → promo
video, Match a reference video, Captions only, Custom.

Prompt layering, low to high priority: the process rules (code-owned, below) → preset →
project instructions → the message. The team's text can change creative choices but
never the headless/safety rules.

## Architecture

```
MagnetOS (Railway)                          Sidecar (api.magnetos.io)
───────────────────                          ────────────────────────────────
/tools/video UI ── server actions            POST /run {workspace:"video-editor",
VideoProject/Run/Version (Prisma)              projectId, prompt}
startVideoRun() ── runSidecarPrompt ───────▶   cwd = /opt/herk-edit-kit (kit fork)
  ◀── SSE frames → broadcastRunEvent           video-projects/ → volume /work/video-projects
token routes:                                 claude -p … --dangerously-skip-permissions
  GET  /api/video/runs/[id]/sources/[f]?t= ◀── curl downloads (Drive streamed)
  POST /api/video/runs/[id]/upload-url?t=  ◀── asks for a Drive resumable URL
  POST /api/video/runs/[id]/version?t=     ◀── registers version + meta
                                              ──▶ PUT bytes straight to Google Drive
```

### Sidecar changes (`magnetos-claude-sidecar`)

- **Kit fork in the image.** Fork herk-edit-kit into the agency GitHub org, pin a commit,
  remove the AIS brand assets / example projects, and copy it to `/opt/herk-edit-kit` in
  the Dockerfile (`npm ci`). Install the HyperFrames skills there too
  (`npx hyperframes skills update` or `npx skills add heygen-com/hyperframes`) so both
  skill sets are in `.claude/skills/`.
- **Versions pinned together** (*call*). Pin the `hyperframes` version in the Dockerfile
  (today it's installed unpinned) to the one the kit fork's `package.json` expects, and
  re-test `client-video-pack` with it. The fork is frozen at a commit; upstream bumps
  are manual, followed by one regression render of a sample project. The excluded
  brand assets are the files the kit's LICENSE names as not MIT.
- **Drive access** (*call*). The editor uses the same agency Google OAuth token as
  Photos, which already lists and reads client-shared folders (so in practice it has
  broader-than-`drive.file` scope). The plan's first task confirms the token's scopes;
  if writing into shared folders fails, output falls back to `VIDEO_EDITOR_DRIVE_ROOT`.
- **`MAGNETOS.md` in the fork** (same idea as `client-video-pack/MAGNETOS.md`) holds the
  headless rules:
  - Never ask questions. Where a kit skill wants approval (provider choice, cut review,
    style confirmation, Studio review), decide, proceed, and list each decision under
    "Decisions I made" in the reply.
  - Transcription goes through MagnetOS's faster-whisper (see below). ElevenLabs only if
    `ELEVENLABS_API_KEY` is set and the run says paid services are allowed.
  - No Kie.ai/Gemini unless the run says allowed.
  - Studio review is replaced by `npx hyperframes snapshot` frames + the draft render.
  - Keep `video-projects/<projectId>/JOURNAL.md` up to date: what was done, current
    beat sheet/EDL paths, open issues. It is the memory between runs.
  - Delivery protocol: the upload-url / version calls below. Last line of the reply:
    `OK <one-line summary>` or `ERROR: <reason>`.
- **`/run` accepts `workspace` + `projectId`.** `workspace: "video-editor"` sets
  cwd = `/opt/herk-edit-kit`, joins the existing serial **video queue** (shared with
  `client-video-pack`, one render at a time), and uses `STUDIO_RUN_TIMEOUT_MS`
  (default 60 min). Unknown workspaces fall back to today's behavior.
- **Persistent volume** `./video-work:/work/video-projects`, symlinked as the kit's
  `video-projects/`. Projects idle for 30 days are purged by a daily sweep (finals are
  in Drive; see the composition backup below).
- **Transcription with words.** Add `?words=1` to `transcribe-service` returning
  word-level timestamps (`faster-whisper` `word_timestamps=True`), plus a
  `scripts/transcribe-magnetos.mjs` in the fork that writes the kit's normalized word
  transcript. This replaces the kit's ElevenLabs default (no per-minute cost).

### MagnetOS side

- **Models** (new migration):
  - `VideoProject`: id, title, createdById, clientAccountId?, presetId?, settings Json
    (aspect, length, style, music, allowPaid), instructions, referenceUrl?,
    outputDriveFolderId, status `IDLE|RUNNING|FAILED`, lastRunAt, archivedAt.
  - `VideoSource`: projectId, driveFileId, name, mimeType, sizeBytes, kind
    `VIDEO|IMAGE|AUDIO`, included bool.
  - `VideoMessage`: projectId, role `USER|ASSISTANT|SYSTEM`, content, runId?,
    createdById?, createdAt.
  - `VideoRun`: projectId, kind `EDIT|FINAL`, status `QUEUED|RUNNING|DONE|FAILED`,
    tokenHash, tokenExpiresAt, startedAt, finishedAt, error, summary.
  - `VideoVersion`: projectId, runId, number, kind `DRAFT|FINAL`, driveFileId,
    thumbDriveFileId, contactSheetDriveFileId?, durationSec, width, height, notes,
    decisions (text), createdAt.
  - `VideoPreset`: as above, plus enabled, position.
- **`src/lib/video-editor/`**: `drive-sources.ts` (resolve links → files via
  `extractFolderIdFromUrl` / `listFilesInFolder`, recursive one level), `prompt.ts`
  (pure prompt builder like `blog/video/prompt.ts`: process rules → preset → project →
  thread digest → message, with tokenized URLs), `run.ts` (`startVideoRun`, stale
  detection like `isStale`, failure marking), `deliver.ts` (resumable upload session +
  version registration), `presets.ts` (seed + CRUD).
- **Thread context per run.** Each run is a fresh `claude -p` (no CLI session resume).
  Continuity comes from the project folder (composition, EDL, beat sheet, `JOURNAL.md`)
  plus a digest of the thread: the last ~10 messages verbatim, older ones summarized.
  This survives sidecar restarts.
- **Token routes** (`/api/video/runs/[runId]/…`, hashed token, valid only while the run
  is RUNNING, 90-min TTL):
  - `GET sources/[driveFileId]?t=` streams the Drive file (only files in the project's
    included sources). Images get EXIF stripped like the blog photo route; videos are
    streamed as-is, Range supported.
  - `POST upload-url?t=` `{kind: draft|final|thumb|contact_sheet|backup, filename,
    mimeType, size}` returns a Google Drive **resumable upload URL** in the output folder.
    The sidecar PUTs the bytes straight to Google, so nothing large goes through Railway.
  - `POST version?t=` `{draftFileId, thumbFileId, contactSheetFileId?, durationSec,
    width, height, notes, decisions}` validates (file exists in the output folder,
    ffprobe-like sanity from Drive metadata), creates `VideoVersion`, and posts the
    assistant message.
- **Output folder.** If the first Drive link is a folder the agency account can write to:
  `<that folder>/Edited by MagnetOS/<project title>/`. Otherwise:
  `<VIDEO_EDITOR_DRIVE_ROOT>/<project title>/`. Versions are named
  `<title> v<N> (draft).mp4` / `<title> v<N>.mp4`.
- **Composition backup.** On **every version** (draft or final; *builder-check call*,
  so idle drafts aren't lost to the purge), the sidecar zips the project folder without
  source media and renders, then uploads it as `kind: backup`. If the sidecar
  workdir was purged, the next run re-downloads sources and restores from the latest
  backup.
- **Preview in app.** `GET /api/video/versions/[id]/stream` (team auth) proxies the Drive
  file with Range support for the `<video>` player. Thumbnails/contact sheets go through
  the same proxy.
- **Live progress.** Reuse `broadcastRunEvent` + an SSE route like
  `/api/agents/skills/runs/[runId]/events`, condensed client-side to one activity line
  plus a collapsible log. Same single-instance caveat as the existing run broadcaster.
- **Sidebar.** Tools → Video editor for every team role.
- **Discord** (optional, env `DISCORD_WEBHOOK_VIDEO_EDITOR`): run finished/failed with
  the link. Missing env = no-op.

## Guards and limits

- One active run per project. A new message while running is queued as the next
  turn (shown as "will run after the current one"), not a parallel run.
- The sidecar video queue is shared with blog videos (one Chromium render at a time).
  The UI shows `queued, N ahead` from the sidecar `queued` frame. *Builder-check call:*
  the sidecar emits a new `dequeued` frame when a queued run actually starts, and both
  blog-video and editor stale checks count from that moment, not from job creation.
  Otherwise a blog video waiting behind a long edit is wrongly marked failed after 45
  min (`STALE_MS` in `blog/video/job.ts`).
- Source caps: ≤ 200 files, ≤ 4 GB total, ≤ 2 GB per file, all env-configurable.
  Unsupported types are skipped and listed. *Call:* the plan's first task measures the
  sidecar box (disk / RAM / CPU) and sets caps, timeout and purge window from that.
  Purge also triggers early when the volume passes 80% full (oldest idle first).
- Stale runs (RUNNING > timeout + 10 min) are marked FAILED, the same pattern as `isStale`.
- Requires a public https `NEXT_PUBLIC_APP_URL` (same check as blog videos: localhost
  can't run it).
- **Automations take priority over the editor** (decided). They share the Max
  subscription's usage limit, so:
  - **On/off switch** (`SystemSettings.videoEditorEnabled`, ADMIN only, shown on the
    editor's Settings tab). Off blocks new runs; running ones finish; the page shows
    "Video editor is paused by an admin".
  - **Per-day run cap** (`SystemSettings.videoEditorDailyRunCap`, ADMIN-set, default
    20). Every run counts, edit or final, across all users, per PHT calendar day. At
    the cap, new runs are refused with "Daily limit reached (20/20), resets at
    midnight PHT". The counter is shown in the page header.
  - **Queue priority:** in the sidecar video queue, `client-video-pack` (blog videos)
    jumps ahead of waiting editor runs.
  - Failures that mention the usage limit show "Claude usage limit reached, try
    later".

## Paid services

ElevenLabs (transcription), Kie.ai (generated images/clips), and Gemini (website
descriptions) are **off by default**. A project-level "Allow paid services" toggle
(admin/manager only) passes `allowPaid: true` in the prompt. It only takes effect where
the key exists on the sidecar.

## Phasing

1. **Phase 1:** Drive-link projects, presets, thread + versions, draft/final, Drive
   delivery, download, live progress, word-level transcription, kit fork + HyperFrames
   skills on the sidecar.
2. **Phase 2:** Direct browser uploads (resumable to Drive). `<hyperframes-player>`
   live preview of the composition before rendering, served from the sidecar's project
   folder through a token-protected static route. This makes small text/timing tweaks
   instant instead of re-rendering.
3. **Phase 3:** HyperFrames Studio for hand tweaks, Lambda rendering if the queue
   becomes the bottleneck, paid generation on by default per preset if it proves worth
   it, optionally a drag-and-drop timeline (reconsider Remotion then).

## Left to the builder

- The exact JSON shape of the sidecar's condensed progress lines.
- Thread digest length and summarizer (the System Default LLM or a plain truncation).
- How the style-library registry gets to MagnetOS for the preset picker: a static
  export committed to MagnetOS, or a sidecar `GET /video/styles` endpoint.
- Purge sweep implementation (cron in the sidecar container or host cron).
- Tests: prompt builder (pure), source resolution, token validation, version
  registration, preset CRUD, following existing Jest patterns.
