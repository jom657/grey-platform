# Bryce Roadmap — Session Goals (2026-09-27)

Source: Discord convo with Bryce, 2026-09-25/26. Bryce's stated priority: improve SEO results + automate the work first; GHL replacement later.

## Session goals (in order)

### 1. Ship GBP Local Posts
- [ ] Live write test: one real post + photo on an approved location, then delete (plan Task 2)
- [ ] Browser-verify Posts view in `GbpManagerView` (light + dark)
- [ ] Full suite: `npx tsc --noEmit`, `npm run lint`, `npx jest`
- [ ] Commit on `feat/gbp-local-posts` (only when asked)

### 2. GBP photo pipeline v1 (monthly / bi-weekly toggle per client)
Decisions (2026-09-28): runs on the sidecar via Automations; websites mostly WordPress; approval by default, per-client auto-publish.
Redesigned 2026-09-28 (spec `specs/2026-09-28-photo-optimization-automation-design.md`): MagnetOS does all file work, the sidecar agent only judges via MCP; no Google Sheet (Photos table in Tools → GBP instead).
- [x] `PhotoAutomationConfig` + `PhotoCandidate` models (migration `20260928000000_photo_automation`, applied)
- [x] Drive, image (resize / strip EXIF / GPS / dHash), naming, WordPress, publish, submit libs + tests
- [x] MCP tools `photo_run_context` / `photo_preview` / `photo_submit`
- [x] Server actions + Automations → Clients "Photo settings" sheet + Tools → GBP → Photos table
- [x] Seeded `photo_optimization` skill + `photo-optimization` automation (disabled)
- [ ] Browser check (light + dark) of both screens
- [ ] Pilot: one client, Run now, approve one photo live (GBP + WP), HEIC check
- [ ] Enable the automation after the pilot; set `DISCORD_WEBHOOK_PHOTO_OPTIMIZATION` on Railway

### 3. Credential intake via MagnetOS → Vaultwarden
Redesigned 2026-09-28 (spec `specs/2026-09-28-vault-credentials-design.md`): per-client collections, clients read their own in the portal, tiered company page.
- [x] Plug plaintext password leaks (MCP `get_project_overview`, ext overview + social-media-audit GETs, internal overview GET)
- [x] MagnetOS side: schema, bridge client, collection-on-create queue, vaulted saves, audited reveal, move-to-vault, Tools → Vault page
- [x] vault-bridge service (sidecar repo) + deploy on srv1176248 (runbook: `docs/vault-bridge-setup-runbook.md`)
- [x] Vaultwarden setup: one `seo@` service account (org Admin), Team + MagnetOS groups, `Agency/*` collections
- [ ] Add the 4 `VAULT_*` vars on Railway + rotate the bridge tokens (seen in a screenshot)
- [ ] Move all 77 legacy passwords into the vault
- [ ] Rotate the Fooch Brain password that was posted in Discord and store it here

### 4. Close-the-loop agent pilot
- [x] `CLAUDE_CODE` skill migration (enum value + `claudeCodeSkillName`): `20260728141522_claude_code_and_client_ai_context`, applied
- [ ] Email intake task → sidecar agent run → result posted back as task comment
- [ ] Minor-oversight gate (approval before anything client-facing)

### 5. Blog + syndication research (Fooch-like, all clients)
- [x] Research (2026-09-30): SoMePoster has a Developer API (paid plans) — `GET /api/v1/accounts`, `POST /api/v1/posts` (now/schedule, per-platform text via `contentByPlatform`, images ≤5 MB / 1 video, sub-targets), one account-wide key, 30 posts/min. n8n/Make are OUTBOUND destinations only (not a way in). No brand/workspace targeting in the API → MagnetOS must map client → SoMePoster account IDs. VAs can be limited to specific accounts.
- Decision (2026-09-30): **build in MagnetOS, no subscription.** Project 1 = content engine (blog → WordPress + GBP; other channels Manual). Project 2 = Facebook + Instagram connector (needs Meta Business Verification + App Review, start now).
- [x] Spec + plan (`specs/2026-09-30-blog-social-automation-design.md`, `plans/2026-09-30-blog-social-automation.md`)
- [x] Built: models + migration `20260930000000_blog_social` (applied), topics, context, validation, publish, GBP connector, MCP tools, actions, Blog settings sheet, Tools → Content
- [x] Seeded the disabled automation + skill (2026-09-30)
- [x] 2026-10-01: aligned to the agency's Claude Code skills (blog-pipeline, kw-weakness-finder, keyword-research-local, shorts-titles-captions). Spec `specs/2026-10-01-blog-pipeline-alignment-design.md`. Social paused.
- [x] Stage 0 keyword research built (`plans/2026-10-01-blog-pipeline-stage0-keyword-research.md`, migration `20261001010000_blog_keyword_research`)
- [x] 2026-10-01: MagnetOS is the blog tracker (no SEO sheet): Tools → Content → Tracker + project Blog tab (read-only for clients); Tier 2 parked
- [ ] Pilot Stage 0: Research keywords → approve → tracker + task → Create post
- [ ] Part 1 plan: Drive Doc draft, team review → send to client, approve / request changes, 7-day timer
- [ ] Part 2 plan: publish + on-page (SEO bridge plugin), reciprocal links, IndexNow, sheet + task close-out (needs the wp-blog-template skill file)
- [ ] Browser check (light + dark): Blog settings sheet, Tools → Content
- [ ] Pilot: enroll one client → Blog settings → Make due now → Run now → approve → check WordPress + GBP
- [ ] `DISCORD_WEBHOOK_BLOG_SYNDICATION` on Railway; enable the automation
- [ ] Project 2: Facebook + Instagram connector spec (after Meta verification)
- Notes: skip NexoFlow (too few platforms). Fooch Brain ($29/client) is the benchmark; too costly for all clients.

### 6. Stretch — YouTube for Magnet's own channel
- [ ] YouTube Data API OAuth (agency channel only)
- [ ] Content agent can upload; basic ffmpeg edits (trim, captions, Shorts crop)

## Later / blocked
- Web maintenance audit + auto-fix — WordPress only, approval-gated; needs spec
- Client approval section — blocked: ask Bryce what to change
- GHL replacement (call tracking, forms, texting; number porting; Coastal K9) — deferred by Bryce
- GBP review replies — done; ops only (enable per client, set voice)
- Bitwarden team training — non-dev
