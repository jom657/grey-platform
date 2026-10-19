# Video Editor Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build Tools → Video editor: team members point Claude (`claude -p` on the sidecar, herk-edit-kit + HyperFrames skills) at Drive footage with a preset + instructions, then refine the video by chatting. Each turn produces a new version delivered to Drive.

**Architecture:** MagnetOS stores projects, sources, thread, runs and versions (Prisma). It starts each turn as one `runSidecarPrompt` call with `workspace: "video-editor"`. The sidecar runs the CLI in a pinned herk-edit-kit fork whose `video-projects/` sits on a persistent volume. The agent downloads sources through token-scoped MagnetOS routes, PUTs renders straight to Google Drive via resumable upload URLs that MagnetOS issues, then registers the version. Admins control an on/off switch and a daily run cap; blog videos jump ahead of editor runs in the sidecar's video queue.

**Tech Stack:** Next.js 16 App Router, Prisma 7, Jest (MagnetOS); Fastify + Vitest (sidecar, `D:\Magnet Marketing\magnetos\claude-sidecar`); FastAPI + faster-whisper (transcribe-service); HyperFrames CLI; Google Drive v3 REST.

**Spec:** `docs/superpowers/specs/2026-10-19-video-editor-design.md`

## Global Constraints

- Team only: ADMIN / MANAGER / MEMBER use the editor; CLIENT gets no route, no action, no API (`rejectIfClient()`).
- Presets: ADMIN / MANAGER edit. On/off switch + daily cap: ADMIN only.
- `SystemSettings.videoEditorEnabled` default `true`; `SystemSettings.videoEditorDailyRunCap` default `20`; the count covers every run (EDIT or FINAL), all users, per PHT calendar day (UTC+8).
- Exact copy: `"Video editor is paused by an admin"`, `"Daily limit reached (${used}/${cap}), resets at midnight PHT"`, `"Claude usage limit reached, try later"`, `"Share this folder with ${GMAIL_USER_EMAIL}"`.
- Source caps (env-overridable): `VIDEO_EDITOR_MAX_FILES=200`, `VIDEO_EDITOR_MAX_TOTAL_BYTES=4294967296`, `VIDEO_EDITOR_MAX_FILE_BYTES=2147483648`.
- Run token: sha256-hashed, valid only while the run is `RUNNING`, TTL 90 min, extended to now+90 min on the `dequeued` frame.
- Sidecar editor timeout `STUDIO_RUN_TIMEOUT_MS` default `3_600_000`; MagnetOS stale = RUNNING longer than timeout + 10 min since `renderStartedAt`.
- Output folder: `<first linked folder>/Edited by MagnetOS/<project title>/`, falling back to `VIDEO_EDITOR_DRIVE_ROOT/<project title>/`. File names: `<title> v<N> (draft).mp4`, `<title> v<N>.mp4`, `<title> v<N>.jpg`, `<title> v<N> sheet.jpg`, `<title> v<N> backup.zip`.
- Paid services (ElevenLabs, Kie.ai, Gemini) only when `VideoProject.allowPaid` is true, and that toggle is ADMIN / MANAGER only.
- Prompt layering, low → high: process rules → preset → project instructions → message. Team text never overrides process rules.
- Requires public https `NEXT_PUBLIC_APP_URL`; reuse the existing localhost refusal copy from `src/lib/blog/video/job.ts` `appUrl()`.
- No Remotion. No large buffers on Railway: video bytes go sidecar → Google directly; source videos are streamed, never buffered.
- Migrations are additive only (dev and prod share one DB).
- Commit only after the user has OK'd commits for this execution. Never push.

## Review Focus

1. **A Drive link the agency account can't read** → the New video dialog shows `"Share this folder with …"`, and no project is created. (Test in Task 7.)
2. **The sidecar restarts mid-run** → the run goes stale → FAILED with a readable error, the project returns to IDLE, and the next message runs normally. (Test in Task 9.)
3. **A message sent while a run is active** → it's stored as pending and runs after the current one, never in parallel. Several pending messages run as one turn. (Test in Task 9.)
4. **A token reused after its run finished, or a version registered with a file outside the output folder** → 403 / 400, and nothing is written. (Test in Task 10.)
5. **A folder with unsupported files or files over the caps** → those files are skipped and listed with a reason, and the rest still work. (Test in Task 7.)

---

## Part A — Sidecar (`D:\Magnet Marketing\magnetos\claude-sidecar`)

### Task 1: Preflight — box capacity and Drive scope

No code. Record the results at the bottom of the spec under a new `## Measured (2026-10-19)` heading.

