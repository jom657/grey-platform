# Forum Mentions Finder — Design Spec

**Date:** 2026-07-31
**Status:** Approved design → ready for implementation plan
**Author:** Jom + Claude

---

## 1. Summary

A daily social-listening job that scans Reddit and public Facebook Groups for threads
where someone is asking for a recommendation matching one of our clients' services, so the
team can jump in and comment before the thread goes cold.

It is **not** built as a bespoke hardcoded feature. It is the **first instance of a reusable
capability**: *scheduled, per-client, `claude -p` (sidecar) skills*. Forum Mentions Finder =
one editable `Skill` row + one `ScheduledSkill` row configured to fan out across all active
clients + a SERP-provider setting. Everything an admin might want to change (cadence, target
clients, queries/filters, SERP provider, digest on/off) is controlled from the MagnetOS UI,
with no sidecar redeploy for prompt-only skills.

**Non-negotiable:** this tool only *surfaces* threads and creates internal tasks. It NEVER
auto-comments or posts on a client's behalf. A human always decides whether/how to engage.

---

## 2. Decisions locked during brainstorming

| # | Question | Decision |
|---|----------|----------|
| 1 | Where does the work run? | **Sidecar skill (`claude -p`)** — reuse the Claude Code sidecar; Claude does SERP/filter/judgment/logging. |
| 2 | All-clients coverage shape? | **Fan-out: one sidecar run per active client** (per-client `aiContext` injection, isolation, retries). |
| 3 | Dedup + hit-log store? | **Both** — new `ForumMention` DB table is source of truth (dedup + digest); also mirror rows into each client's Google Sheet "Forum Mentions" tab. |
| 4 | SERP source? | **Configurable provider, MCP Scraper as default.** |
| 5 | Where does skill logic live? | **Hybrid** — a generic prompt-driven `magnetos-runner` sidecar skill AND dedicated `SKILL.md` folders (Forum Mentions ships dedicated). |

---

## 3. Architecture

```
scheduler.ts  ── per-minute tickScheduledSkills() ──►  finds a due ScheduledSkill
   │                                                    with targetScope = ALL_ACTIVE_CLIENTS
   │
   ├─ enumerate ClientAccount where status=ACTIVE AND aiContext is non-empty
   ├─ for each client (bounded concurrency, e.g. 3):
   │     SkillRun{ clientAccountId, skillId, skillName, input:{clientAccountId, clientName, serpProvider}, status:QUEUED }
   │     executeSkill(runId, { forceSystemDefault:true })
   │        └─ CLAUDE_CODE branch → sidecar POST /run
   │              prompt = injected aiContext (from ClientAccount.aiContext)
   │                     + filled promptTemplate (or dedicated SKILL.md instructions)
   │              Claude Code, via MagnetOS MCP tools ONLY:
   │                1. list_forum_mentions(clientAccountId)  → seen URLs + services/city hint
   │                2. serp_search(query)                    → SERP results (provider-routed)
   │                3. (LLM) filter to genuine recommendation-asks
   │                4. log_forum_mention(...) per NEW hit     → DB upsert + Sheet mirror
   │                5. search_projects + create_task          → one per-client task if ≥1 new hit
   │              returns a short human summary string (its SkillRun.output)
   │
   └─ after all runs: if ScheduledSkill.postDigest → concatenate each run's summary
        into ONE Discord digest → notifyDiscord(digestChannel, ...)
```

**The sidecar's only outbound dependency is the MagnetOS MCP endpoint.** All SERP keys,
provider selection, n8n webhook URLs, and Discord webhooks live in MagnetOS. The sidecar
never holds a scraper key or an n8n URL.

---

## 4. Components

### 4.1 Data model — `ForumMention` (new table)

```prisma
model ForumMention {
  id              String    @id @default(cuid())
  clientAccountId String
  platform        String    // "REDDIT" | "FACEBOOK_GROUP"
  threadUrl       String
  snippet         String    @db.Text
  service         String?   // matched service
  city            String?   // matched city
  query           String?   @db.Text  // the SERP query that surfaced it
  foundAt         DateTime  @default(now())
  respondedAt     DateTime?           // set when a team member engages (future toggle)
  taskId          String?             // the MagnetOS task that surfaced it
  clientAccount   ClientAccount @relation(fields: [clientAccountId], references: [id], onDelete: Cascade)

  @@unique([clientAccountId, threadUrl])   // hard dedup guarantee
  @@index([clientAccountId, foundAt])
}
```

