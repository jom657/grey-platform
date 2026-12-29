---
paths:
  - "src/lib/whatsapp/**"
  - "src/actions/whatsapp.ts"
  - "src/app/api/whatsapp/**"
  - "src/app/api/ext/whatsapp/**"
  - "src/components/chat/**"
  - "src/components/admin/**/*hatsapp*"
  - "src/app/*/admin/whatsapp/**"
---

# WhatsApp integration

**Platform (Task B0):** every number is an agency's own Whapi connection (`AgencyConnection` WHATSAPP, Magnet's included), with a mode READ_ONLY (default) or FULL (set by a platform admin on the agency page; Magnet's number runs FULL). There is no house number from server settings (`WHATSAPP_PROVIDER`, `WHAPI_API_TOKEN`, `WHAPI_WEBHOOK_SECRET` removed), Baileys no longer auto-connects, and the QR pairing and house webhook routes answer 410. Rules: `.claude/rules/white-label.md` (WhatsApp). The text below is the inherited MagnetOS design. Messages from linked GCs surface inside the floating chat widget's WhatsApp tab.

- **Admin page**: `/admin/whatsapp` lists each agency's number and mode and recovers missed messages (reconcile per group on its own agency's number)
- **Project linking**: Project Settings → WhatsApp — admin picks which GC links to the project and which subproject receives tasks
- **Real-time feed**: SSE at `/api/whatsapp/feed/[projectId]` pushes new messages to `WhatsappChatPanel`
- **Task creation**: Two triggers — reply `/task` to a message, or react with 📌
- **AI enrichment**: Before creating a task, Claude Haiku (`claude-haiku-4-5-20251001`) analyzes the flagged message plus ±5 surrounding messages and generates an English title, description, and subtasks (only if multiple steps implied). Falls back to raw message text if `ANTHROPIC_API_KEY` is not set.
- **Connection service**: `src/lib/whatsapp/connection.ts` — singleton baileys socket, auto-reconnects on server restart via saved auth in `.whatsapp-auth/`
- **Message handler**: `src/lib/whatsapp/message-handler.ts` — processes `messages.upsert` and `reactionMessage` events
- **Broadcaster**: `src/lib/whatsapp/broadcaster.ts` — in-memory SSE registry keyed by projectId, kept on `globalThis` (the production build loads the module once for pages and actions and once for API routes)
- **AI agent**: `src/lib/whatsapp/ai-task-agent.ts` — Anthropic SDK wrapper
- **next.config.ts**: `serverExternalPackages: ["@whiskeysockets/baileys", "pino", "pino-pretty"]` required
- **Agent send surface** (`src/lib/whatsapp/agent-send.ts` + `src/lib/whatsapp/agent-send-rate-limit.ts`): bearer-auth'd programmatic send path exposed as both an MCP tool (`send_whatsapp_message`) and a REST endpoint (`POST /api/ext/whatsapp/send-message`). Same underlying function calls the provider abstraction, writes a `WhatsappMessage` row with `isOutbound=true` and broadcasts via SSE — behaves identically to a composer send. Callers reference the target by `clientId` (resolves via `ClientProjectLink`) OR `projectId`; both accepted, but they must resolve to the same group or the call is rejected with `AMBIGUOUS`. Attribution is fixed to the key creator's user (`{keyCreator.name} (via Claude Code)`) — server-side, never spoofable. Rate-limited to **3 sends/min AND 20 sends/hour per (apiKey × client)** via a sliding-window counter with Redis primary + in-memory fallback (single-Railway-replica caveat documented in the code). Discovery: `list_clients_with_whatsapp` MCP tool + `GET /api/ext/whatsapp/clients` return every client whose linked project has a `WhatsappGroup` row. **Read:** the `read_whatsapp_messages` MCP tool (`src/lib/whatsapp/agent-read.ts` → `readViaAgentKey`, MCP only, no REST route) reads a group's `WhatsappMessage` log by `clientId` or `projectId` (same resolution + `AMBIGUOUS` rule as send): `since` / `before` / `search` filters, `limit` 1–200 (default 50), newest page returned oldest-first, `nextBefore` cursor to page back. Read-only (never calls WhatsApp); only messages MagnetOS has logged since the group was linked.
