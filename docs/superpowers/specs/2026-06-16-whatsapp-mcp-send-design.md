# WhatsApp Send via MCP + REST (v1) — Design

**Status:** Draft
**Date:** 2026-06-16
**Author:** Jom + Claude

## Problem

Team members use Claude Code (and other automation tools like n8n, cron jobs, scheduled scripts) to summarize work, generate client updates, and coordinate deliverables. Today the only path from those tools into a client's WhatsApp is: copy the AI's output → open MagnetOS → paste into the composer → send. That's manual, breaks the automation loop, and doesn't scale to the recurring "send Acme their weekly summary" use case. The MagnetOS chat composer already sends via Whapi cleanly; we need the same send path exposed as an MCP tool + REST endpoint so external tools can trigger it directly.

## Goal

Ship v1 of an authenticated, rate-limited WhatsApp send surface that:

- Exposes a `send_whatsapp_message` MCP tool for Claude Code sessions
- Exposes an equivalent REST endpoint `POST /api/ext/whatsapp/send-message` for non-MCP callers
- Includes a discovery tool `list_clients_with_whatsapp` so callers can translate human-readable client names to the ID needed to send
- Reuses the existing composer's send path (provider abstraction, DB writes, SSE broadcast) so agent sends behave exactly like human sends in every downstream surface

Callers reference a target by either `clientId` (from the Agents module) or `projectId`; both resolve to the same underlying `WhatsappGroup` row through the existing `ClientProjectLink` join.

## Non-goals (v1)

- **Media (images, PDFs, voice)** — text-only. Follow-up feature once send is battle-tested.
- **Read tools** (`list_recent_messages`, `get_message`, `search_messages`) — send-only in v1. Read scope adds meaningful attack surface if a key leaks; agents run blind but that's an acceptable v1 constraint.
- **Per-key custom sender labels** — attribution is fixed to the API key creator's user name (`{User.name} (via Claude Code)`). No `AgentAccessKey.senderName` column.
- **Per-key configurable rate limits** — hard-coded 3/min and 20/hour per (key × client).
- **Async / scheduled sends** — synchronous only. Caller waits for Whapi's 2xx.
- **Delivery-status broadcasts** — the send returns as soon as Whapi accepts (same as composer). No later "✓✓ delivered / read" webhook re-broadcast to the tool caller.
- **1:1 DMs to individual contacts outside a group** — group-only, same constraint as the composer.
- **Downstream feature-flagged rollout** — no need; unauthenticated callers already can't hit these endpoints.

## Decisions (summary)

| Decision | Choice |
|---|---|
| Scope | **Send-only.** Text messages to a group. |
| Addressing | **Accept `clientId` OR `projectId`** on each call; at least one required. |
| Modality | **Text-only** (1..4000 chars). No media in v1. |
| Attribution (DB `senderName`) | **`${keyCreator.name} (via Claude Code)`** — resolved server-side from `AgentAccessKey.createdBy`. Email prefix if name is null. |
| Rate limits | **3/min and 20/hour** per (key × resolvedClientId), sliding window. Redis primary, in-memory Map fallback when Redis is down. |
| Surface | **Both MCP + REST**, thin wrappers over one shared internal function. |
| Discovery | **`list_clients_with_whatsapp` MCP tool + `GET /api/ext/whatsapp/clients` REST endpoint.** Returns clients whose linked project has a `WhatsappGroup`. |
| Auth | Reuses existing `AgentAccessKey` bearer flow (`validateApiKey` helper). No new auth infra. |
| Both-IDs behavior | If caller passes both `clientId` AND `projectId` that resolve to different groups: throw `AmbiguousTargetError`. If they resolve to the same group: OK. |

## Architecture

