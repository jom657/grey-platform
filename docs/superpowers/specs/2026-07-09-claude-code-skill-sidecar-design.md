# Claude Code Skill Sidecar — Design Spec

**Date:** 2026-07-09
**Status:** Draft for review
**Scope:** v1 — one skill (`gbp-post-writer`) end-to-end
**Author:** Jom (paired with Claude)

---

## 1. Goal & constraints

Let internal team members trigger a **Claude Code skill** from the MagnetOS UI. The skill runs headlessly on a sidecar service (via the `claude` CLI), authenticated against our **Max subscription** so it draws from the subscription's *programmatic* usage rather than the pay-per-token Anthropic API. Progress streams back into the MagnetOS UI live.

**Hard constraints (from research + decisions):**

- **Internal use only.** Anthropic's Feb-2026 terms restrict subscription OAuth tokens to Claude Code / claude.ai; using them behind a *client-facing product* would violate the Consumer ToS. This feature is team-facing tooling only. If it is ever wired into a client-facing surface, revisit and switch to API-key billing (Agent SDK).
- **Subscription billing is capped.** Programmatic use (`claude -p`) draws from a separate monthly credit (~$100/mo Max 5× / ~$200/mo Max 20×, at API list prices, no rollover — figures per third-party reporting, confirm against Anthropic's official billing page). Size v1 volume to sit well inside this. Past the cap it stops or overages at API rates.
- **Must use the CLI, not the Agent SDK.** The Agent SDK only accepts `ANTHROPIC_API_KEY` (API billing). Only the `claude` CLI with `CLAUDE_CODE_OAUTH_TOKEN` (from `claude setup-token`) bills against the subscription.
- **Single Railway instance.** The live-progress broadcaster is in-memory; it relies on the worker and the SSE route sharing one Node process — same single-instance assumption as the existing node-cron scheduler.

**Non-goals for v1:** generic no-input-code skill authoring, in-builder Test Run for `CLAUDE_CODE` skills, cost-in-dollars attribution, multi-instance/HA, arbitrary skill dispatch beyond the one registered skill.

---

## 2. Architecture

```
Browser ──EventSource────────────▶ /api/agents/skills/runs/[runId]/events   (MagnetOS, Railway)
   │  click "Run"                          ▲ push
   ▼                                       │
 runSkill() server action                  │ broadcastRunEvent(runId, evt)
   │ create SkillRun (QUEUED)              │
   ▼                                        │
 skill-run BullMQ queue ──job──▶ skill.worker ──▶ executeSkill(runId)
                                                      │  skillType === CLAUDE_CODE
                                                      ▼
                                            executeClaudeCodeSkill(run, input)
                                                      │  POST /run  (Bearer)
                                                      ▼
                                       ┌───────────────────────────────────────┐
                                       │  Sidecar  @ 31.220.63.80 (VPS)         │
                                       │  Fastify: POST /run → SSE stream-json  │
                                       │  spawns: claude -p --output-format …   │
                                       │  cwd = repo checkout w/ .claude/skills │
                                       │  env  = CLAUDE_CODE_OAUTH_TOKEN        │
                                       └───────────────────────────────────────┘
```

Three components: **(A) the sidecar** (new, on the VPS), **(B) MagnetOS changes** (schema + executor branch + broadcaster + UI), **(C) the GBP-post-writer skill** (a Claude Code `SKILL.md` on the sidecar + a `Skill` row in MagnetOS).

> **VPS note:** The sidecar runs on a **separate box** (`31.220.63.80`), distinct from the Postgres VPS (`145.79.0.25`). Exposed to MagnetOS at `https://api.magnetos.io`.

---

## 3. Component A — Sidecar service

A small standalone **Fastify (Node/TS)** service on the VPS. Deliberately dumb: no database, no business logic, no knowledge of MagnetOS models. It exists to (1) authenticate the caller, (2) run `claude -p`, (3) stream the CLI output back as SSE.

**Repo layout (new, separate from the Next.js app):**
```
claude-sidecar/
  src/server.ts        # Fastify app + POST /run
  src/run.ts           # spawn claude, parse stream-json, emit SSE
  src/auth.ts          # constant-time bearer check (mirrors checkInboxApiToken)
  package.json
  .env                 # CLAUDE_CODE_OAUTH_TOKEN, SIDECAR_BEARER_TOKEN, PORT, SKILLS_REPO_DIR
```

The `claude` CLI is installed globally on the VPS (`npm i -g @anthropic-ai/claude-code`). A **repo checkout** on the VPS (`SKILLS_REPO_DIR`) holds `.claude/skills/` + a CLAUDE.md context file; the CLI runs with `cwd` set there so it auto-loads skills and memory. Updating a skill = commit + `git pull` on the VPS (manual for v1).

**Endpoint:**
```
POST /run
  Headers: Authorization: Bearer <SIDECAR_BEARER_TOKEN>
  Body:    { runId: string, skillName: string, prompt: string }
  Resp:    200, Content-Type: text/event-stream
           SSE frames, each `data: <json>\n\n`, forwarding the CLI's
           --output-format stream-json events verbatim, plus a final
           { type: "done", result, usage?, durationMs } or
           { type: "error", message } frame.
```

**Run logic (`run.ts`):**
```ts
const child = spawn("claude", [
  "-p", prompt,
  "--output-format", "stream-json",
  "--verbose",
], {
  cwd: process.env.SKILLS_REPO_DIR,
  env: { ...process.env, CLAUDE_CODE_OAUTH_TOKEN: process.env.CLAUDE_CODE_OAUTH_TOKEN },
})
// read child.stdout line-by-line (JSONL) → forward each parsed event as an SSE frame
// on close: emit terminal done/error frame, end the response
```
A hard timeout (default 120s, configurable) kills the child and emits an error frame so a hung agent can't wedge the connection. The `skillName` is currently informational (the prompt already instructs Claude which skill to use); it's carried for logging/forward-compat.

**Deploy:** runs under `pm2` (or a systemd unit) on the VPS, restart-on-boot. Behind a reverse proxy — see §7.

---

## 4. Component B — MagnetOS changes

### 4.1 Schema (Prisma)

Add one enum value and one nullable column (migration required):

```prisma
enum SkillType {
  BUILT_IN
  PROMPT_ONLY
  HTTP
  CHAIN
  CLAUDE_CODE   // NEW
}

model Skill {
  // ...existing...
  claudeCodeSkillName String?   // NEW — target Claude Code skill on the sidecar (e.g. "gbp-post-writer")
}
```

Everything else on `Skill` is reused as-is: `promptTemplate` (the instruction sent to the CLI, with `{{var}}` fill), `inputSchema` (drives the run form), `sampleInput`, `maxExecutionMs` (passed to the sidecar as the timeout). `SkillRun` is reused unchanged — `output` holds the final text, `status`/`durationMs`/`error` as today, `tokensUsed` optionally populated from the CLI's usage, **`costCents` stays null** (no per-call dollar figure under subscription billing).

### 4.2 Executor branch

In `src/lib/agents/skills/executor.ts`, add a branch to `executeSkill`:
```ts
} else if (run.skill?.skillType === 'CLAUDE_CODE') {
  result = await executeClaudeCodeSkill(run, input)
}
```
New `executeClaudeCodeSkill(run, input)`:
1. Fill `run.skill.promptTemplate` with `input` (reuse the existing template-fill helper used by `executePromptSkill`).
2. `broadcastRunEvent(run.id, { type: 'started' })`.
3. `POST ${CLAUDE_SIDECAR_URL}/run` with `Authorization: Bearer ${CLAUDE_SIDECAR_TOKEN}`, body `{ runId, skillName: run.skill.claudeCodeSkillName, prompt }`.
4. Consume the response SSE stream; for each frame call `broadcastRunEvent(run.id, frame)` so the browser sees it live.
5. On the terminal `done` frame, return `SkillOutput` (`{ text, ... }`) — the caller (`executeSkill`) already persists it to `SkillRun` and stamps `durationMs`. On `error`, throw so the existing failure path records `status=FAILED` + `error`.

No changes needed to the queue, worker, job-add, or Redis-down inline fallback — the new branch runs inside the exact same `executeSkill` path they already drive.

### 4.3 Live-progress broadcaster (new)

`src/lib/agents/skills/run-broadcaster.ts` — mirrors `src/lib/whatsapp/broadcaster.ts` (push, not poll):
```ts
const channels = new Map<string, Set<SSEController>>()   // runId → subscribers
export function subscribeRun(runId, ctrl) { ... }
export function unsubscribeRun(runId, ctrl) { ... }
export function broadcastRunEvent(runId, event) { ... }   // enqueue to every subscriber
```
SSE route `src/app/api/agents/skills/runs/[runId]/events/route.ts` (`dynamic = 'force-dynamic'`): auth via `auth()` (ADMIN/MANAGER, matching the existing queue-events route), subscribe the controller to the runId channel, unsubscribe on close. Works because the worker and the route share one process (single Railway instance) — documented caveat.

> Distinct from the existing `/api/agents/queue/events` route, which *polls* `getRecentRuns()` every 3s for the runs table. That stays as-is for the list view; the new push route powers the live single-run stream.

### 4.4 UI

- **SkillBuilder** (`src/components/agents/SkillBuilder.tsx`): add `CLAUDE_CODE` as a type option with a single type-specific field — **"Claude Code skill name"** (`claudeCodeSkillName`) — plus the shared prompt-template + input-variable editors (reused). Validation: `createSkill`/`updateSkill` require `claudeCodeSkillName` non-empty when type is `CLAUDE_CODE`.
- **Run trigger:** the run form (built from `inputSchema`, same as the Test Run panel) calls `runSkill()` → returns `{ skillRunId }`, then the UI opens `new EventSource('/api/agents/skills/runs/${skillRunId}/events')` and renders frames live (assistant text, tool calls via the existing `ToolCallCard`, final result). On the `done`/`error` frame it closes the stream and shows the persisted result.
- In-builder synchronous **Test Run** is **out of scope for v1** for this type (it's async/streaming); testing is via the real run path.

---

## 5. Component C — the `gbp-post-writer` skill

Two artifacts.

### 5.1 Claude Code skill (on the sidecar)

`.claude/skills/gbp-post-writer/SKILL.md` in the VPS repo checkout. Encodes Google Business Profile best practices so the model produces publishable posts:

- **Length:** ≤ 1,500 characters; aim for 150–300 words, front-load the hook in the first ~100 chars (GBP truncates).
- **Structure:** hook → value/detail → single clear call-to-action.
- **CTA button:** suggest one of Google's button types (Learn more / Call now / Book / Order online / Buy / Sign up) matching the post intent.
- **Local SEO:** weave in the business's service/location keywords naturally; no keyword stuffing.
- **Google policy hygiene:** no phone numbers in the body (Google rejects them), minimal emojis, no all-caps spam, no unsupported claims.
- **Post-type awareness:** `update` (What's New), `offer` (include validity + terms line), `event` (include date/time framing).
- **Output format:** the post body, then a short line `Suggested CTA button: <type>`, then `Character count: <n>`.

### 5.2 MagnetOS `Skill` row

Seeded (or created via SkillBuilder) with:
- `skillType = CLAUDE_CODE`, `claudeCodeSkillName = "gbp-post-writer"`
- `inputSchema`:
  - `businessName` (string, required)
  - `postType` (string, required) — one of `update` | `offer` | `event`
  - `topic` (string, required) — what the post is about (the update / offer details / event details)
  - `keywords` (string, optional) — target keywords / service area for local SEO
  - `callToAction` (string, optional) — preferred button type
- `promptTemplate`:
  > Use the gbp-post-writer skill to write a Google Business Profile **{{postType}}** post for **{{businessName}}**. Topic: {{topic}}. Target keywords / service area: {{keywords}}. Preferred call-to-action: {{callToAction}}. Return the post body, a suggested CTA button, and the character count.
- `output`: final assistant text captured to `SkillRun.output` as `{ text }`.

---

## 6. End-to-end flow

1. Team member opens the GBP-post-writer skill, fills the form (business, post type, topic, keywords, CTA), clicks **Run**.
2. `runSkill()` creates a `SkillRun` (QUEUED) and adds an `execute-skill` job to the `skill-run` queue (inline fallback if Redis is down).
3. UI subscribes to `/api/agents/skills/runs/[runId]/events`.
4. Worker → `executeSkill` → `executeClaudeCodeSkill` fills the prompt, POSTs to the sidecar.
5. Sidecar spawns `claude -p … --output-format stream-json` in the skills checkout; streams JSONL back.
6. `executeClaudeCodeSkill` relays each frame via `broadcastRunEvent` → browser renders live.
7. Terminal frame → `SkillRun` persisted (output, durationMs, status), stream closes, final post shown.

---

## 7. Security & ops

- **MagnetOS → sidecar auth:** shared secret. Sidecar validates the `Authorization: Bearer` header with a **constant-time compare** (mirror `checkInboxApiToken` in `src/lib/email-tasks/auth.ts`). MagnetOS sends `CLAUDE_SIDECAR_TOKEN`; sidecar checks `SIDECAR_BEARER_TOKEN`.
- **Exposure:** the sidecar is reached at the **`api.magnetos.io`** subdomain — never a raw public port. **Recommended: Cloudflare Tunnel** (DNS on Cloudflare, `cloudflared` on the VPS, zero inbound ports opened, TLS terminated at the edge). **Fallback:** if DNS isn't on Cloudflare, a Caddy reverse proxy on the VPS with auto-TLS (Let's Encrypt) and the subdomain's A record → `31.220.63.80`. Either way the bearer token is the gate; Railway egress IPs aren't static, so an IP allowlist is impractical. *(Optional: a more specific name like `claude-sidecar.magnetos.io` avoids future collision if `api.magnetos.io` later fronts a general public API.)*
- **Subscription token:** `CLAUDE_CODE_OAUTH_TOKEN` from `claude setup-token`, ~1-year lifespan. **Set a calendar reminder to re-run before expiry** — otherwise the sidecar silently starts failing. Store only in the sidecar `.env`, never in the Railway app.
- **Secrets never cross to the browser:** `claudeCodeSkillName`, prompts, and the sidecar URL/token all stay server-side; the browser only ever sees run events.
- **Timeout:** sidecar enforces `maxExecutionMs` (killing the child), so a hung run fails cleanly instead of holding the SSE open forever.

---

## 8. Environment variables

**MagnetOS (Railway):**
```env
CLAUDE_SIDECAR_URL="https://api.magnetos.io"       # subdomain → sidecar on the VPS
CLAUDE_SIDECAR_TOKEN="<shared secret>"             # sent as Bearer
```

**Sidecar (VPS):**
```env
PORT=8787
SIDECAR_BEARER_TOKEN="<same shared secret>"
CLAUDE_CODE_OAUTH_TOKEN="<from claude setup-token>"
SKILLS_REPO_DIR="/opt/claude-sidecar/skills-repo"  # holds .claude/skills + CLAUDE.md
```

Missing `CLAUDE_SIDECAR_URL`/`TOKEN` on MagnetOS → `CLAUDE_CODE` runs fail fast with a clear error (same graceful-config-gap posture as other integrations).

---

## 9. Error handling & fallbacks

- **Redis down:** existing inline `executeSkill` fallback still applies — the run executes synchronously in the request path (acceptable for low volume).
- **Sidecar unreachable / non-2xx:** `executeClaudeCodeSkill` throws → `SkillRun` recorded `FAILED` with the error; UI shows it.
- **CLI error / timeout:** sidecar emits an `error` frame; relayed and persisted as `FAILED`.
- **Subscription credit exhausted / rate-limited:** surfaces as a CLI error frame → `FAILED` with the message. (Future: detect and show a friendlier "monthly programmatic credit reached" banner.)

---

## 10. Testing

- **Unit:** template-fill for the GBP prompt; sidecar auth check (valid/invalid/missing bearer, constant-time); stream-json frame parser (partial lines, malformed JSON, terminal frames).
- **Integration (sidecar):** POST /run with a stubbed `claude` binary emitting canned JSONL → assert SSE frames + terminal frame.
- **Integration (MagnetOS):** `executeClaudeCodeSkill` against a mock sidecar → assert broadcast events fire and `SkillRun` is persisted correctly on success + failure.
- **Manual:** run the real GBP-post-writer against a real business, verify a publishable post streams in live in both light and dark mode.

---

## 11. Out of scope (v1)

- Generic/arbitrary Claude Code skill dispatch beyond the one registered skill.
- In-builder synchronous Test Run for `CLAUDE_CODE` skills.
- Cost-in-dollars attribution / credit-usage metering in the UI.
- Multi-instance / HA broadcaster (needs Redis pub/sub or DB-backed streaming).
- Automated skill sync to the VPS (manual `git pull` for v1).
- Client-facing exposure of this skill (ToS boundary).
- Scheduled/unattended `CLAUDE_CODE` runs (the existing `ScheduledSkill` path can adopt this later).

---

## 12. Open questions / follow-ups

1. ~~Confirm the VPS at `31.220.63.80` is a separate box.~~ **Resolved:** separate box, exposed at `api.magnetos.io`.
2. Confirm the exact subscription programmatic-credit figures against Anthropic's official billing page before relying on them operationally. *(open)*
3. ~~Reverse-proxy choice.~~ **Resolved:** `api.magnetos.io` subdomain, Cloudflare Tunnel preferred (Caddy+TLS fallback).
4. Where should the sidecar's skills repo live / how do we want to sync it (dedicated repo vs a checkout of this one)? *(open — decide during planning)*
