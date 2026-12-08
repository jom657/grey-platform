# Agency agents (Sonic, SEO, Content, Ads) — design

Date: 2026-12-08. Owner: Jom. Status: draft for approval.

## 1. Intent

Magnet Marketing runs its day-to-day client work through Claude Code agents on Discord (`mm_claude_server`, 31.220.63.80: Sonic ×3, seo-agent, content-agent, ads-agent, ops-agent, personal, the original mm agent). Agencies subscribe to the platform to get the same results for **their** clients. This feature is the core of the platform ("the bread and butter", Jom).

We build four agents that live inside the platform, are written once for any agency, and run on `claude -p` through the sidecar. An agency's staff open a chat for one client (or at the agency level), pick an agent, and get work they approve and use: copy it, save it to the client's Drive, or send it to the client's WordPress as a draft.

## 2. Goals, non-goals, anti-goals

**Goals**
- Four agents: **Sonic** (web builds), **SEO**, **Content**, **Ads**.
- Results on par with Magnet's internal agents, and staying on par: Magnet's own team uses these same agents for Magnet's clients, so every improvement reaches every agency.
- Per-client chat from the Clients table, with one tab per agent; an agency-level chat that works across the agency's clients and asks which client when it needs one.
- Each run gets the chosen agent's instructions and skills plus the client's Brain (only the sections that agent needs) and the agency's playbook.
- A Brain that suits agents (Brain v2, §5.8), editable by agency staff.

