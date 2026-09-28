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
- [ ] vault-bridge service (sidecar repo) + deploy on srv1176248
- [ ] Vaultwarden setup: Writer / Client Reader / Agency Reader accounts, groups, `Agency/Restricted`
- [ ] Move all 77 legacy passwords into the vault
- [ ] Rotate the Fooch Brain password that was posted in Discord and store it here

### 4. Close-the-loop agent pilot
- [ ] Apply the missing `CLAUDE_CODE` skill migration (enum value + `claudeCodeSkillName`)
- [ ] Email intake task → sidecar agent run → result posted back as task comment
- [ ] Minor-oversight gate (approval before anything client-facing)

### 5. Blog + syndication research (Fooch-like, all clients)
- [ ] Confirm SoMePoster API / n8n / Make push + multi-client support on Business plan ($49/mo unlimited accounts)
- [ ] If viable, write spec: MagnetOS generates blog (→ WordPress) + per-platform social variants; SoMePoster distributes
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
