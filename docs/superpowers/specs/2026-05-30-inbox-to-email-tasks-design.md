# Inbox → MagnetOS Email Tasks Design

**Date:** 2026-05-30
**Status:** Draft — awaiting user review
**Branch target:** `ai_feature` (then merge to `staging`)

## Summary

Scan the shared company inbox (`info@magnetmarketingseo.com`) every 3 hours, detect real client requests / queries (skip newsletters, auto-replies, vendor noise), identify the MagnetOS project they belong to via a cheap-first matching cascade, and create tasks inside a new per-project **Email Tasks** subproject.

All AI work runs inside a **Cowork Routine** so it bills against the user's Claude Max subscription (not the Anthropic API). MagnetOS exposes only two small bearer-auth'd HTTP endpoints — no LLM logic lives inside MagnetOS for this feature.

## Goals

- Surface real client work that arrives via email into MagnetOS automatically.
- Use subscription tokens, not API credits, for all LLM work.
- Reuse the existing Kanban + subproject + Task surface — no new UI.
- Land tasks under the correct project even when the email mentions the company by a partial / abbreviated name.
- Aggressively drop noise: better to miss a real email than spam a project board with garbage.

## Non-goals (v1)

- Real-time push on email arrival. Scheduled 3h cadence only.
- Replies-as-comments threading. Replies in the same 3h window do append as comments; replies *across* runs are out of scope (the thread is already labeled triaged).
- Outbound replies sent from MagnetOS. Read-only ingest.
- Multi-mailbox support. Single `info@` only.
- "New client" / prospect bucket. Unmatched senders are simply left alone in Gmail.
- CLIENT-portal visibility. The Email Tasks board is team-only.
- Discord notifications for Client Requests or WhatsApp-imported tasks. The notifier helper is built channel-keyed from day 1 so those can be wired in later by just adding env vars + one-line call sites — but only the email-tasks channel ships in v1.

## Architecture

```
┌─────────────────────┐
│  Cowork scheduler   │  every 3h (cron: 0 */3 * * *)
└──────────┬──────────┘
           │ triggers
           ▼
┌─────────────────────────────────────────────────┐
│  Cowork Routine: "Inbox → MagnetOS Email Tasks" │
│  ┌─────────────────────────────────────────┐    │
│  │ 1. Gmail MCP: list unread since 24h     │    │
│  │ 2. For each thread:                     │    │
│  │    - skip noise filters                 │    │
│  │    - cheap match sender → project       │    │
│  │    - if match: LLM classify "is task?"  │    │
│  │    - if task: build draft               │    │
│  │ 3. POST drafts to MagnetOS              │    │
│  │ 4. Label processed Gmail threads        │    │
│  └─────────────────────────────────────────┘    │
└──────────┬──────────────────────────────┬───────┘
           │ HTTPS + bearer               │ Gmail API
           ▼                              ▼
┌──────────────────────┐         ┌─────────────────┐
│  MagnetOS HTTP API   │         │  info@magnet... │
│  /api/inbox/projects │         │   (Gmail)       │
│  /api/inbox/tasks    │         └─────────────────┘
└──────────┬───────────┘
           │ Prisma
           ▼
┌──────────────────────┐
│ Email Tasks          │  (new isEmailTasks subproject,
│ subproject → "New"   │   auto-created per project)
└──────────────────────┘
```

**Three actors with clear boundaries:**

| Actor | Responsibility |
|---|---|
| **Cowork routine** | All LLM work. Owns subscription cost. Fetches Gmail, matches, classifies, decides what's a task. |
| **MagnetOS HTTP API** | Data plane only. Returns project list. Accepts task drafts. Idempotency + dedup. |
| **Gmail** | Source of truth for inbox state. Processed threads get labeled `magnetos/triaged` — the state store, no MagnetOS DB needed for "what's seen." |

## Project matching cascade

For each candidate email, run tiers in order. Stop at first confident hit.

| Tier | Signal | Cost |
|---|---|---|
| 1 | Sender email exactly matches any `clientUser.email` on a project | Zero LLM |
| 2 | Sender domain (non-generic) matches the project's `websiteUrl` domain or linked `Client.websiteUrl` / `Client.contactEmail` domain | Zero LLM |
| 3 | LLM picks from the active-project list (with name + website + primary contact hints) | One LLM call only when 1 & 2 miss |

**Generic domains skipped at Tier 2:** `gmail.com`, `yahoo.com`, `outlook.com`, `hotmail.com`, `icloud.com`, `live.com`, `aol.com`, `proton.me`, `protonmail.com`.

**Tier 3 prompt shape:**