**Non-goals (launch)**
- Ops agent and personal agent (internal to Magnet).
- Discord for agencies. (Magnet's team may later reach the same agents from Discord; not in this build.)
- Live changes by agents: no SSH, WP-CLI, staging, publishing, ad changes, sends to clients.
- Agency-written skills. Agencies shape results through the Brain and playbook only.
- Agent access for end clients (CLIENT users).

**Anti-goals (a failure even if it works)**
- Any agency agent sees or names a Magnet client, Magnet's data, or another agency's client, by any path (skill text, tool, file, memory, log).
- An agent changes a client's live site or account without a staff click.
- Agency-facing text says "Magnet", "MagnetOS" or the grey account (Sonic's materials are watermarked with Magnet's details; see §5.4.1).
- Sonic runs anywhere but 31.220.63.80, or its plugin files are copied into a git repo or off that server.
- Agency chats crowd out Magnet's automations on the shared subscription.

## 3. Decisions (Jom, 2026-12-08)

1. In-app chat, not Discord (a bot per agency is too hard to set up and manage).
2. Runs use `claude -p` on the sidecar with the Max subscription, the same way automations run. Jom chose this after being told that Anthropic's terms say third-party products must not run their users on Free/Pro/Max plans and should use API keys ([Claude Code legal and compliance](https://code.claude.com/docs/en/legal-and-compliance)). Recorded risk: if Anthropic acts on the account, Magnet's Discord agents and every sidecar automation go down too. Mitigation built in: one setting moves agency runs to an API key (§5.11).
3. Option 1 of three (§4): one shared skill library that Magnet's team also uses.
4. Staff approve everything. Outputs: Copy, Save to Drive, Send to WordPress (draft).
5. Brain v2 as proposed in §5.8.
6. Magnet client knowledge currently written into the agent-server skills moves into Magnet's client Brains on the platform (only Magnet can see them). This is not MagnetOS database data, so it is allowed under the "No MagnetOS data" rule.
7. Chat entry points: Clients table → Actions → **Chat with AI** (side tabs per agent); portal sidebar → **AI agents** for the agency level.
8. Agents work in production before switch-over through a safe-mode carve-out, `AGENTS=on` (§5.13).
9. **Sonic is the web agent, for every agency.** Per Jom, Sonic's author (Rob Rizk, Rizk Advertising) agreed that agencies may use it through the platform as long as it runs only on the same server (31.220.63.80, which is also the sidecar, `api.magnetos.io`). Sonic follows the same launch switch and feature keys as the other agents. Recommended (not blocking): keep the author's confirmation in writing, since the license (§§2, 3, 5, 6) otherwise forbids this use.

## 4. Approaches considered

| | Approach | Trade-off | Verdict |
|---|---|---|---|
| 1 | One shared skill library in the sidecar repo, used by every agency **and by Magnet** | Porting and cleaning work up front; Magnet's team moves its client work onto it | **Chosen.** Parity holds because we use it daily. |
| 2 | Platform copies maintained beside the Discord agents | Faster start; every improvement is copied by hand and copies drift (as `client-video-pack` does today) | Rejected: agencies end up with a weaker version. |
| 3 | Start from open-source packs (`AgriciDaniel/claude-seo`, already cloned on the agent server) | Generic, not tuned for local-service clients | Supplement only: individual skills may be adapted (keep LICENSE/NOTICE). |

Also rejected earlier: agencies bring their own Claude via a scoped MCP connector (setup per agency, not one product); hosting a Discord bot per agency (same); the AI Agents module chat (a different, team-only engine).

## 5. Design

### 5.1 The four agents

| Agent | Does | Produces |
|---|---|---|
| Sonic | Sonic's site and page builds (authority sites, programmatic SEO pages, hero sections, WordPress/Elementor, HTML/Astro builds, images), plus our web skills: local landing pages, CRO and on-page audits of a URL | Page and site builds (files + preview), page copy and sections, audit reports |
| SEO | Keyword research, page–keyword mapping, on-page and technical audits, competitor/SERP audits, GBP audits, citations/NAP, roadmaps, reading the client's analytics and rankings | Audits, keyword maps, roadmaps, task lists, meta titles/descriptions |
| Content | Blog posts, service and location pages, GBP posts, social posts, newsletters, repurposing, images | Drafts (markdown/HTML), images |
| Ads | Offers, ad copy (Google, Meta, LSA text), campaign plans, audits from the agency's Ads/Meta data, ad reports | Ad copy sets, plans, audits, reports |

**Sonic** is the licensed `@lebtiga/sonic-agent` install (decision 9). Its plugin (agent, 42 skills, commands) is used **as installed on 31.220.63.80** and is never copied into our repos, the platform, Drive or logs. On top of it sits our own layer: `platform-agents/sonic/AGENT.md` plus our Magnet-authored web skills (cleaned like every other skill). That layer replaces the Magnet-specific parts of today's `~/sonic/CLAUDE.md` (Hostinger SSH, staging VPS, live-site rules, our client folders). Display names: "Sonic", "SEO", "Content", "Ads".

### 5.2 Skill library (sidecar repo)

Layout in `claude-sidecar`:

```
platform-agents/
  sonic/    AGENT.md   .claude/skills/<our web skills>/SKILL.md   tests/   (Sonic's own plugin is NOT here; it is loaded from the licensed install, §5.4.1)
  seo/      ...
  content/  ...
  ads/      ...
  shared/   skills used by more than one agent (copied into each agent's folder at build, never symlinked at run time)
  scan/     deny-list builder + scanner (§5.2.3)
```

`AGENT.md` holds the agent's role, scope, rules, output format and which Brain sections it reads (`brainSections: [...]`), in agency-neutral language. It is the run's `CLAUDE.md`.

**5.2.1 What a skill may contain.** Method only: steps, checklists, templates, quality checks, examples written with made-up businesses. Never a client name, domain, login, file path on our servers, email, phone, Drive ID, Discord ID, team member name, or "Magnet". Client facts come at run time from the Brain and tools.

**5.2.2 Porting process (per skill).** Copy from `~/shared/skills` (or write fresh) → remove client data, Magnet references, server paths and calls to our accounts (n8n, our HighLevel, `google_data.py`, Vaultwarden, Discord output) → replace tool calls with platform tools (§5.5) → write 2–3 test cases from Magnet's best real outputs, with the client facts moved into a test Brain → a person reads the whole skill → commit. Client knowledge found while stripping is collected for Magnet's Brains (§5.8.6), not thrown away.

First-wave candidates (the porting step confirms or drops each):
- **Sonic (our layer; the plugin brings its own skills):** about-page-blueprint, local-seo-page-builder, review-page-builder, partner-page-builder, contractor-voice-service-page, cro-audit, onpage-seo-checklist, reoptimize-live-webpage-new-sections, trust-badge-finder, claims-verifier, wp-blog-template.
- **SEO:** keyword-research-local-seo, page-keyword-mapping, kw-weakness-finder, onpage-seo-audit, tech-seo-audit, serp-competitor-audit, competitor-link-audit, gbp-audit, gbp-optimize, nap-audit, citation-finder, seo-roadmap-generator, seo-audit-growth-plan, gsc-ctr-analysis, content-decay-finder, internal-link-optimizer, topic-cluster-planner, ai-overview-tracker, aeo-optimize, seo-weekly-pulse.
- **Content:** content-generator, content-writing-human-style, service-page-content-writing, location-page-content-writing, ai-overview-content-writing, repurpose-blog, press-release, email-newsletter, social-media-manager, review-replies, gpt-image (provenance check below).
- **Provenance rule:** a shared skill whose name or text matches a Sonic plugin skill (e.g. `gpt-image`, `frontend-design`, `humanizer`, `hero-*`) is not ported into `platform-agents/`. Sonic's own copy serves the Sonic agent; other agents get a Magnet-authored equivalent or nothing. The comparison is done on 31.220.63.80, never by copying plugin text elsewhere.
- **Ads:** ads-offer, ads-copy, text-ads, ads-competitor, ads-build (plan only), meta-ads-audit, ads-client-report, ads-weekly-update, youtube-ads (script only).

Dropped outright: anything for Magnet's own operations (agent-router, discord-output, daily-memory-sync, pa-*, magnetos-*, vaultwarden-access, rdp-*, chromium-disk-cleanup, trigger-onboarding-webhook, credentials-collector, staging-*, site-backup, sheet-tab-migration, someposter-api, ip-masking-ai-directories, parasite-post).

**5.2.3 Scanner (blocks merges).** A script in `platform-agents/scan/` runs in the sidecar repo's CI on every change under `platform-agents/`. It fails on: names and domains on the deny-list; email addresses; phone numbers; Google Drive/Docs IDs; `/home/`, `rdpuser`; "Magnet", "MagnetOS", "Bryce"; Discord IDs and webhook URLs; key-like strings (gitleaks rules). The deny-list is built from the 153 folder names in `~/clients` on the agent server plus Magnet's client names and domains on the platform, and is stored in the private sidecar repo as SHA-256 hashes of normalised tokens so the list itself doesn't spread client names. Test files are scanned too. The same scanner runs on Magnet team edits after launch (option 1 means they edit these skills).

**5.2.4 Release (two channels).** A change must pass its tests (an LLM-graded check against each test case's expected points; manual review of outputs is fine at first). The sidecar holds two copies of `platform-agents/`: **edge** (the repo's current main) and **stable** (a pinned tag). The run request names the channel; the platform sends `edge` for the house agency (Magnet) and `stable` for every other agency. Promoting = moving the `stable` tag after Magnet has used the change, then redeploying or re-syncing the sidecar. (Design call, builder check 2026-12-08.)

### 5.3 Run flow

```
Chat UI (portal or team) → server action sendAgentMessage(chatId, text)
  auth: agencyAuth() + requirePortalWrite(), or team role; chat must belong to the agency (tenantDb)
  checks: feature on, agency under its monthly cap
  → saves the user message → enqueues BullMQ "agency-agent" job
worker → builds the run:
  agent folder key, agency playbook, client Brain (agent's sections) or the agency client list,
  recent transcript, short-lived run token (§5.5)
  → sidecarPost('/platform/agent', …) → SSE frames
  → broadcastRunEvent(chatId, frame) → chat UI EventSource (same pattern as skill runs)
  → final message + proposals saved
```

Conversation memory: the platform owns the transcript (source of truth). The sidecar may keep a Claude Code session per chat under a per-agency config folder and use `--resume`; when the session is missing (restart, cleanup), the worker sends the transcript (or a summary once it is long) instead. Builder's call on the summary threshold.

The single-Railway-instance caveat applies (in-memory broadcaster, same as skill runs).

### 5.4 Sidecar run sandbox (`/platform/agent`)

Today `runClaudeSkill` passes the whole `process.env` and `--dangerously-skip-permissions`, which is acceptable for admin-written prompts and not for prompts typed by agency staff. The agent endpoint differs:

- **Working folder:** a fresh temp folder per run containing a read-only copy (or bind) of `platform-agents/<agent>/` and an empty `out/`. Deleted after the run once outputs are collected.
- **Environment:** built from an allowlist, not copied: `PATH`, `HOME` (the run folder), the Claude auth (`CLAUDE_CODE_OAUTH_TOKEN`, or `ANTHROPIC_API_KEY` in API mode), `CLAUDE_CONFIG_DIR` per agency. No other secrets.
- **Tools:** `--allowedTools` limited to Read, Write, Edit, Glob, Grep (inside the run folder), WebFetch, WebSearch, Skill, and the platform MCP tools. **No Bash** at launch for SEO, Content and Ads (Sonic: §5.4.1). Skills that relied on scripts get the script's job as an MCP tool instead. Permission deny rules block reading outside the run folder.
- **MCP config:** generated per run with one server, the platform agent MCP (§5.5), authenticated by the run token. SEO Utils is reached through the platform's tools, not a direct bridge, so every call carries the agency.
- **Limits:** per-run timeout and turn cap; the queue sets concurrency (§5.11).
- **The container is the wall.** The sidecar (`api.magnetos.io`) runs on **the same machine as the Discord agents** (31.220.63.80, `srv1176248`), whose `/home/rdpuser` holds Magnet's client folders, credential files and `.env`. Agency runs happen only inside a container that mounts nothing from `/home/rdpuser` (today's sidecar container mounts only `./music` and `./video-work`; keep it that way and add a test/check in the sidecar repo that fails if a compose file mounts a home path). Agency runs never see the MagnetOS automation folders either.