- `@@unique([clientAccountId, threadUrl])` is the dedup backbone — even under a race, the
  second insert throws and is treated as "already seen." Kills the #1 failure mode.
- `ClientAccount` gets the inverse relation `forumMentions ForumMention[]`.

### 4.2 `ScheduledSkill` extensions

New fields (migration):
- `targetScope  ScheduledScope @default(SINGLE_CLIENT)` — enum `SINGLE_CLIENT | ALL_ACTIVE_CLIENTS`.
- `postDigest   Boolean @default(false)`
- `digestChannel String?` — Discord channel key passed to `notifyDiscord`.
- `clientId` becomes **nullable** (no single client when `targetScope=ALL_ACTIVE_CLIENTS`).

`tickScheduledSkills` gains a branch: a due `ALL_ACTIVE_CLIENTS` row expands into N per-client
`SkillRun`s (each with `clientAccountId` set so `aiContext` injection fires), runs them with
bounded concurrency, then — if `postDigest` — assembles one digest from the runs' `output`
summaries. The digest is **generic** (it concatenates per-client run summaries); it is not
coupled to the `ForumMention` schema.

**Overlap guard:** a fan-out batch of ~34 clients runs for many minutes, but the tick fires
per-minute. So the tick must **claim the row first** — advance `nextRunAt` (to the next cron
occurrence) and stamp `lastRunAt` *before* starting the batch — so the following minute's tick
sees no due row and cannot double-fire the same batch. This differs from the current
single-client path, which advances `nextRunAt` only after the run completes.

### 4.3 New MagnetOS MCP tools

Registered in `src/app/api/mcp/route.ts`; writers extract a shared helper in `src/lib/` reused
by any REST equivalent (per the templates pattern). Bump the tool count + grid in
`api-docs-content.tsx` and document in `MM-Task-Tracker.md`.

1. **`serp_search({ query, provider?, gl? })`** — routes to the configured SERP provider
   (default from admin setting; `MCP_SCRAPER` adapter calls `/harvest/sync` with `MCP_SCRAPER_KEY`).
   Returns normalized `organicResults[] { position, title, url, domain, snippet }`. Provider
   abstraction lives in `src/lib/serp/{index,providers/mcp-scraper}.ts`; adding a provider = one
   adapter + a dropdown entry.