```
Email from: <from>
Subject: <subject>
Body: <body excerpt + signature>

Active projects:
- Acme Plumbing - SEO (acmeplumb.com, contact: Joe Smith)
- Garage Service Door LLC - Web Maintenance (garageservicedoor.com, contact: Bob Lee)
- ...

Which project does this email belong to? Return the exact project name
from the list above, or "unknown" if you're not confident.
```

The LLM handles truncation ("Garage Door LLC" → "Garage Service Door LLC"), abbreviation ("GSD"), casing, misspellings, and natural-language references. Strict prompt: any doubt → `unknown` → drop.

**Forwarded emails:** Tier 3 also scans the *quoted body* for an original `From:` line when the outer sender is the internal forwarder.

## Noise filters (before matching)

Drop and label-as-triaged any thread where:

- Sender matches: `noreply@*`, `no-reply@*`, `mailer-daemon@*`, `*@stripe.com`, `*@github.com`, `calendar-notification@google.com`, addresses ending in `newsletter` / `digest` / `notifications`
- Subject contains: `unsubscribe`, `newsletter`, `delivery status`, `out of office`, `auto-reply`
- `List-Unsubscribe` header is present (RFC-2369 signal for bulk mail)

These are pure string / header checks — zero LLM cost. Tunable in the routine prompt as Phase 1 dry-run reveals false positives or misses.

## "Is this a task?" classification

After matching, the LLM judges:

- **YES** if: client asks for work, asks a question, reports a problem, requests a change, or shares info needing a response.
- **NO** if: pure FYI, thank-you reply, automated confirmation, internal team chatter, sales pitch *to* us, vendor invoice.

NO → label as triaged, no task. YES → build the task draft.

## Task field mapping

| Task field | Source |
|---|---|
| `title` | LLM-generated, 5–10 words, imperative voice ("Update hero image on home page") |
| `description` | 2–4 sentence LLM summary + verbatim original excerpt + provenance footer (sender, Gmail link, timestamp, `🤖 Auto-imported from inbox`) |
| `requestCategory` | LLM-classified: `FEATURE` / `BUG` / `CONTENT` / `SEO_CONCERN` / `OTHER` |
| `priority` | LLM-inferred: `URGENT` for "ASAP/urgent/today", `HIGH` for explicit dates in next 3 days, `MEDIUM` default, `LOW` for "whenever" |
| `columnId` | "New" column of the project's Email Tasks subproject |
| `assigneeId` | `null` — team triages on the board |
| `dueDate` | `null` unless email states an explicit date |
| `sourceThreadId` | Gmail thread id — unique dedup key |
| `sourceMessageId` | Gmail message id |
| `sourceFromEmail` | normalized `From:` address |
| `sourceUrl` | `https://mail.google.com/mail/u/0/#inbox/<threadId>` |

## MagnetOS HTTP surface

Both endpoints behind bearer-token auth via a new `INBOX_API_TOKEN` env var. Single secret, simple. Generate via `openssl rand -hex 32`.

### `GET /api/inbox/projects`

Returns active projects (excludes archived). Cached server-side for 5 minutes (routine hits this once per run).

**Response 200:**
```json
[
  {
    "id": "ck...",
    "name": "Garage Service Door LLC - Web Maintenance",
    "domains": ["garageservicedoor.com"],
    "clientUserEmails": ["bob@garageservicedoor.com"],
    "websiteUrl": "https://garageservicedoor.com",
    "primaryContactName": "Bob Lee"
  }
]
```

`primaryContactName` is `Project.clientUsers[0].name` (first linked CLIENT user) if any, else `null`. Used only as a Tier 3 LLM hint.

`domains` is the deduped union of:
- Domain of `Project.linkedClient.websiteUrl` (via `ClientProjectLink`)
- Domain of `Project.linkedClient.contactEmail`
- Domains of `Project.linkedClient.ccEmails[]`

Generic domains filtered out.

### `POST /api/inbox/tasks`

Idempotent on `sourceThreadId`.

**Request body:**
```json
{
  "projectId": "ck...",
  "title": "Investigate water leak at showroom front display",
  "description": "Bob reported water dripping near the front display...",
  "requestCategory": "BUG",
  "priority": "HIGH",
  "sourceThreadId": "1892f...",
  "sourceMessageId": "1892g...",
  "sourceFromEmail": "bob@garageservicedoor.com",
  "sourceUrl": "https://mail.google.com/mail/u/0/#inbox/1892f..."
}
```

