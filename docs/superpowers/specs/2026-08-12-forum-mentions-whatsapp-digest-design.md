# Forum Mentions → Client WhatsApp Digest

**Date:** 2026-08-12
**Status:** Approved (brainstorm) → planning

## Goal

When the Forum Mentions Finder automation logs new recommendation threads for a
client during a run, send those threads to that client's linked WhatsApp group
as a single digest message — so the client sees fresh local leads without
anyone copy-pasting.

## Decisions (from brainstorm)

- **Granularity:** one digest per client per run (not per-thread). Respects
  WhatsApp's 3/min · 20/hr limits and reads as one clean lead alert.
- **Opt-in:** per-client toggle. Each client individually opts in.
- **Trigger:** fires on both scheduled runs and manual "Run now".
- **Where it runs:** entirely in the MagnetOS engine after a client's run. The
  sidecar's role is unchanged (log mentions via MCP).

## Architecture

```
runClientOnce (scheduled + manual)
  since = now
  executeSkill(...)                     ← sidecar logs new ForumMention rows via MCP
  on success → maybeSendLeadDigest({ automationId, clientAccountId, clientName, since })
                 ├─ AutomationClient.whatsappDigest? (opt-in gate)
                 ├─ ClientAccount.project?           (must have a linked project)
                 ├─ new mentions: status=NEW AND foundAt > since (≥1 required)
                 ├─ body = formatLeadDigest(clientName, mentions)
                 └─ sendSystemMessageToProject({ projectId, body })
                        └─ provider gate (whapi) → resolve group → deliverToGroup
```

Best-effort: any WhatsApp failure is caught and logged; it never fails the run
or the digest for other clients.

## Components (each independently testable)

1. **Schema** — `AutomationClient.whatsappDigest Boolean @default(false)` +
   migration. Independent of `enabled`.

2. **`deliverToGroup({ group, body, senderName, senderPhone?, mentions? })`** —
   extracted from `sendViaAgentKey` (the send → `WhatsappMessage` row → SSE
   broadcast tail, lines ~176–216 of `agent-send.ts`). `sendViaAgentKey` keeps
   its client/project resolution + rate limit + attribution and now calls this.
   Pure refactor, no behavior change on the existing path.

3. **`sendSystemMessageToProject({ projectId, body })`** (new, engine-only) —
   provider gate (`WHATSAPP_PROVIDER=whapi`, else silent no-op) + body cap
   (4000) + resolve `whatsappGroup` by projectId + `deliverToGroup`. Attributed
   to `AGENCY_NAME` ("Magnet Marketing"). No API key, no per-key rate limit
   (volume is 1 message/client/run). Returns a discriminated result; callers log
   on failure.

4. **`formatLeadDigest(clientName, mentions): string`** — header
   `🔎 N new local lead(s) for {client}` + numbered `"snippet-title" + url`
   (first 10, then `…and N more in MagnetOS`), capped at 4000 chars.

5. **`maybeSendLeadDigest(...)`** — the engine hook (above). Lives in
   `src/lib/automations/`. Called from `runClientOnce` when `automationId` is
   passed; `runAutomation` and `runAutomationClientNow` pass it.

6. **UI + action** — `listAutomationClients` returns `hasWhatsapp`
   (ClientAccount→project→whatsappGroup exists) + `whatsappDigest`. New action
   `setClientWhatsappDigest(automationId, clientAccountId, on)` upserts the
   `AutomationClient` row. Clients tab gains a 💬 icon toggle per row —
   teal when on, **disabled with a tooltip when the client has no WA group**.

## Data flow / dedup

`log_forum_mention` already dedups by `(clientAccountId, threadUrl)`, so only
genuinely new threads become rows during a run. `foundAt > since` selects
exactly the ones created by this run. No new dedup logic needed.

## Error handling

- No WA group → skip silently (expected for many clients).
- `WHATSAPP_PROVIDER != whapi` (e.g. local dev) → silent no-op.
- Provider send error → caught, logged, run still succeeds.
- 0 new mentions → no message.

## Testing

- `formatLeadDigest` — count/overflow/char-cap (unit).
- `maybeSendLeadDigest` — gate matrix (opt-out, no project, no group, 0 new,
  happy path) with a mocked sender (unit).
- `setClientWhatsappDigest` / `listAutomationClients` `hasWhatsapp` — action
  tests.

## Out of scope (v1)

Automation-level master switch; editable message template; sending
Engaged/Dismissed; per-client rate limiting; digest to internal team vs client
group choice (always the client's linked group).