#### 5.4.1 Sonic runs

- **Where:** a dedicated `agency-sonic` container on 31.220.63.80 (same compose project as the sidecar), with Sonic installed inside it from the licensed package and activated with the license key (one more device on the key; the key allows 3 and uses 1 today). The key lives in that container's env file only. Sonic never runs on Railway or anywhere else.
- **How:** through Sonic's own launcher or with the license gate intact (`claude -p --plugin-dir <sonic-agent>` only while Sonic's grant is valid, refreshed by Sonic itself). Never bypass license validation, fingerprinting or watermarking (license §5f). Builder confirms whether `sonic` passes `-p` through; if not, a small wrapper calls Sonic's grant check first.
- **Layers per run:** Sonic plugin + `platform-agents/sonic/AGENT.md` and our web skills + client Brain sections + playbook + the platform agent MCP. Sonic's commands that touch live or staging servers (`/staging-*`, push live, SSH, WP-CLI) are disabled by `AGENT.md` and by tool permissions.
- **Bash:** Sonic's builders need a shell (HTML/Astro builds, image steps), so Sonic runs may use Bash **inside its container only**, with: no secrets in the env except the Claude auth and Sonic license; every outgoing frame passed through a redaction filter that removes those secret values and any Magnet identifiers (Sonic's materials carry Magnet's watermark, license §7); outbound network limited to Anthropic, Sonic's license server, the platform agent MCP, the image provider and package registries; a per-run working folder deleted afterwards.
- **Output:** Sonic's build files from the run folder become a deliverable: a zip and the main pages saved to Drive, pages sent to WordPress as drafts, and Sonic's own preview link if its sandbox/share feature works headless (builder checks). Nothing goes to a live site.