**Response:**
- `201 { taskId, alreadyExisted: false }` — new task created
- `200 { taskId, alreadyExisted: true }` — thread already imported; the new `sourceMessageId` is appended as a Comment on the existing task

**Server-side actions:**
1. `requireInboxApiToken(req)` — bearer auth
2. `ensureEmailTasksSubproject(projectId)` — lazy-create the subproject if missing
3. Find "New" column (first by position)
4. Upsert task on `sourceThreadId` unique index
5. If pre-existing, append message as comment from a synthetic "Email Bot" user
6. On success (only when `alreadyExisted === false`), fire `notifyDiscord("email-tasks", payload)` — see Discord Notifications section. Failure is logged but does NOT roll back the task.

## Discord notifications

A small channel-keyed notifier lives at `src/lib/notifications/discord.ts`.

### Public API

```ts
type DiscordChannelKey = "email-tasks" | "client-requests" | "whatsapp-tasks";

export async function notifyDiscord(
  channel: DiscordChannelKey,
  payload: DiscordPayload
): Promise<void>;
```

### Channel → webhook resolution

Each channel resolves to a Discord webhook URL via env var:

| Channel | Env var | v1 status |
|---|---|---|
| `email-tasks` | `DISCORD_WEBHOOK_EMAIL_TASKS` | shipped |
| `client-requests` | `DISCORD_WEBHOOK_CLIENT_REQUESTS` | not wired (future) |
| `whatsapp-tasks` | `DISCORD_WEBHOOK_WHATSAPP_TASKS` | not wired (future) |