```
Claude Code ──────────► MCP tool: send_whatsapp_message ─┐
                                                          │
n8n / cron / scripts ──► REST: POST /api/ext/whatsapp/    │
                              send-message                │
                                                          ▼
                                    ┌────────────────────────────────┐
                                    │ sendViaAgentKey({              │
                                    │   apiKey, clientId?, projectId?│
                                    │   body, mentions?              │
                                    │ })                             │
                                    └────────────────────────────────┘
                                                    │
                        ┌───────────────────────────┼───────────────────────────┐
                        ▼                           ▼                           ▼
                validate + resolve         rate-limit check            reuse existing
                target group               (Redis or in-mem)           provider abstraction
                (client|project → WA)                                  (Whapi / Baileys)
                                                    │
                                                    ▼
                                    ┌────────────────────────────────┐
                                    │ prisma.whatsappMessage.create({│
                                    │   isOutbound: true, ...        │
                                    │ }) + broadcastMessage(SSE)     │
                                    └────────────────────────────────┘
                                                    │
                                                    ▼
                                    { ok: true, messageId, groupName }
```

Nothing below the `sendViaAgentKey` call is new — same provider, same DB model, same SSE broadcaster the composer uses. That's the whole design point: one send path, three trigger surfaces (composer, MCP, REST).

## Auth + rate limiting