### 5.5 Agent tools (platform agent MCP)

**Status: built (Plan 2, branch `feat/agency-agents-mcp`).** Decisions the plan made within this section:
- `BrainSuggestion` became `AgentProposal` (kind `BRAIN_UPDATE | TASK`), so `propose_task` has a home without a third table. `AgentProposal` and `AgentDeliverable` hang off `ClientAccount` and have no `agencyId` column; the agency comes from the client, as the tenant layer expects. `AgentToolCall` (the call log) is platform-only. `chatId` is a plain string until Plan 5 adds `AgentChat`.
- `generate_image` moves to Plan 5: it spends paid image credits (needs the per-agency cap, §5.11) and needs deliverable file storage.
- `propose_deliverable.files` holds names of files in the run's `out/` folder, not bytes; Plan 5's worker attaches them when the run ends.
- `get_rankings` returns map grid results (needs `tool:map-grids`) and Search Console positions from stored data (`readSearchAndProfile(...).gsc.topQueries`). It never calls the DataForSEO rank tracker.
- `tool:agents` and `agent:sonic|seo|content|ads` are defined and enforced, but not in `DEFAULT_AGENCY_FEATURES` or the toggles UI until Plan 5's launch switch; only the house agency passes today.
- A client-level token's `list_clients` returns just that client.
- Retention: tool-call log 180 days, decided proposals 365 days, deliverables kept.