If the env var for a channel is missing, `notifyDiscord` **silently no-ops** (logs a debug line, doesn't throw). This is critical — task creation must never fail because Discord is misconfigured or down.

### Message shape (Discord embed)

Posted via the webhook with an `embeds[]` payload:

```json
{
  "embeds": [{
    "title": "📧 New email task — Garage Service Door LLC",
    "description": "**Investigate water leak at showroom front display**\n\nBob reported water dripping near the front display, asking for someone to take a look this week.",
    "color": 15158332,
    "fields": [
      { "name": "Category", "value": "🐞 BUG", "inline": true },
      { "name": "Priority", "value": "🔴 HIGH", "inline": true },
      { "name": "From", "value": "bob@garageservicedoor.com", "inline": false }
    ],
    "url": "https://magnetos.app/projects/<projectId>/tasks/<taskId>",
    "footer": { "text": "MagnetOS · Email Tasks · 🤖 Auto-imported" },
    "timestamp": "2026-05-30T14:00:00Z"
  }]
}
```

`color` is set per priority (URGENT red, HIGH orange, MEDIUM blue, LOW gray).

Clicking the embed title opens the task in MagnetOS.

### Failure handling

- Discord 5xx / network error → `console.error` + return. Don't retry, don't throw.
- Discord 4xx (bad URL / revoked webhook) → `console.error` + return. Admin notices via missing notifications, rotates the URL.
- Notifier wrapped in `try/catch` at the call site — task creation succeeds regardless.

### Why server-side (not routine-side)

- Webhook URL lives in MagnetOS env vars — never exposed in the Cowork routine config.
- Single source of truth for Discord formatting — when we later add WhatsApp-imported tasks, they reuse `notifyDiscord("whatsapp-tasks", ...)` with no changes to the routine.
- Routine stays focused on classification + matching, not notification plumbing.

## Schema changes

```prisma
model Subproject {
  // ...existing...
  isEmailTasks Boolean @default(false)
}

model Task {
  // ...existing...
  sourceThreadId  String? @unique
  sourceMessageId String?
  sourceFromEmail String?
  sourceUrl       String?
}
```

Migration: `add_email_tasks_subproject_and_source_tracking`.

## File layout

```
src/
  app/api/inbox/
    projects/route.ts          # GET — bearer auth, 5min cache
    tasks/route.ts             # POST — bearer auth, idempotent, fires Discord
  lib/
    email-tasks/
      ensure-subproject.ts     # mirrors lib/client-tickets/ensure-subproject.ts
      auth.ts                  # bearer-token check helper
    notifications/
      discord.ts               # channel-keyed Discord notifier
      discord-formatters.ts    # per-channel embed builders (email-tasks now;
                               # client-requests + whatsapp-tasks stubs/future)
prisma/
  schema.prisma                # +1 Subproject flag, +4 Task fields
  migrations/
    <ts>_add_email_tasks_subproject_and_source_tracking/migration.sql
docs/superpowers/specs/
  2026-05-30-inbox-to-email-tasks-design.md   # this file
```

External (not in repo):
- The Cowork routine itself, configured at `claude.ai/code/routines`. Prompt is reproduced in the implementation plan and pasted into the routine UI.

## Error handling

| Failure | Behavior |
|---|---|
| MagnetOS 5xx | Routine retries POST 2× with backoff. Still failing → log to run summary, do NOT label Gmail thread → next run retries naturally. |
| MagnetOS 401/403 | Hard-fail the run, surface in summary. (Token rotated?) |
| Gmail MCP error mid-batch | Process what we have, log the rest in `errors[]`, exit clean. |
| Matched project has no Email Tasks subproject | `ensureEmailTasksSubproject(projectId)` creates it transactionally. |
| Two messages, same thread, same window | First POST creates task; second POST sees `alreadyExisted: true` → appends as comment. |
| Network retry → duplicate POST | Idempotent via `sourceThreadId` unique index. |
| `INBOX_API_TOKEN` missing | Routine refuses to start, errors out. |
| Tier 3 LLM returns "unknown" | Drop, do NOT label → next run gets another shot. |
| `DISCORD_WEBHOOK_EMAIL_TASKS` missing | Notifier silently no-ops. Task still created. Log debug line. |
| Discord webhook returns 4xx/5xx | `console.error`, do NOT throw, do NOT retry. Task still created. |

## Observability

Three layers, no new UI:

1. **Routine summary JSON** at end of every run:
   ```json
   { "scanned": 23, "skipped_noise": 14, "no_match": 2,
     "not_a_task": 4, "tasks_created": 3, "errors": [] }
   ```
   Cowork stores routine run history — scrollable post-hoc.

2. **Per-task footer** — every imported task description ends with `🤖 Auto-imported from inbox · <timestamp>`. Team sees provenance at a glance in the task modal.

3. **Gmail label `magnetos/triaged`** — anything the routine processed (kept or dropped) gets labeled. Anything unlabeled was either unseen or unmatched. Audit by filtering Gmail for `-label:magnetos/triaged`.

## Security

- `INBOX_API_TOKEN` is a single static bearer secret, set as a Railway env var and as a secret in the Cowork routine. Rotate by regenerating + updating both ends.
- API endpoints reject any request without the exact token (constant-time compare).
- Endpoints sit at `/api/inbox/*` — not behind NextAuth. Token is the only auth.
- `sourceFromEmail` stored verbatim — no PII redaction (it's already in MagnetOS via existing channels).
- No HTML rendering of email body — stored as plain text in `description` to avoid stored-XSS via email content.

## Rollout

Phased so problems are caught before they pollute boards.

1. **Phase 0 — Schema + endpoints + helpers** (1 dev session)
   Migrate. Build the two API routes. Build `ensureEmailTasksSubproject`. Build `notifyDiscord` channel-keyed helper + `email-tasks` formatter. Verify task POST + Discord ping with curl + a test Discord webhook. No routine yet.

2. **Phase 1 — Dry-run routine** (1 day observation)
   Build the Cowork routine in **report-only** mode: full classification + match, but instead of POSTing, output the JSON plan in the run summary. Run manually 3–5 times against the real inbox. Tune noise filters + classifier prompt based on what comes out.

3. **Phase 2 — Live, narrow scope** (1 week observation)
   Flip to live mode. Cap at 5 emails per run. Schedule every 6h. Watch what lands on the boards.

4. **Phase 3 — Full cadence**
   Bump to every 3h. Lift per-run cap to 50.

5. **Phase 4 — Optional later**
   - Cross-run reply threading (replies become comments on existing tasks even after the thread is labeled)
   - "Unlinked project" warning POST so admins know which Clients still need a Project link
   - Slack / WhatsApp ping for the unmatched bucket if the "drop silently" policy proves too quiet
   - Multi-mailbox support

## Open questions / future considerations

- **Cowork run cap**: Max plan is 15 routine runs/day. Schedule uses 8/day, leaving headroom. If we ever go to hourly (24/day) we'd need to upgrade or batch.
- **Project name list size at Tier 3**: with 30–50 active projects, the prompt list is small (~2k tokens). At 200+ projects we'd want to pre-filter by domain similarity before passing the list.
- **CLIENT users**: the Email Tasks subproject is team-only. If you later want clients to see their own emailed tasks, add the same CLIENT-access carve-outs the Client Requests board uses.

## What's explicitly out of scope

- Real-time push on email arrival (use Phase 4 webhook + n8n if ever needed)
- Outbound reply from MagnetOS
- AI-generated reply drafts
- Multi-mailbox / multi-account Gmail
- Auto-assigning a task to a team member based on category
- Sentiment / urgency analysis beyond the simple priority bucket