**Auth.** Reuses the existing `AgentAccessKey` bearer flow. The helper `validateApiKey(request)` in `src/lib/api-auth.ts` reads the `Authorization: Bearer <key>` header, looks up the row, and stamps `lastUsedAt`. For MCP config compatibility (some clients can't set custom headers), a `?api_key=<key>` query fallback is accepted — same as the existing `/api/mcp` route.

The bearer token here has full send capability across every client whose linked project has a WA group. There's no per-key scoping in v1. Treat these keys as high-privilege — rotate on suspected leak.

**Rate limiting.** Two rolling windows per (API key ID × resolved client ID):

- **3 sends per rolling 60 seconds**
- **20 sends per rolling 3600 seconds**

Implementation is a sliding-window counter in `src/lib/whatsapp/agent-send-rate-limit.ts`:

- **Primary store: Redis.** Key: `wa-send:${keyId}:${clientId}`. Value: sorted set of unix-second timestamps. On each check: `ZREMRANGEBYSCORE key -inf (now-3600)` → `ZCARD` → return if over. Otherwise `ZADD now now` and return OK. Uses the same Redis connection the CRM webhook queue uses.
- **Fallback: in-memory `Map<string, number[]>`.** Same window semantics, per-instance state. Loses correctness across Railway replicas (fine — MagnetOS is single-replica per CLAUDE.md).

On limit exceeded: `sendViaAgentKey` throws a typed `RateLimitError` with `retryAfterSec`. The tool/route wrappers catch it and return:

```json
{ "ok": false, "error": "Rate limit: 3/min exceeded. Retry after 42s.", "retryAfterSec": 42 }
```

HTTP status for the REST wrapper: `429 Too Many Requests`.

Rate limiting happens AFTER auth resolves the key ID and AFTER target resolution locks in the `resolvedClientId`. That way anonymous callers can't burn quota against a key, and both `clientId=X` and `projectId=<X's project>` share the same bucket.

## Tools & endpoints

### MCP tool 1 — `send_whatsapp_message`

**Registered in:** `src/app/api/mcp/route.ts` via `server.tool(name, description, inputSchema, handler)` — matches the existing 28-tool pattern.

**Description:**
> Send a text message to a client's linked WhatsApp group. Provide either `clientId` (from the Agents module) OR `projectId`; both are accepted. Body supports @<phone> mentions. Rate-limited to 3 sends/min and 20 sends/hour per client. Returns the message row id on success.

**Input schema (Zod):**

```ts
{
  clientId: z.string().optional().describe("Client ID from the Agents module (either this or projectId required)"),
  projectId: z.string().optional().describe("Project ID (either this or clientId required)"),
  body: z.string().min(1).max(4000).describe("Message body. Supports @<phone> mentions."),
  mentions: z.array(z.string()).optional().describe("Optional explicit list of phone numbers to mention"),
}
```

**Success response:**
```json
{
  "ok": true,
  "messageId": "cln_...",
  "groupName": "Acme Support"
}
```

**Error responses (all `ok: false`):**
- Missing both IDs: `"Provide either clientId or projectId"`
- Client/project not found: `"Client not found"` / `"Project not found"`
- No WA group linked: `"Project has no WhatsApp group linked"`
- Ambiguous target: `"clientId and projectId resolve to different groups"`
- Rate-limited: `"Rate limit: 3/min exceeded. Retry after Xs."` (also has `retryAfterSec`)
- Provider not `whapi`: `"Outbound is only available when WHATSAPP_PROVIDER=whapi"`
- Empty body / too long: `"Message body is empty"` / `"Message body is too long (max 4000 chars)"`
- Downstream Whapi failure: passes Whapi's error message through

### MCP tool 2 — `list_clients_with_whatsapp`

**Description:**
> List all clients whose linked project has a WhatsApp group configured. Use this to translate a client name into the ID needed for send_whatsapp_message.

**Input schema:** `{}` (no arguments)

**Success response:**
```json
[
  {
    "clientId": "cln_...",
    "clientName": "Acme Corp",
    "projectId": "prj_...",
    "projectName": "Acme SEO",
    "groupName": "Acme Support",
    "groupJid": "12345@g.us",
    "provider": "whapi"
  }
]
```

Ordered alphabetically by `clientName`. Silently excludes clients whose linked project has no `WhatsappGroup` row. If no clients qualify, returns `[]` (not an error).

### REST endpoint — `POST /api/ext/whatsapp/send-message`

**Body (JSON):**
```json
{
  "clientId": "cln_...",   // OR "projectId"
  "body": "Weekly summary: ...",
  "mentions": ["639764197541"]   // optional
}
```

**Response:** identical shape to the MCP tool. HTTP status:
- `200` on success
- `400` on validation errors (missing body, both IDs, etc.) or resolution errors (not found, no group linked, ambiguous)
- `401` on invalid/missing auth
- `429` on rate limit
- `500` on unexpected server errors

### REST endpoint — `GET /api/ext/whatsapp/clients`

**Response:** identical shape to the `list_clients_with_whatsapp` MCP tool.

## Attribution

Every row created by this feature has:

- `senderName = "${keyCreator.name ?? keyCreator.email.split('@')[0]} (via Claude Code)"` — e.g. `"Jomari Tacbil (via Claude Code)"`
- `isOutbound = true` — bubble renders on the right side of the chat panel with the emerald "sent" chrome, same as composer sends
- `senderPhone` = the paired business number from `WhatsappConnection.phoneNumber` (same as composer)
- `content` = the message body
- `waMessageId` = the ID returned by Whapi's send response
- `groupId` = the resolved `WhatsappGroup.id`

The `(via Claude Code)` suffix visually distinguishes agent sends from composer sends (which use `(via MagnetOS)`) and matches the composer's `senderName` pattern so the chat panel doesn't need any rendering changes.

On the WhatsApp side (what the recipient sees in their app), the sender is always the paired business number. Recipients cannot distinguish an agent send from a composer send — that's an intentional design property; the client shouldn't care whether the message was typed or generated.

## Data model

No schema changes. Uses existing tables:

- `AgentAccessKey` — bearer token, `createdById` links to User (used for attribution)
- `User` — for the `name`/`email` used in the sender label
- `Client` — the tenant in the Agents module
- `ClientProjectLink` — the one-to-one client ↔ project link
- `Project` — carries `WhatsappGroup` via reverse relation
- `WhatsappGroup` — the send target (`waGroupId` JID)
- `WhatsappMessage` — the row we insert (already has `isOutbound`, `mediaType`, etc.)
- `WhatsappConnection` — for the `phoneNumber` field used as `senderPhone`

## Files touched

**New (4):**
- `src/lib/whatsapp/agent-send.ts` — `sendViaAgentKey({ apiKey, clientId?, projectId?, body, mentions? })` and `listClientsWithWhatsapp()`. Single source of truth for the entire feature's logic.
- `src/lib/whatsapp/agent-send-rate-limit.ts` — `checkAndRecordRateLimit(keyId, clientId): Promise<{ ok: true } | { ok: false, retryAfterSec }>` with Redis primary + in-mem fallback.
- `src/app/api/ext/whatsapp/send-message/route.ts` — REST POST wrapper
- `src/app/api/ext/whatsapp/clients/route.ts` — REST GET wrapper

**Modified (2):**
- `src/app/api/mcp/route.ts` — register `send_whatsapp_message` and `list_clients_with_whatsapp` tools. Bump the tool count in the router response.
- `src/components/admin/api-docs-content.tsx` — document the 2 new MCP tools + 2 REST endpoints in the API Docs tab (matches existing pattern; see `create_email_template` etc.)

**Tests (3):**
- `src/lib/whatsapp/__tests__/agent-send.test.ts` — happy path (both clientId and projectId), missing both IDs, project without WA group, ambiguous target, invalid API key, rate-limited, provider-not-whapi
- `src/lib/whatsapp/__tests__/agent-send-rate-limit.test.ts` — under-limit, over-limit both windows, per-client isolation, per-key isolation, sliding-window edge (49s ago in a 60s window), Redis-down fallback path
- `src/app/api/ext/whatsapp/send-message/__tests__/route.test.ts` — auth check (missing/wrong bearer), body parsing, error → status code mapping (400/401/429/500)

## Test plan

**Unit (Jest):** the three test files above cover the ~15 scenarios.

**Manual (post-deploy):**
1. In `/admin/settings` → API Keys tab, create a key named "Claude Code — Jomari"
2. Configure Claude Code's MCP: add MagnetOS as an MCP server with `MAGNETOS_API_KEY=<key>` — the MCP config already supports this via the query-param fallback
3. From Claude Code: `"list my WhatsApp-linked clients"` → should return the correct list
4. From Claude Code: `"send 'Test message from Claude Code' to Acme Corp"` → agent calls `send_whatsapp_message` with resolved `clientId`, message arrives in Acme's WA group AND appears in the MagnetOS chat panel as `"Jomari Tacbil (via Claude Code)"` on the right side
5. Loop the same send 4 times in quick succession → 4th call returns rate-limit error with `retryAfterSec ~50`
6. Send with `projectId` instead of `clientId` → also works
7. Send with both IDs, matching → works. With both, non-matching → returns "ambiguous target"
8. From `curl`: `curl -X POST /api/ext/whatsapp/send-message -H "Authorization: Bearer <key>" -d '{"clientId":"...","body":"REST test"}'` → same behavior as MCP path

## Risks

- **Runaway agent loop** — mitigated by the 3/min hard cap. A misbehaving prompt cascade can still queue up to 20 messages/hour before being throttled — some agencies might want that lower. The rate-limit values are constants in `agent-send-rate-limit.ts`; a follow-up can make them per-key configurable if needed.
- **Whapi rate-limit downstream** — our 3/min is well below Whapi's tier limits, but if Whapi ever tightens theirs, we'd get their error back and pass through as-is
- **Key exposure** — full send capability across all WA-linked clients. Same threat model as existing `/api/ext/*` tools; documented as high-privilege in the API Docs page.
- **Redis-down false negatives** — in-memory fallback is per-instance. Single-replica Railway makes this a non-issue in practice, but if MagnetOS ever scales to multi-replica, rate limits would leak between instances. Documented in a code comment; a `TODO(multi-replica)` marker flags where to switch to a shared store.
- **Ambiguous target** — if a client is linked to project A but the caller passes project B (which has a different WA group), we throw. Callers must pass consistent IDs; the error is clear.

## Open questions

None blocking. Whapi endpoint paths and Auth mechanics are unchanged from the composer implementation (already proven in prod).