A new endpoint, `/api/agent-mcp`, separate from `/api/mcp` (which stays platform-wide for our own keys). Auth is a run token signed by the platform: `{ agencyId, clientAccountId | null, chatId, agentKey, exp ≤ 30 min }`. Every tool runs through `tenantDb(token.agencyId)`. Tools are **read-only or propose-only**; nothing an agent calls changes live data.

Read tools:
- `list_clients` — the agency's active clients: id, name, website, city/service area, services. (Agency-level chats.)
- `get_client` — record facts plus the Brain sections this agent reads, plus the playbook. Refused for a client outside the agency.
- `get_client_analytics` — KPIs and trends from the `analytics_api` views for the client (GSC, GA4, GBP, Ads, calls). Never the magnet DB.
- `get_rankings` — the client's rank tracker and map grid results where the agency has `tool:map-grids`.
- `seo_data` — **not at launch.** Keyword volumes, SERP and backlink lookups need a paid provider on a platform key (DataForSEO is the candidate), metered and capped per agency; that is a cost decision for Jom, and a follow-up. Never through Magnet's SEO Utils install (`seo-utils-bridge` serves only Magnet's map grid tables and its database holds Magnet's Google logins). At launch the SEO agent uses the client's own Search Console data, rankings, map grids, WebSearch and WebFetch.
- `list_tasks` — the client's project tasks when the agency has `tool:tasks`.
- `list_past_work` — the client's earlier saved deliverables and published blog posts (titles, dates, links), so agents don't repeat themselves.

Propose tools (each renders a card; a staff click does the real write through a normal server action):
- `propose_deliverable` — title, kind (`blog_post`, `page`, `ad_copy`, `audit`, `plan`, `social`, `other`), body (markdown or HTML), optional files from `out/`.
- `propose_brain_update` — section, new or added text, reason.
- `propose_task` — title, description, due date (requires `tool:tasks`).
- `generate_image` — runs the platform's image generation (keys stay on the platform), counted against the agency's cap; returns an image attached to the run.

Every tool call is logged with agency, chat and tool name (no payload bodies with credentials; credentials never reach tools anyway).

### 5.6 Agency-level chat and client resolution

An agency-level chat starts with no client. `AGENT.md` tells the agent: when a request needs a specific client, call `list_clients`, match the user's words to the agency's clients (name, website, city, services), and **ask the user to confirm** before loading anything ("You have two roofing clients, Apex Roofing and Bloom Roofing. Which one?"). Only after confirmation does it call `get_client`. The UI then shows the client as a chip on that part of the conversation. The run token for an agency-level chat has `clientAccountId: null`, and `get_client` accepts any client id inside the agency, so a hallucinated or foreign id is refused by the tenant check, not by the prompt.

### 5.7 Deliverables and approval

A deliverable card shows the title, kind, a preview, and buttons:
- **Copy** — copies the markdown/plain text.
- **Save to Drive** — a Google Doc (and any files) in the client's folder under `AI agents/<Agent>/<YYYY-MM-DD> <title>/`, created through the existing client folder tree (`src/lib/provisioning/drive-layout.ts`) and the agency's Google login → grey account order (`resolveAgencyGoogle`). Reuses the Doc conversion in `src/lib/blog/drive-delivery.ts`.
- **Send to WordPress** — for `blog_post` and `page`: creates a **draft** post or page with the client's WordPress login from Blog settings (`BlogAutomationConfig`), sanitised the same way blog posts are. Hidden with "Add the WordPress login in Blog settings" when there is none. WordPress is an outbound send: refused under `OUTBOUND_MODE=off`, allowlist-only under `test`.

Deliverables are saved (`AgentDeliverable`) whether or not a button is pressed, so `list_past_work` and the client page can show them.

### 5.8 Brain v2