- [ ] **Step 1:** On the sidecar host (ask the user for SSH if you don't have it), run `df -h /`, `free -g`, `nproc`, and `docker system df`. Record the numbers.
- [ ] **Step 2:** If free disk is < 60 GB, lower the caps in the spec + Global Constraints (`VIDEO_EDITOR_MAX_TOTAL_BYTES` = free/15) and the purge window (30 → 14 days). If RAM < 8 GB, set `STUDIO_RUN_TIMEOUT_MS` = 5_400_000 and keep `--workers 2` in the kit renders.
- [ ] **Step 3:** Check the agency Google token's scopes: mint an access token with `getDriveAccessToken()` (a one-off script using `@next/env` `loadEnvConfig`, the same pattern as the magnet introspection scripts), then `GET https://oauth2.googleapis.com/tokeninfo?access_token=…`. Record `scope`. If it is only `drive.file`, stop and tell the user. Phase 1 needs `drive` (or `drive.readonly` + a writable `VIDEO_EDITOR_DRIVE_ROOT`).

### Task 2: Priority video queue, `dequeued` frame, editor workspace

**Files:**
- Modify: `src/limits.ts`, `src/server.ts`
- Test: `test/limits.test.ts`, `test/run-route.test.ts`

**Interfaces:**
- Produces: `/run` body `{ runId, skillName, prompt, workspace?: "video-editor", projectId?: string }`. New frames: `{ type: "dequeued", runId }`, sent for every video-queue run the moment it starts, even with no wait. Existing `{ type: "queued", runId, ahead }` stays as is.
- Produces: `VIDEO_SKILLS` includes `"video-editor"`; `timeoutFor("video-editor")` → `Number(env.STUDIO_RUN_TIMEOUT_MS ?? 3_600_000)`; `cwdFor(workspace: string | undefined, env): string` → `env.VIDEO_EDITOR_DIR ?? "/opt/herk-edit-kit"` for `"video-editor"`, otherwise `env.SKILLS_REPO_DIR ?? process.cwd()`.
- Produces: `createPriorityQueue()` → `{ waiting: number; run<T>(fn: () => Promise<T>, priority: number, onStart?: () => void): Promise<T> }`. Lower priority number runs first; FIFO within the same priority; never preempts a running job. Priority `0` = `client-video-pack`, `1` = `video-editor`.

- [ ] **Step 1: Write failing tests** in `test/limits.test.ts`:
  - `timeoutFor('video-editor', {})` is `3_600_000`; `timeoutFor('video-editor', { STUDIO_RUN_TIMEOUT_MS: '5400000' })` is `5_400_000`.
  - `cwdFor('video-editor', {})` is `'/opt/herk-edit-kit'`; `cwdFor(undefined, { SKILLS_REPO_DIR: '/app' })` is `'/app'`.
  - `createPriorityQueue`: while job A (priority 1) runs, enqueue B (priority 1) then C (priority 0). Expected start order: `A, C, B`. `onStart` fires once per job, right before it starts. A thrown job doesn't stop the queue.
- [ ] **Step 2:** Run `npx vitest run test/limits.test.ts`. Expected: FAIL (`cwdFor` / `createPriorityQueue` not exported).
- [ ] **Step 3:** Implement in `src/limits.ts`. Keep `createSerialQueue` (still exported, tests rely on it).
- [ ] **Step 4: Failing route test** in `test/run-route.test.ts`, with a fake spawner and `workspace: 'video-editor'`:
  - the spawner receives `cwd === '/opt/herk-edit-kit'`;
  - the frames are `started`, then `dequeued`, then `done`;
  - a second editor run posted while the first is running gets `queued` with `ahead: 1`;
  - a `client-video-pack` run posted after it starts before it.
- [ ] **Step 5:** Wire it into `src/server.ts`: one `createPriorityQueue()` replaces `videoQueue`; `onStart` sends `dequeued`; `cwd: cwdFor(workspace)`.
- [ ] **Step 6:** Run `npx vitest run`. Expected: all pass.
- [ ] **Step 7: Commit** `feat(video): priority video queue, dequeued frame, video-editor workspace`.

### Task 3: Word-level transcription

**Files:**
- Modify: `transcribe-service/app.py`
- Test: `transcribe-service/test_app.py` (create; pytest + FastAPI `TestClient`, monkeypatch `get_model`)

**Interfaces:**
- Produces: `POST /transcribe?words=1` (same bearer auth) → `{ "text": str, "words": [{ "word": str, "start": float, "end": float }] }`. Without `words`, the response is unchanged (`{ "text" }`).

- [ ] **Step 1: Failing test** `test_words_mode_returns_word_timestamps`: a stub model returns one segment with words `[("Hi",0.0,0.4),(" there",0.4,0.9)]`; assert `words == [{"word":"Hi","start":0.0,"end":0.4},{"word":"there","start":0.4,"end":0.9}]` (stripped), and `text == "Hi there"`. A second test, `test_default_mode_unchanged`, asserts there's no `words` key.
- [ ] **Step 2:** Run `python -m pytest transcribe-service -q`. Expected: FAIL.
- [ ] **Step 3:** Implement: `word_timestamps=True` only when `words=1`; materialize the segments once.
- [ ] **Step 4:** Run the tests. Expected: PASS.
- [ ] **Step 5: Commit** `feat(transcribe): word-level timestamps on ?words=1`.

### Task 4: Kit fork in the image, volume, headless rules, purge

**Files:**
- Create: `video-editor/` in the sidecar repo, containing the fork pin (`video-editor/KIT_COMMIT`, one line: the herk-edit-kit commit SHA), `video-editor/MAGNETOS.md`, `video-editor/scripts/transcribe-magnetos.mjs`, `video-editor/overlay/` (files copied over the fork); plus `src/purge.ts` (purge core, scheduled from `src/index.ts`)
- Modify: `Dockerfile`, `docker-compose.yml`, `MAGNETOS.md` (repo root, add a Video editor section)
- Test: `test/purge.test.ts`, `test/skill-file.test.ts` (extend)

**Interfaces:**
- Consumes: Task 2 (`cwdFor`), Task 3 (`?words=1`).
- Produces (the contract MagnetOS's prompt in Task 8 relies on):
  - kit root `/opt/herk-edit-kit`, with `video-projects` symlinked to `/work/video-projects` (volume `./video-work:/work/video-projects`);
  - per-project dir `video-projects/<projectId>/`, with `JOURNAL.md` kept by the agent;
  - `node scripts/transcribe-magnetos.mjs <media> <out.json>` calls `${TRANSCRIBE_SERVICE_URL}/transcribe?words=1` (Bearer `TRANSCRIBE_SERVICE_TOKEN`) and writes the kit's normalized word-transcript format (match the shape `scripts/transcribe-elevenlabs.mjs` writes in the fork);
  - `purge()` in `src/purge.ts` deletes project dirs whose newest mtime is older than `VIDEO_EDITOR_PURGE_DAYS` (default 30). When the volume is over 80% full, it also deletes oldest-idle first until under 70%. It never deletes a dir modified in the last 2 h.

- [ ] **Step 1:** Fork `nateherkai/herk-edit-kit` into the agency GitHub org (ask the user which org/account), and record the SHA in `video-editor/KIT_COMMIT`. In the fork, delete every file the LICENSE names as excluded from MIT (AIS logo, brand guideline image, brand tokens CSS, the listed example projects), plus `video-projects/*` teaching projects. Keep `THIRD_PARTY_NOTICES.md` and `LICENSE`.
- [ ] **Step 2:** Read the fork's `package.json` for its `hyperframes` version. In the `Dockerfile`, pin `npm install -g @anthropic-ai/claude-code hyperframes@<that version>`. Add a stage: `git clone` the fork at `KIT_COMMIT` into `/opt/herk-edit-kit` → `npm ci --omit=dev` → copy `video-editor/overlay/*`, `MAGNETOS.md` and `scripts/` into it → `npx --yes hyperframes skills update` (or `npx skills add heygen-com/hyperframes`, whichever the pinned CLI supports) so the HyperFrames skills sit next to the kit's in `/opt/herk-edit-kit/.claude/skills/` → `ln -s /work/video-projects /opt/herk-edit-kit/video-projects`. Also install `yt-dlp` (apt `yt-dlp`, or pip if the apt one is too old) so `motion-showreel` can fetch a YouTube reference video, and `zip`.
- [ ] **Step 3:** In `docker-compose.yml`, add the volume `./video-work:/work/video-projects` to `claude-sidecar`, and the env defaults `VIDEO_EDITOR_DIR=/opt/herk-edit-kit` and `STUDIO_RUN_TIMEOUT_MS` (from Task 1).
- [ ] **Step 4:** Write `video-editor/MAGNETOS.md` with these headless rules (from the spec, "Sidecar changes"):
  - never ask a question; under "Decisions I made", list each choice the kit wanted a human to approve (transcription provider, cut review, style confirmation, Studio review);
  - transcribe with `scripts/transcribe-magnetos.mjs`; use ElevenLabs only when the prompt says `Paid services: allowed` and `ELEVENLABS_API_KEY` is set; the same rule applies to Kie.ai and Gemini;
  - Studio review = `npx hyperframes snapshot … --frames 8` + the draft render; look at every frame;
  - work only in `video-projects/<projectId>/`; update `JOURNAL.md` every run;
  - restore from the latest backup zip (URL given in the prompt) when the project dir is missing;
  - delivery: for each file, `POST upload-url` → `curl -X PUT --data-binary @file "<uploadUrl>"`, then read the Drive file id from the JSON response; then `POST version` once;
  - zip the project dir without the `assets/source*`, `renders/` or `*.mp4` media as the backup on every version;
  - music only from `/music`;
  - the reply's last line is `OK <summary>` or `ERROR: <reason>`.
- [ ] **Step 5: Failing test** in `test/purge.test.ts`, run against a temp dir:
  - a dir with mtime 31 days ago is removed and a 29-day one is kept;
  - with a fake `diskUsage()` returning 85%, the oldest dirs are removed until it reports < 70%;
  - a dir touched 1 h ago survives both rules.

  Export `purge(root: string, opts: { days: number; diskUsage: () => Promise<number>; now?: Date }): Promise<string[]>`, which returns the removed paths.
- [ ] **Step 6:** Implement `src/purge.ts`. Schedule it daily from `src/index.ts` (`setInterval` 24 h, first run 10 min after boot).
- [ ] **Step 7:** Extend `test/skill-file.test.ts`: assert that `video-editor/MAGNETOS.md` contains `Decisions I made`, `transcribe-magnetos.mjs`, `JOURNAL.md`, `Paid services: allowed`, and `OK <`.
- [ ] **Step 8:** Run `npx vitest run`, then `docker compose build claude-sidecar`. Then `docker compose run --rm claude-sidecar sh -c "cd /opt/herk-edit-kit && npx hyperframes --version && ls .claude/skills"`. Expected: the pinned version, plus the kit's 15 skills and the HyperFrames skills listed.
- [ ] **Step 9: Regression check:** re-render one blog video with `client-video-pack` on the pinned HyperFrames. It must still pass both linters and upload. Record the result in the spec's Measured section.
- [ ] **Step 10: Commit** `feat(video-editor): herk-edit-kit fork, volume, headless rules, purge`. Deploy only with the user's go-ahead.

---

## Part B — MagnetOS (`D:\Magnet Marketing\magnetos\mm-tracker`)

### Task 5: Blog-video stale check counts from the real start

**Files:**
- Modify: `prisma/schema.prisma` (`BlogVideo.renderStartedAt DateTime?`), `src/lib/blog/video/job.ts`, `src/lib/blog/video/run.ts`
- Create: `prisma/migrations/20261019020000_blog_video_render_started/migration.sql`
- Test: `src/lib/blog/__tests__/video.test.ts`

**Interfaces:**
- Consumes: the Task 2 `dequeued` frame.
- Produces: `isStale(v: Pick<BlogVideo, "status" | "startedAt" | "renderStartedAt">, now?)`. When `renderStartedAt` is set, the job is stale once `now - renderStartedAt > STALE_MS`. When it's null (still queued), it's stale only after `now - startedAt > TOKEN_TTL_MS` (3 h).
- Produces: `executeClaudeCodeSkillPrompt(jobId, clientAccountId, prompt)` passes `onFrame`. On `dequeued` it sets `renderStartedAt = now` and `tokenExpiresAt = now + TOKEN_TTL_MS`. `startBlogVideo` resets `renderStartedAt: null`.

- [ ] **Step 1: Failing tests:**
  - a job created 60 min ago with `renderStartedAt` null → not stale;
  - created 4 h ago, null → stale;
  - `renderStartedAt` 46 min ago → stale;
  - `renderStartedAt` 10 min ago, created 2 h ago → not stale.
- [ ] **Step 2:** Run `npx jest src/lib/blog/__tests__/video.test.ts`. Expected: FAIL.
- [ ] **Step 3:** Implement. The migration SQL is one line: `ALTER TABLE "BlogVideo" ADD COLUMN "renderStartedAt" TIMESTAMP(3);`. Apply it with `npx prisma migrate deploy`, then `npx prisma generate`.
- [ ] **Step 4:** Run the tests and `npx tsc --noEmit`. Expected: PASS, no type errors.
- [ ] **Step 5: Commit** `fix(blog-video): stale check starts when the render actually starts`.

### Task 6: Data model + editor settings + daily cap

**Files:**
- Modify: `prisma/schema.prisma`
- Create: `prisma/migrations/20261019030000_video_editor/migration.sql`, `src/lib/video-editor/limits.ts`, `src/actions/video-editor-settings.ts`
- Test: `src/lib/video-editor/__tests__/limits.test.ts`

**Interfaces:**
- Produces these models. All ids are `cuid()`, and every model has `createdAt @default(now())`; `updatedAt @updatedAt` where marked.
  - `VideoPreset`: name, workflow String, aspectRatio String, targetSeconds Int?, quality String @default("standard"), style String?, captionStyle String?, music Boolean @default(true), instructions Text?, enabled Boolean @default(true), position Int @default(0), updatedAt.
  - `VideoProject`: title, createdById → User, clientAccountId? → ClientAccount (SetNull), presetId? → VideoPreset (SetNull), settings Json (`{ aspectRatio, targetSeconds, style, captionStyle, music }`), instructions Text?, referenceUrl?, sourceLinks Json (string[]), outputDriveFolderId String, allowPaid Boolean @default(false), status String @default("IDLE") (IDLE|RUNNING|FAILED), lastRunAt?, archivedAt?, updatedAt.
  - `VideoSource`: projectId (Cascade), driveFileId, name, mimeType, sizeBytes BigInt, kind String (VIDEO|IMAGE|AUDIO), included Boolean @default(true). Unique on `(projectId, driveFileId)`.
  - `VideoRun`: projectId (Cascade), kind String (EDIT|FINAL), status String (RUNNING|DONE|FAILED), tokenHash?, tokenExpiresAt?, renderStartedAt?, finishedAt?, error Text?, summary Text?, requestedById?. Index on `createdAt`.
  - `VideoMessage`: projectId (Cascade), role String (USER|ASSISTANT|SYSTEM), content Text, runId? → VideoRun (SetNull), createdById?. A USER row with `runId = null` is **pending**.
  - `VideoVersion`: projectId (Cascade), runId → VideoRun, number Int, kind String (DRAFT|FINAL), driveFileId, thumbDriveFileId, contactSheetDriveFileId?, backupDriveFileId?, durationSec Float, width Int, height Int, notes Text?, decisions Text?. Unique on `(projectId, number)`.
  - `SystemSettings` gains `videoEditorEnabled Boolean @default(true)` and `videoEditorDailyRunCap Int @default(20)`.
- Produces in `src/lib/video-editor/limits.ts`:
  - `phtDayStart(now: Date): Date` → the UTC instant of the most recent 00:00 PHT;
  - `checkRunAllowed(now?: Date): Promise<{ ok: true; used: number; cap: number } | { ok: false; reason: string; used: number; cap: number }>`. It reads the `SystemSettings` singleton (upserting the defaults) and counts `VideoRun` rows with `createdAt >= phtDayStart(now)`;
  - `getUsageToday(): Promise<{ used: number; cap: number; enabled: boolean }>`.
- Produces in `src/actions/video-editor-settings.ts`: `getVideoEditorSettings()` (any team role), `updateVideoEditorSettings({ enabled?: boolean; dailyRunCap?: number })` (ADMIN only, cap an integer 0–500; 0 means no runs).

- [ ] **Step 1: Failing tests** (mock `@/lib/prisma` the same way `video.test.ts` does):
  - `phtDayStart(new Date("2026-10-19T15:59:00Z"))` → `2026-10-18T16:00:00Z`;
  - `phtDayStart(new Date("2026-10-19T16:00:00Z"))` → `2026-10-19T16:00:00Z`;
  - disabled → `{ ok:false, reason:"Video editor is paused by an admin" }`;
  - count 20, cap 20 → `reason: "Daily limit reached (20/20), resets at midnight PHT"`;
  - count 19 → `{ ok:true, used:19, cap:20 }`;
  - `updateVideoEditorSettings` as MANAGER → `{ ok:false, error:"Forbidden" }`.
- [ ] **Step 2:** Run `npx jest src/lib/video-editor`. Expected: FAIL.
- [ ] **Step 3:** Write the schema and the migration. Create it with `npx prisma migrate dev --create-only --name video_editor`, then rename the folder to `20261019030000_video_editor` so it sorts after the uncommitted `20261019010000_email_replies`. Check the SQL is additive only, then run `npx prisma migrate deploy && npx prisma generate`.
- [ ] **Step 4:** Implement `limits.ts` and the settings actions.
- [ ] **Step 5:** Run `npx jest src/lib/video-editor && npx tsc --noEmit`. Expected: PASS.
- [ ] **Step 6: Commit** `feat(video-editor): data model, on/off switch, daily run cap`.

### Task 7: Presets + Drive source resolution + output folder

**Files:**
- Create: `src/lib/video-editor/presets.ts`, `src/lib/video-editor/sources.ts`, `src/actions/video-presets.ts`
- Test: `src/lib/video-editor/__tests__/presets.test.ts`, `src/lib/video-editor/__tests__/sources.test.ts`

**Interfaces:**
- Produces in `presets.ts`:
  - `WORKFLOWS = ["full_edit","cut_silences","cut_mistakes","short_form_edit","short_form_video","make_a_video","motion_graphics","showreel_match","website_to_video","captions_only","custom"] as const`;
  - `WORKFLOW_SKILL: Record<Workflow, string>` maps each workflow to the kit skill named in the prompt: full_edit→edit-video, cut_silences→cut-silences, cut_mistakes→cut-mistakes, short_form_edit→short-form-edit, short_form_video→short-form-video, make_a_video→make-a-video, motion_graphics→style-library, showreel_match→motion-showreel, website_to_video→website-to-hyperframes, captions_only→hyperframes, custom→edit-video;
  - `ASPECT_RATIOS = ["9:16","16:9","1:1","4:5"]`;
  - `SEED_PRESETS`, 8 presets with these names: "Promo reel 9:16", "Talking-head clean-up 16:9", "YouTube full edit 16:9", "Long video → 3 shorts", "Website → promo video", "Match a reference video", "Captions only", "Custom";
  - `ensureSeedPresets(): Promise<void>` inserts the seeds only when the table is empty;
  - `validatePreset(input: unknown): { ok: true; value: PresetInput } | { ok: false; problems: string[] }`.
- Produces in `actions/video-presets.ts`: `listVideoPresets()` (team; calls `ensureSeedPresets`), and `createVideoPreset` / `updateVideoPreset` / `deleteVideoPreset` / `reorderVideoPresets` (ADMIN/MANAGER). Deleting a preset leaves its projects in place (presetId → null).
- Produces in `sources.ts`:
  - `type SourceFile = { driveFileId: string; name: string; mimeType: string; sizeBytes: number; kind: "VIDEO"|"IMAGE"|"AUDIO"; folder: string }`;
  - `resolveDriveLinks(urls: string[]): Promise<{ files: SourceFile[]; skipped: { name: string; reason: string }[]; firstFolderId: string | null; error?: string }>`. It accepts folder URLs (`extractFolderIdFromUrl`) and file URLs (`/file/d/<id>`, `open?id=<id>`), lists folders plus one level of subfolders with `supportsAllDrives`, and sets kind by mime prefix (`image/*` including HEIC, `video/*`, `audio/*`; everything else is skipped with `"unsupported type"`). Caps are applied in listing order: `"over the per-file limit"`, `"over the total size limit"`, `"over the 200-file limit"`. A 403/404 from Drive returns `error: "Share this folder with <GMAIL_USER_EMAIL>"`;
  - `ensureOutputFolder(firstFolderId: string | null, title: string): Promise<string>` tries `ensureChildFolder(ensureChildFolder(first, "Edited by MagnetOS"), title)`. On a write failure, or when there's no folder, it falls back to `VIDEO_EDITOR_DRIVE_ROOT`, and throws `"Set VIDEO_EDITOR_DRIVE_ROOT"` when that's unset too.

- [ ] **Step 1: Failing tests** in `presets.test.ts`:
  - `validatePreset` rejects an unknown workflow (`problems` includes `"Unknown workflow"`), a bad aspect ratio, and `targetSeconds` outside 5–3600;
  - it accepts each seed;
  - `ensureSeedPresets` doesn't insert when count > 0.
- [ ] **Step 2: Failing tests** in `sources.test.ts`, with `@/lib/google-drive` mocked:
  - a folder with jpg, heic, mp4, wav and pdf → 4 files and pdf skipped as `"unsupported type"`;
  - a 3 GB mp4 → skipped `"over the per-file limit"`;
  - 3 × 1.9 GB → the third is skipped `"over the total size limit"`;
  - a Drive 404 → `error` equals `"Share this folder with agency@x.com"` (set `GMAIL_USER_EMAIL`);
  - a file URL `https://drive.google.com/file/d/abc/view` → one file and `firstFolderId` null;
  - `ensureOutputFolder` with a failing first folder → uses `VIDEO_EDITOR_DRIVE_ROOT`.
- [ ] **Step 3:** Run `npx jest src/lib/video-editor`. Expected: FAIL.
- [ ] **Step 4:** Implement, reusing `listFilesInFolder` / `ensureChildFolder` from `src/lib/google-drive.ts` (or `src/lib/photos/drive.ts` `ensureChildFolder`). Add file-URL parsing here, not in the shared helper.
- [ ] **Step 5:** Run the tests. Expected: PASS.
- [ ] **Step 6: Commit** `feat(video-editor): presets and Drive source resolution`.

### Task 8: Prompt builder + progress condenser (pure)

**Files:**
- Create: `src/lib/video-editor/prompt.ts`, `src/lib/video-editor/progress.ts`
- Test: `src/lib/video-editor/__tests__/prompt.test.ts`, `src/lib/video-editor/__tests__/progress.test.ts`

**Interfaces:**
- Consumes: `WORKFLOW_SKILL` (Task 7), the Task 4 contract.
- Produces:
  - `digestThread(messages: { role: string; content: string }[], keep = 10): string`. The last `keep` messages are verbatim (`ROLE: content`). Older ones become one line each, `ROLE: <first 200 chars>…`, under `Earlier (summarized):`.
  - `buildEditorPrompt(i: EditorPromptInput): string`, where
    ```ts
    type EditorPromptInput = {
      projectId: string; runId: string; kind: "EDIT" | "FINAL"; appUrl: string; token: string;
      title: string; preset: { name: string; workflow: Workflow; instructions: string | null } | null;
      settings: { aspectRatio: string; targetSeconds: number | null; style: string | null; captionStyle: string | null; music: boolean };
      projectInstructions: string | null; referenceUrl: string | null; allowPaid: boolean;
      clientContext: string | null; nextVersion: number; latestBackupUrl: string | null;
      sources: SourceFile[]; thread: { role: string; content: string }[]; message: string;
    };
    ```
    Sections, in this order: header (`MagnetOS video editor job <projectId>, run <runId>. Read MAGNETOS.md first. Work only in video-projects/<projectId>/.`) → `PROCESS` (points to MAGNETOS.md; headless; `Paid services: allowed` or `Paid services: NOT allowed`) → `CLIENT` (only when `clientContext`) → `PRESET` (name, `Start from the <skill> skill`, instructions) → `SETTINGS` → `PROJECT INSTRUCTIONS` → `REFERENCE` (when set) → `SOURCES` (`NN. [KIND · folder] name` + `<appUrl>/api/video/runs/<runId>/sources/<driveFileId>?t=<token>`) → `RESTORE` (only when `latestBackupUrl`) → `THREAD` (`digestThread`) → `THIS TURN` (the message; for `FINAL`: `Render the current composition at final quality with no creative changes.`) → `DELIVER` (upload-url / version URLs with the token, `version number <nextVersion>`, kind DRAFT or FINAL) → the last-line rule.
  - `condenseFrame(frame: object): string | null` maps sidecar/CLI stream-json frames to one human line: `queued` → `Queued, N ahead`; `dequeued` → `Started`; assistant `tool_use` Bash commands containing `transcribe` → `Transcribing…`, `cut-silences|silence` → `Cutting silences…`, `hyperframes render` → `Rendering…`, `hyperframes snapshot` → `Checking frames…`, `curl -X PUT` → `Uploading…`; other tool_use → `Working…`; anything else → `null`.

- [ ] **Step 1: Failing tests** in `prompt.test.ts`:
  - the section order matches the list above (assert the `indexOf` of each header is increasing);
  - `allowPaid:false` contains `Paid services: NOT allowed`;
  - a preset with workflow `showreel_match` contains `Start from the motion-showreel skill`;
  - with 14 thread messages, `digestThread` keeps the last 10 verbatim, summarizes 4, and truncates a 500-char old message to 200 chars + `…`;
  - every source line contains `?t=<token>`;
  - `kind:"FINAL"` contains `no creative changes`;
  - there's no `CLIENT` section when `clientContext` is null.
- [ ] **Step 2: Failing tests** in `progress.test.ts`: one assertion per mapping above, and `{ type: "ping" }` → `null`.
- [ ] **Step 3:** Run `npx jest src/lib/video-editor`. Expected: FAIL.
- [ ] **Step 4:** Implement. Model it on `src/lib/blog/video/prompt.ts` (array of lines, `join("\n")`).
- [ ] **Step 5:** Run the tests. Expected: PASS.
- [ ] **Step 6: Commit** `feat(video-editor): prompt builder and progress lines`.

### Task 9: Run lifecycle

**Files:**
- Create: `src/lib/video-editor/run.ts`
- Modify: `src/lib/agents/skills/sidecar.ts` (`runSidecarPrompt` opts gain `workspace?: string; projectId?: string`, passed through in the POST body)
- Test: `src/lib/video-editor/__tests__/run.test.ts`

**Interfaces:**
- Consumes: `checkRunAllowed` (Task 6), `buildEditorPrompt` / `condenseFrame` (Task 8), `runSidecarPrompt`, `broadcastRunEvent` (`@/lib/agents/skills/run-broadcaster`), `buildClientContextFromBrain`.
- Produces:
  - `RUN_TOKEN_TTL_MS = 90 * 60 * 1000`;
  - `submitTurn(projectId: string, opts: { userId: string; message: string; kind?: "EDIT" | "FINAL" }): Promise<{ started: boolean; runId?: string; pending?: boolean }>`. It always stores the USER message (`runId: null`). If the project has an active non-stale run, it returns `{ started:false, pending:true }`. Otherwise it calls `startRun`;
  - `startRun(projectId, kind, userId): Promise<string>`. It checks `checkRunAllowed` and throws `VideoEditorError(reason)` when that fails, then `appUrl()`. It claims every pending USER message (sets its `runId`) and joins them with `\n\n` into one turn message. It creates the `VideoRun` (RUNNING, token hash, TTL) and sets the project to RUNNING / `lastRunAt`. It builds the prompt and fires `void executeRun(...)` without awaiting, then returns the runId;
  - `executeRun` runs `runSidecarPrompt({ runId, skillName: "video-editor", workspace: "video-editor", projectId, prompt, onFrame })`. `onFrame` broadcasts every frame. On `queued` it writes a SYSTEM message `Queued, N ahead`. On `dequeued` it sets `renderStartedAt = now` and `tokenExpiresAt = now + RUN_TOKEN_TTL_MS`. When it finishes, it calls `finishRun(runId, outcome)`;
  - `finishRun(runId, outcome: string)`. `OK …` → DONE with `summary`. `ERROR: …` or a throw → FAILED with `error`; text matching `/usage limit|rate_limit|out of extra usage/i` becomes `"Claude usage limit reached, try later"`. It clears `tokenHash`, posts an ASSISTANT message (the summary, or `Run failed: <error>`), and sets the project back to IDLE (or FAILED on failure). Then, if pending USER messages exist and `checkRunAllowed` is ok, it starts the next run; otherwise it posts a SYSTEM message with the reason;
  - `isRunStale(r: Pick<VideoRun,"status"|"createdAt"|"renderStartedAt">, now?)`. RUNNING, and either `renderStartedAt` set and older than `STUDIO_TIMEOUT_MS + 10 min` (`STUDIO_TIMEOUT_MS = Number(process.env.STUDIO_RUN_TIMEOUT_MS ?? 3_600_000)`), or `renderStartedAt` null and `createdAt` older than 3 h;
  - `sweepStaleRuns(projectId)` runs before every submit/read: a stale run → `finishRun(id, "ERROR: The run stopped responding (sidecar restart or timeout)")`;
  - `runForToken(runId, token: string | null): Promise<VideoRun | null>`, the same rules as `jobForToken` in `blog/video/job.ts`;
  - `class VideoEditorError extends Error {}`.

- [ ] **Step 1: Failing tests** (mock prisma, `runSidecarPrompt`, `checkRunAllowed`):
  - **(Review Focus 3)** `submitTurn` while a RUNNING non-stale run exists → `{ pending:true }` and `runSidecarPrompt` isn't called. After `finishRun(id,"OK done")`, exactly one new run starts, and its prompt contains both pending messages;
  - **(Review Focus 2)** a RUNNING run with `renderStartedAt` 71 min ago (timeout 60) → `sweepStaleRuns` marks it FAILED with `"The run stopped responding (sidecar restart or timeout)"`, the project goes back to an idle-able status, and the next `submitTurn` starts a run;
  - `finishRun` with `"ERROR: You've hit your usage limit"` → error `"Claude usage limit reached, try later"`;
  - cap reached → `startRun` throws with the exact cap message and creates no `VideoRun`;
  - a `dequeued` frame sets `renderStartedAt` and extends `tokenExpiresAt`;
  - `runForToken` with the wrong token / an expired one / a DONE run → `null`.
- [ ] **Step 2:** Run `npx jest src/lib/video-editor/__tests__/run.test.ts`. Expected: FAIL.
- [ ] **Step 3:** Implement. Move `appUrl()` from `blog/video/job.ts` to `src/lib/app-url.ts` as `publicAppUrl(): string` (throwing a plain `Error` with the same copy) and import it in both places. The blog keeps wrapping the error as `VideoJobError`.
- [ ] **Step 4:** Run `npx jest src/lib && npx tsc --noEmit`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(video-editor): run lifecycle with pending turns, stale sweep, caps`.

### Task 10: Token routes the sidecar calls

**Files:**
- Create: `src/lib/video-editor/drive-upload.ts`, `src/lib/video-editor/versions.ts`, `src/app/api/video/runs/[runId]/sources/[fileId]/route.ts`, `src/app/api/video/runs/[runId]/upload-url/route.ts`, `src/app/api/video/runs/[runId]/version/route.ts`
- Test: `src/lib/video-editor/__tests__/versions.test.ts`, `src/app/api/video/runs/__tests__/routes.test.ts`

**Interfaces:**
- Consumes: `runForToken` (Task 9), `getDriveAccessToken`, `fetchFullImage` (`src/lib/photos/drive.ts`).
- Produces:
  - `createResumableUpload(parentId: string, name: string, mimeType: string, size: number): Promise<string>`. It POSTs `https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&supportsAllDrives=true&fields=id` with the Bearer token and headers `X-Upload-Content-Type` / `X-Upload-Content-Length`, a body of `{ name, parents: [parentId] }`, and returns the `Location` header. First it deletes any same-named file in that folder (replacing it keeps names stable).
  - `versionFileName(title: string, n: number, kind: "draft"|"final"|"thumb"|"contact_sheet"|"backup"): string`, following the Global Constraints names.
  - `registerVersion(run: VideoRun, body: unknown): Promise<{ ok: true; versionId: string } | { ok: false; problems: string[] }>`. It validates: required `driveFileId`, `thumbDriveFileId`, `durationSec > 0`, `width`/`height > 0`; every file id exists in Drive with `parents` including the project's `outputDriveFolderId` (`"file is not in this project's output folder"`); video size ≥ 10_000 bytes. It creates `VideoVersion` with `number = max+1` and kind DRAFT for EDIT runs or FINAL for FINAL runs, and stores `notes` / `decisions`.
  - `GET sources/[fileId]?t=`: the token must be valid, and the file must be an included `VideoSource` of the run's project. Images go through the blog's sharp pipeline (rotate, inside 2400, jpeg 90, no metadata); HEIC goes through `fetchFullImage`. Video/audio are streamed from `https://www.googleapis.com/drive/v3/files/<id>?alt=media&supportsAllDrives=true`, forwarding the request's `Range` header and returning the upstream status (200/206), `Content-Range`, `Content-Length` and `Content-Type`, with the body piped (no buffering).
  - `POST upload-url?t=`: body `{ kind, mimeType, size }` → `{ uploadUrl, name }`. kind must be one of the 5. Size limits: video ≤ 2 GB, images ≤ 20 MB, backup ≤ 500 MB.
  - `POST version?t=`: `registerVersion` → 200 `{ ok:true }` or 400 `{ ok:false, problems }`.
  - `GET backup?t=` streams the project's latest `VideoVersion.backupDriveFileId` (404 when there is none). `buildEditorPrompt`'s `latestBackupUrl` is `<appUrl>/api/video/runs/<runId>/backup?t=<token>` when a backup exists, otherwise null. `registerVersion` also accepts and validates an optional `backupDriveFileId`. Route file: `src/app/api/video/runs/[runId]/backup/route.ts`.
  - All four return 403 `{ error: "Invalid or expired run link" }` for a bad token.

- [ ] **Step 1: Failing tests** in `versions.test.ts`:
  - **(Review Focus 4)** a file whose `parents` don't include the output folder → `problems` contains `"file is not in this project's output folder"` and no version is created;
  - the first version → `number 1`; the next → 2;
  - a FINAL run → kind FINAL;
  - `versionFileName("Roof promo", 3, "draft") === "Roof promo v3 (draft).mp4"` and `(…, "contact_sheet") === "Roof promo v3 sheet.jpg"`.
- [ ] **Step 2: Failing tests** in `routes.test.ts`:
  - **(Review Focus 4)** a DONE run's token → 403 on all three routes;
  - `sources` for a file id not in the project → 404;
  - a video request with `Range: bytes=0-99` → the upstream fetch is called with the same Range, and the response is 206 with `Content-Range` passed through;
  - `upload-url` with `kind:"draft", size: 3e9` → 400.
- [ ] **Step 3:** Run `npx jest src/lib/video-editor src/app/api/video`. Expected: FAIL.
- [ ] **Step 4:** Implement.
- [ ] **Step 5:** Run the tests. Expected: PASS.
- [ ] **Step 6: Commit** `feat(video-editor): source, upload-url and version routes for the sidecar`.

### Task 11: Team routes + server actions

**Files:**
- Create: `src/app/api/video/runs/[runId]/events/route.ts`, `src/app/api/video/versions/[versionId]/stream/route.ts`, `src/actions/video-editor.ts`
- Test: `src/actions/__tests__/video-editor.test.ts`

**Interfaces:**
- Consumes: Tasks 6, 7, 9, 10.
- Produces:
  - `GET /api/video/runs/[runId]/events`: the same as `src/app/api/agents/skills/runs/[runId]/events/route.ts`, but allows ADMIN/MANAGER/MEMBER.
  - `GET /api/video/versions/[versionId]/stream?f=video|thumb|sheet`: team auth. It proxies the Drive file with the same Range pass-through as Task 10 (extract a shared `streamDriveFile(fileId: string, req: Request): Promise<Response>` into `src/lib/video-editor/drive-stream.ts` and use it in both places). `&download=1` adds `Content-Disposition: attachment; filename="<versionFileName>"`.
  - Actions in `src/actions/video-editor.ts`. Each one calls `rejectIfClient()` first and returns `{ ok: true, … } | { ok: false, error }`:
    - `previewDriveLinks(urls: string[])` → `resolveDriveLinks` result;
    - `createVideoProject(input: { title: string; sourceLinks: string[]; includedFileIds: string[]; presetId: string | null; settings: …; instructions: string | null; referenceUrl: string | null; clientAccountId: string | null })`. It re-resolves the links server-side, never trusting the client list beyond intersecting with `includedFileIds`. It needs ≥ 1 included file, unless the preset workflow is `website_to_video` with a `referenceUrl`. It calls `ensureOutputFolder`, creates the project + sources, then `submitTurn` with the message `Start the video.`;
    - `listVideoProjects({ includeArchived?: boolean })` → rows `{ id, title, presetName, status, latestVersion: { id, number, kind } | null, createdByName, updatedAt }` plus `usage: getUsageToday()`;
    - `getVideoProject(id)` → project + sources + messages (asc) + versions (desc) + active run id; runs `sweepStaleRuns` first;
    - `sendVideoMessage(projectId, message)` → trimmed, 1–4000 chars → `submitTurn`;
    - `renderFinal(projectId)` needs ≥ 1 DRAFT version → `submitTurn(..., { kind: "FINAL", message: "Render final." })`;
    - `setVideoProjectAllowPaid(projectId, allow)` is ADMIN/MANAGER;
    - `archiveVideoProject(projectId)` refuses while RUNNING.
  - `VideoEditorError` messages pass through as `error`.

- [ ] **Step 1: Failing tests:**
  - a CLIENT session → every action returns `{ ok:false, error:"Forbidden" }`;
  - a MEMBER calling `setVideoProjectAllowPaid` → Forbidden;
  - **(Review Focus 1)** `createVideoProject` when `resolveDriveLinks` returns `error` → `{ ok:false, error:"Share this folder with …" }` and `videoProject.create` isn't called;
  - `includedFileIds` containing an id not found on re-resolve → that id is ignored;
  - `renderFinal` with no drafts → `{ ok:false, error:"Make a draft first" }`;
  - `sendVideoMessage("")` → `{ ok:false, error:"Write a message" }`.
- [ ] **Step 2:** Run `npx jest src/actions/__tests__/video-editor.test.ts`. Expected: FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run `npx jest src/actions src/lib/video-editor && npx tsc --noEmit`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(video-editor): team actions, live events and version streaming`.

### Task 12: UI — list, new video, project page, presets, settings

**Files:**
- Create: `src/app/(dashboard)/tools/video/page.tsx`, `src/app/(dashboard)/tools/video/[projectId]/page.tsx`, `src/components/tools/video/{VideoEditorView,NewVideoDialog,VideoProjectView,VideoThread,VersionPanel,PresetsPanel,VideoEditorSettingsCard,useRunProgress}.tsx`
- Modify: `src/components/shared/sidebar.tsx` (in the team Tools list after Photos: `{ title: "Video editor", href: "/tools/video", icon: Clapperboard }`)

**Interfaces:**
- Consumes: the Task 11 actions + routes, `condenseFrame` (Task 8).
- Produces the UI behavior (read `docs/ui-patterns.md` first; match the Tools → Photos / Content pages):
  - `/tools/video`: tabs **Projects | Presets | Settings** (`?tab=`). The header shows `Runs today: used / cap`, or a `Paused by an admin` pill when disabled. The Projects table has these columns: thumbnail (latest version thumb via the stream route `f=thumb`), Title, Preset, Status pill (Idle / Running / Failed), Owner, Updated. A **New video** button sits there too. Presets is editable for ADMIN/MANAGER, read-only for MEMBER. Settings (ADMIN only) holds the on/off switch + daily cap input.
  - `NewVideoDialog`, step 1: Drive links (one per line) → **Check links** (`previewDriveLinks`), which shows the file checklist grouped by folder, skipped files with reasons, or the share error. Step 2: Title (required), Preset select, aspect / length / style overrides, client (optional combobox of active clients), reference URL, instructions → **Create**, then route to the project page.
  - Project page, two columns (stacking on mobile):
    - Left: `VideoThread` (USER right-aligned, ASSISTANT left with the "Decisions I made" section kept as markdown, SYSTEM as small muted lines) and a composer (Enter sends, Shift+Enter adds a newline, disabled with the cap/paused reason when not allowed; while a run is active it reads "Will run after the current one").
    - Right: `VersionPanel` with a `<video controls>` from `/api/video/versions/<id>/stream?f=video`, a version select (v1…vN, FINAL badge), the contact sheet image, the version's notes, and the buttons **Download** (`&download=1`), **Open in Drive**, **Render final**.
    - While running: a one-line progress label from `useRunProgress(runId)` (EventSource on the events route → `condenseFrame` → the latest non-null line) plus a collapsible raw log. When the run ends, it refreshes via `router.refresh()`.
    - The project page polls `getVideoProject` every 10 s while RUNNING as a fallback (the SSE is single-instance).
  - The ADMIN/MANAGER-only "Allow paid services" switch sits in the project header.
- [ ] **Step 1:** Build the pages and components.
- [ ] **Step 2:** Run `npx tsc --noEmit && npm run lint`. Expected: no errors in the new files.
- [ ] **Step 3:** Ask the user to run `npm run dev`. Don't start it yourself (user preference). Then verify `/tools/video` in the browser in light and dark mode, at desktop and 375 px:
  - list, empty state, the New video dialog with a real shared folder;
  - the share error, using a folder that isn't shared;
  - presets edit as ADMIN, read-only as MEMBER;
  - a CLIENT login gets no sidebar entry, and `/tools/video` redirects to `/dashboard`.

  Runs can't start on localhost (the public URL check), so the thread/version UI is verified on staging in Task 13.
- [ ] **Step 4: Commit** `feat(video-editor): Tools → Video editor UI`.

### Task 13: Discord, docs, staging end-to-end

**Files:**
- Modify: `src/lib/notifications/discord.ts` (channel `"video-editor"` → `DISCORD_WEBHOOK_VIDEO_EDITOR`), `src/lib/video-editor/run.ts` (`finishRun` notifies: title, OK/failed, link `<appUrl>/tools/video/<projectId>`), `CLAUDE.md` (a "Video Editor" section after "Blog & Social Automation" + the env vars: `VIDEO_EDITOR_DRIVE_ROOT`, `VIDEO_EDITOR_MAX_*`, `STUDIO_RUN_TIMEOUT_MS`, `DISCORD_WEBHOOK_VIDEO_EDITOR`), and the sidecar repo `MAGNETOS.md`
- Test: extend `src/lib/video-editor/__tests__/run.test.ts`

- [ ] **Step 1: Failing test:** `finishRun` calls `notifyDiscord("video-editor", …)` once, with the title and status. A missing webhook is a no-op, the same as the other channels.
- [ ] **Step 2:** Implement and run `npx jest src/lib/video-editor`. Expected: PASS.
- [ ] **Step 3:** Write the docs.
- [ ] **Step 4:** Do the staging end-to-end, after the user OKs deploying the sidecar (Task 4) and merging to staging. Record each result in the spec's Measured section:
  - a promo reel from a photos folder: v1 draft lands in `Edited by MagnetOS/<title>/`, plays in the panel, and downloads;
  - send "make the intro 2 seconds shorter" → v2 differs only there (check `JOURNAL.md` on the volume);
  - send two messages during a run → one follow-up turn handles both;
  - Render final → a FINAL version plus the backup zip;
  - start a blog video while an editor run is queued → the blog video starts first, and neither is marked failed;
  - set the cap to the current count → a new message is refused with the exact copy; switch off → paused copy;
  - a talking-head clip with the "Talking-head clean-up" preset → silences/mistakes cut, decisions listed, and transcription went to faster-whisper (sidecar logs show no ElevenLabs call).
- [ ] **Step 5: Commit** `docs(video-editor): CLAUDE.md, env vars, Discord digest`.