2. **`list_forum_mentions({ clientAccountId })`** — returns `{ seenUrls: string[], services, city }`
   (the client's already-seen thread URLs for dedup + a services/city hint parsed from the hub row).
3. **`log_forum_mention({ clientAccountId, platform, threadUrl, snippet, service?, city?, query? })`**
   — upserts into `ForumMention` (unique-constraint dedup; returns `{ isNew }`), and **best-effort**
   mirrors new rows into the client's Google Sheet "Forum Mentions" tab via the reference skill's
   n8n 3-call sequence. Mirror failure never fails the DB write. Shared writer in
   `src/lib/forum-mentions/log.ts`.

Task creation reuses existing `search_projects` + `create_task` MCP tools (the run input carries
`clientAccountId` + `clientName` so the sidecar resolves the project — `Project.clientAccountId`
is `@unique`, so it is a direct lookup). If no project is linked, the run skips the task and says
so in its summary.

### 4.4 Sidecar skill folders (hybrid)

Both get the MagnetOS MCP wired once via `.mcp.json`:

- **`magnetos-runner`** — generic. `SKILL.md` states the available MCP tools + conventions and
  says "follow the user prompt." All specific logic comes from the editable MagnetOS
  `Skill.promptTemplate`. Enables new prompt-only scheduled per-client skills with zero sidecar
  redeploys.
- **`forum-mentions-finder`** — dedicated. `SKILL.md` carries the reference-doc steps (query
  building from injected `aiContext`, SERP via `serp_search`, filtering rules, dedup via
  `list_forum_mentions`, logging via `log_forum_mention`, task via `create_task`, and returning a
  short summary string). Git-versioned + auditable.

The MagnetOS `Skill` row's `claudeCodeSkillName` selects which folder runs.

### 4.5 Query building (in the sidecar run)

Up to **2 queries per client** (cap it — daily job, noise compounds), built from the client's
`aiContext` (services + primary city, extracted by the LLM):
1. `site:reddit.com "[primary city]" [primary service] (recommend OR "looking for" OR "who do you use" OR "anyone know a good")`
2. `site:facebook.com/groups [primary service] "[primary city]" (recommend OR "looking for")`

Use the client's actual service language (e.g. "garage door spring repair"), not generic
category names. Clients whose `aiContext` lacks services/location → the run returns
`skipped (no services on file)`; it does not guess.

### 4.6 Filtering rules (LLM, on the sidecar)

Keep a result only if the title/snippet reads like a genuine recommendation-ask — signal words:
"recommend", "looking for", "anyone know", "who do you use", "need a", "suggestions for", a
question mark near the service term. Discard business-listing pages, review-aggregator pages,
anything not actually on `reddit.com` or `facebook.com/groups/`, and tangential mentions.

### 4.7 Digest

After a fan-out batch, MagnetOS assembles ONE Discord message (via `notifyDiscord`) from the
per-client run summaries: total new threads, per-client breakdown, which clients got a task, and
a short "nothing new" note for quiet clients so the daily run is visibly alive. Zero new hits
across all clients → a one-line heartbeat instead of an empty digest.

---

## 5. Config, infra, admin surface

### Sidecar (one-time)
- Add `.mcp.json` → `${NEXT_PUBLIC_APP_URL}/api/mcp?api_key=<AgentAccessKey>`.
- Add the two skill folders (`magnetos-runner`, `forum-mentions-finder`).
- Env unchanged (`CLAUDE_CODE_OAUTH_TOKEN`, `SIDECAR_BEARER_TOKEN`).

### MagnetOS env additions (all missing-env = silent no-op)
- `MCP_SCRAPER_KEY` — MCP Scraper SERP provider.
- `DISCORD_WEBHOOK_FORUM_MENTIONS` — new notifier channel key.
- `N8N_SHEETS_WEBHOOK_BASE` — base URL for the Sheet-mirror n8n webhooks; unset → mirror skips,
  DB remains authoritative.

### Admin UI
- **`/agents/settings`** — SERP provider dropdown + key (default MCP Scraper), reusing the
  existing API-keys/System-Default section patterns.
- **`SkillSchedulesPanel`** (skill edit page) — new controls: `targetScope`
  (Single client / All active clients), `postDigest` toggle, `digestChannel`.

---

## 6. Testing

Jest (ts-jest), matching existing suites:
- `ForumMention` dedup: `log_forum_mention` returns `isNew:true` first time, `isNew:false` +
  swallowed unique-violation on repeat.
- `serp_search` MCP Scraper adapter: parses `organicResults` into the normalized shape; handles
  `status:captcha` retry as non-failure.
- Fan-out tick: `ALL_ACTIVE_CLIENTS` expands to one run per eligible client, skips clients with
  empty `aiContext`, and posts exactly one digest assembled from run summaries.
- `log_forum_mention` Sheet-mirror failure does not fail the DB write (mirror is best-effort).
- Digest assembly: correct grouping + heartbeat line on zero hits.

LLM filtering/query-building run on the sidecar and are verified by a manual test run, not unit
tests.

---

## 7. Out of scope (v1)

- **Auto-posting/commenting on threads — never build this** (explicitly forbidden).
- WhatsApp digest delivery (reference flags as future).
- A rich in-app `ForumMention` browser UI with `respondedAt` toggles (Sheet + tasks + digest
  suffice for v1; the column exists for later).
- Direct Google Sheets API mirror (use the existing n8n webhooks in v1).
- SERP providers beyond MCP Scraper (abstraction shipped; one adapter).
- Sub-daily scheduling precision.

---

## 8. Notes / dependencies

- The `CLAUDE_CODE` enum + `Skill.claudeCodeSkillName` migration gap noted in CLAUDE.md is
  **already closed** by migration `20260728141522_claude_code_and_client_ai_context`.
- Fan-out requires a migration to add the `ScheduledSkill` fields + make `clientId` nullable +
  the `ForumMention` table + `ScheduledScope` enum.
- Single Railway instance caveat applies (same as the existing cron scheduler): the per-minute
  tick + skill worker share one process. Multi-replica would need DB-level locking.
- Reuses: `notifyDiscord` (channel-keyed), the CLAUDE_CODE sidecar path (`sidecar.ts`),
  `SkillRun.clientAccountId` + `aiContext` injection (already built), the MCP write-helper
  extraction pattern.