Status: built in Plan 1 (branch feat/agency-agents-brain-v2).

**5.8.1 Facts from the record.** Name, website, phone, address and service area come from `ClientAccount` at run time; the Brain doesn't duplicate them.

**5.8.2 Fields.** `version: 2`. Kept: business snapshot, voice and tone, services and offers, audience, do's and don'ts, differentiators and proof, competitors (text, kept for notes), reporting and comms, key links, custom sections, service list, credentials (unchanged rules). New:
- lists: `serviceAreas` (towns), `targetKeywords` (keyword + optional page URL), `priorityPages` (URL + purpose), `competitorList` (name + website)
- sections: `offers` (offers and promotions), `conversionGoals` (goals and CTAs), `brandLook` (colours, fonts, logo link, style notes), `writingSamples` (2–3 approved pieces or links)
- per-section `updatedAt` and `updatedBy`

v1 Brains are read as v2 with the new fields empty; nothing is dropped. The current automations keep their section keys (`ALL_SECTION_KEYS` and existing `ContextProfile` keys still resolve).

**5.8.3 Sections per agent** (from each `AGENT.md`, rendered by `buildClientContextFromBrain` with a profile):

| Agent | Reads |
|---|---|
| Sonic | snapshot, services, service areas, brand look, voice, differentiators, priority pages, do's and don'ts |
| SEO | snapshot, services, service areas, target keywords, priority pages, competitor list, do's and don'ts |
| Content | snapshot, services, voice, writing samples, audience, offers, do's and don'ts |
| Ads | services, service areas, offers, conversion goals, audience, competitor list, do's and don'ts |

The chat tab shows what is missing for that agent ("SEO works better with: target keywords, service areas"), linking to the Brain editor.

**5.8.4 Agency playbook.** One smaller brain per agency: house voice, rules, deliverable formats, things the agency never does. Every run gets it; where the client Brain says otherwise, the client wins. Edited on the agency's settings (portal and team).

**5.8.5 Agent suggestions.** `propose_brain_update` cards: **Add to Brain** / **Dismiss**. Accepted text is written with `updatedBy` = the staff member and a note of the chat it came from.

**5.8.6 Fill from website.** A button on the Brain editor drafts the Brain from the client's website and Google Business Profile, building on the existing organize prompt (`src/lib/clients/brain-organize.ts`) and service list (`service-list.ts`), run through the sidecar. Staff review the draft before saving. Available per client and for a selection of clients (bulk onboarding).

**5.8.7 Magnet's knowledge.** During porting (§5.2.2), client facts found in skills and in `~/clients/<slug>/` notes on the agent server are collected per client and entered into Magnet's client Brains on the platform for clients that exist there, by matching name/domain, with a person checking each one. Credentials found there are not copied into Brains; logins go to Vaultwarden as today.

**5.8.8 Portal editor.** Agency staff see and edit the Brain on the client page and from the Clients table (today hidden in portal mode: `clientsFeatureVisible(host, "brain")`). Portal reads and writes go through `tenantDb` and `requirePortalWrite()`. The credentials field stays team-only.

### 5.9 UI

- **Clients table → Actions → "Chat with AI"** (portal and team hosts). Opens a wide side sheet: vertical agent tabs on the left (Sonic, SEO, Content, Ads, only those enabled), the chat in the middle, past chats for this client and agent in a dropdown, a "missing from Brain" hint, deliverable cards inline. Same component for both hosts (`host: "team" | "portal"`, like `ClientsTable`).
- **Client page:** an "AI agents" entry that opens the same sheet, and a list of saved deliverables.
- **Portal sidebar → "AI agents"** (`/portal/agents`): agency-level chat with the same agent tabs and past chats. Team equivalent on the agency page (`/admin/agencies/[agencyId]?view=agents`).
- Streaming text, tool steps shown as short status lines ("Checking rankings…"), Stop button.
- Both light and dark mode, semantic tokens, per `docs/ui-patterns.md`.

### 5.10 Data model (all in `TENANT_MODELS`)

- `AgentChat` — id, agencyId, clientAccountId?, agentKey, title, sidecarSessionId?, createdById, timestamps.
- `AgentChatMessage` — chatId, role, content, toolEvents (Json), createdAt.
- `AgentDeliverable` — chatId, agencyId, clientAccountId, agentKey, kind, title, body, files (Json), driveFileId?, wordpressPostId?, createdAt.
- `BrainSuggestion` — agencyId, clientAccountId?, chatId, section, text, status (PENDING/ACCEPTED/DISMISSED), decidedById?.
- `AgencyPlaybook` — agencyId (unique), content (Json), updatedAt, updatedById.
- `AgentUsage` — agencyId, month, runs, runSeconds, images.
- `Agency` gains `agentMonthlyRunCap` (null = platform default).

Names are suggestions; they must not collide with the AI Agents module's `Agent*` models (builder checks and renames if needed).

### 5.11 Capacity, limits, billing switch

- BullMQ queue `agency-agent` on the platform: global concurrency from `AGENT_MAX_CONCURRENT` (start at 2), one run at a time per agency, except the house agency (Magnet), which gets `AGENT_HOUSE_CONCURRENT` (start at 3) so the team doesn't queue behind itself.
- Priority is enforced **inside the sidecar**, because MagnetOS's automations (`/magnetos/run`) are invisible to the platform's queue: one cross-caller priority queue where automation runs (both callers) start before agent runs. "Yield" means an agent run waits to start; a running one is never paused. The platform shows "Waiting for a free slot…" while it waits.
- Monthly run cap per agency (`agentMonthlyRunCap`, platform default from settings); the house agency has no cap. At the cap the chat says "Your agency has used this month's agent runs" and offers nothing else. Image count capped separately.
- `AGENT_BILLING=subscription|api` on the sidecar: `subscription` uses `CLAUDE_CODE_OAUTH_TOKEN`, `api` uses `ANTHROPIC_API_KEY`. Agency runs only; automations unchanged.
- Usage shown to the team on the agency page (runs this month vs cap).

### 5.12 Feature keys

- `tool:agents` gates the whole feature for an agency; per-agent keys `agent:sonic`, `agent:seo`, `agent:content`, `agent:ads`.
- Enforced server-side in `sendAgentMessage`, the worker, `/api/agent-mcp`, and the deliverable actions (`featureBlockFor`), not only by hiding UI.
- Platform launch switch `agentsLaunched` (system setting, team-only, default false). While false, only the house agency has agents (it passes every feature check through `agencyHasFeature`). Turning it on backfills `tool:agents` and all four `agent:*` keys on every existing agency, and from then on new agencies get them **by default** (it is the core offer); caps protect capacity. The team can still turn any key off per agency.

### 5.13 Safe mode: `AGENTS=on` (Jom, 2026-12-08)

Under `OUTBOUND_MODE=off` production starts no workers and refuses Drive writes (`outboundAllowed("drive", …)` in `src/lib/google-drive.ts`). Like `ANALYTICS_FETCH`, a new env `AGENTS=on` makes one exception outside `live`:
- `src/instrumentation.ts` starts only the `agency-agent` worker (plus whatever `ANALYTICS_FETCH` already starts). No scheduler, no sender, no other worker. In production it needs Redis like the analytics worker; without it, log and don't start.
- Drive writes are allowed **only** for agent deliverables into platform-created client folders (`AI agents/…` under the client's folder from `drive-layout.ts`): a narrow allowance passed by the deliverable action (e.g. a `drive:agent-deliverable` reason checked by `outboundAllowed`), not a general Drive opening. Every other Drive write stays refused.
- WordPress drafts, email, WhatsApp, GBP and every other channel stay refused under `off` and allowlist-only under `test`.
- Unset or anything else = no agent worker; the chat says "Agents are not running right now" instead of queuing forever.
- `docs/environment-variables.md`, the CLAUDE.md safe-mode paragraph and the operations design get the new carve-out. Tests: under `off` + `AGENTS=on`, only the agent worker starts; an agent deliverable saves to Drive; any other Drive write, and a WordPress draft, are refused.

## 6. White label

1. **Whose accounts?** Drive: agency's own Google login → grey account → fail (`resolveAgencyGoogle`). WordPress: the client's own login in Blog settings, else no button. Ads/Meta/analytics data: the agency's own connections as stored in `analytics_*`. Image generation and SEO Utils: platform keys, counted per agency. Claude: the sidecar (decision 2).
2. **Sender:** agents send no email. Nothing goes through `pickSender`.
3. **Reaches the client?** No. Output goes to agency staff; only a staff click saves to the client's Drive or creates a WordPress draft. WordPress obeys `OUTBOUND_MODE`.
4. **Roles and isolation:** portal code uses `agencyAuth()` / `portalAuth()` and `tenantDb`; the agent MCP uses `tenantDb(token.agencyId)` with a signed, short-lived token; all new models in `TENANT_MODELS`. CLIENT users get nothing.
5. **Per-agency feature:** `tool:agents` + `agent:<key>`, server-side, default on.
6. **Data and analytics:** only `analytics_api` views; never the magnet DB; Magnet's clients are a separate tenant.
7. **Agents and intake:** this is the one deliberate exception to "AI Agents and access keys stay platform-team only": agencies get these four agents, not the AI Agents module and not access keys. CLAUDE.md grey-label rule 7 and the platform spec §§ on agents are updated to say so.
8. **Tests:** two agencies (one Magnet) for every read tool; agency B's token can't read agency A's client by id (tool and server action level); the scanner fails on a planted Magnet client name, email and server path; the sandbox has no secret env and no Bash; WordPress send refused under `OUTBOUND_MODE=off`; nothing agency-facing says Magnet/MagnetOS/Sonic (extend the existing Task 3 test).

## 7. Constraints and risks

- **Anthropic terms** (decision 2). Mitigation: `AGENT_BILLING` switch.
- **Subscription capacity:** one Max subscription carries Magnet's automations, Magnet's Discord agents and every agency's chats. Caps and concurrency limits are required from day one; more sidecar accounts may be needed.
- **Prompt injection:** agency staff type the prompts, and agents read web pages. The sandbox (no secrets, no Bash, read/propose-only tools, tenant-checked ids) is what makes this safe, not the prompt.
- **Analytics may be empty** until `ANALYTICS_FETCH` runs for an agency; agents say so instead of guessing.
- **Pre-switch-over:** with `AGENTS=on` (§5.13), chat and saving deliverables to Drive work under `OUTBOUND_MODE=off`; WordPress drafts are refused until `test`/`live`.
- **Keyword data:** without a paid provider (§5.5 `seo_data`), keyword research is weaker than Magnet's internal agents until that follow-up is decided.
- **Sonic's license:** agency use rests on the author's permission as relayed by Jom (decision 9): runs only on 31.220.63.80, plugin files never copied off it, license checks left intact. Keep the author's confirmation in writing. If the permission is withdrawn, `agent:sonic` is switched off platform-wide.
- **Sonic with Bash:** the one agent with a shell; its container, redaction filter and network limits (§5.4.1) carry the isolation, and need their own tests (a run that tries to print the env or reach `/home/rdpuser` gets nothing).
- **Porting effort:** ~60 candidate skills, each cleaned and reviewed by a person. The scanner catches the obvious leaks; review catches the rest.

## 8. Build order (for the plan)

1. Brain v2 (schema, migration-free read of v1, portal editor, playbook, per-agent profiles).
2. Agent MCP (`/api/agent-mcp`, run tokens, read and propose tools, tenant tests).
3. Sidecar `/platform/agent` with the sandbox, `AGENT_BILLING`, session handling (sidecar repo); then the `agency-sonic` container (§5.4.1).
4. Skill library: scanner + CI first, then port the first wave per agent with test cases; collect Magnet knowledge for Brains.
5. Chat: models, queue/worker, the `AGENTS=on` carve-out (§5.13), streaming, client sheet, agency page, deliverable cards and actions (Copy, Drive, WordPress draft).
6. Caps, usage, feature keys, agency page controls.
7. Magnet's team moves its client work for these four areas onto the platform agents; then rollout to agencies.

## 9. Left to the builder

- Transcript summary threshold and `--resume` handling details.
- Exact tool parameter shapes and the card UI details.
- Test-case grading method (manual first is fine).
- Model choice per agent within the subscription (the agents' own "Haiku for quick, Sonnet for heavy" habit is a good start).
- Model names, provided they don't collide with existing ones.
