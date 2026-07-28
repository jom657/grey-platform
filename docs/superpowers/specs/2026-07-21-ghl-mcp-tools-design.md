# GHL MCP Tools — Design Spec

**Date:** 2026-07-21
**Status:** Approved, pending implementation plan
**Requested by:** Bryce Coleman (via Jom)

## Problem

The `prod-ghl-mcp` connector is a Claude Code MCP entry running `mcp-remote`
against HighLevel's own hosted MCP endpoint (`services.leadconnectorhq.com/mcp/`),
authenticated with a single **Private Integration Token (PIT)** that has
`locationId: D6bnHG0C9EmG1qpwrUmF` (Magnet Marketing SEO — our own agency
sub-account) hardcoded into the connection headers.

A PIT is **single-sub-account scoped** by HighLevel's own auth model. There is
no source to modify — it is config only — and passing a different `locationId`
would not work because the PIT is not authorized for other sub-accounts.

**Impact:** No agent can do real GHL work (contacts, pipelines, conversations,
calendars) for actual clients. Every call only ever touches our own agency
account.

## Why this is solvable here

MagnetOS already holds the exact credential model needed for cross-sub-account
access:

- An agency-level OAuth Marketplace app with `oauth.readonly` / `oauth.write`.
- Per-location token minting via `POST /oauth/locationToken`
  (`src/lib/crm/fanout.ts`), materialized as encrypted `GhlLocation` rows.
- `crmFetch(locationId, path, init)` in `src/lib/crm/client.ts` — loads the
  stored token by `locationId`, refreshes if within 60s of expiry, attaches the
  Bearer header, and calls the LeadConnector v2 API.

So the fix is **not** patching `prod-ghl-mcp`. It is exposing a small set of
GHL tools on our own MCP server, wired to `crmFetch(locationId, …)`.

## Decisions (locked)

1. **Placement:** Extend the existing `/api/mcp` server
   (`src/app/api/mcp/route.ts`). One connector then gives an agent
   `get_project` **and** the GHL tools, so the resolve-locationId-then-call
   flow works in a single connection.
2. **Scope:** Read-first core (~9 tools). No writes in v1.
3. **locationId:** Required on every GHL tool. No silent fallback to the agency
   location. Missing/unconnected → clear error.

## Architecture

Extract the GHL tools into a cohesive module rather than inflating the already
1,200-line `route.ts`:

- **New file `src/lib/crm/mcp-tools.ts`** exporting
  `registerGhlTools(server: McpServer)`.
- `buildServer()` in `route.ts` calls `registerGhlTools(server)` once, after
  the existing tool registrations.
- Each tool uses the shared `ok()` / `err()` helpers (moved to or re-imported
  in the module — see Implementation notes).

Every GHL tool routes through `crmFetch` / `crmFetchJson`. No new auth,
transport, or deployment. Auth remains the existing `AgentAccessKey` bearer key
resolved by `resolveMcpAuth`.

### locationId resolution (the actual unblock)

The requester's intended flow — "resolve which client via `get_project`, pass
the locationId through" — is broken today because **`get_project` does not
return `ghlLocationId`**. Two changes fix it:

1. **Add `ghlLocationId` to `get_project`'s Prisma `select` and output.**
2. **New `ghl_list_locations` discovery tool** — lists connected `GhlLocation`
   rows so an agent can find valid targets directly, independent of a project.

Both give an agent a way to obtain a valid `locationId` before calling any
data tool.

## Tools (read-first core)

All `ghl_`-prefixed snake_case (matches the server's existing convention;
namespaces cleanly vs. HighLevel's hyphenated `contacts_get-contacts`). All
except `ghl_list_locations` take a **required** `locationId`.

| Tool | HighLevel endpoint / source | Backing lib | New work |
|---|---|---|---|
| `ghl_list_locations` | Prisma `GhlLocation` + relations | — (Prisma) | new handler only |
| `ghl_get_location` | `GET /locations/{id}` | **new** `crm/locations.ts` → `getLocation()` | new lib |
| `ghl_search_contacts` | `GET /contacts/` | `crm/contacts.ts` → `searchContacts()` | reuse |
| `ghl_get_contact` | `GET /contacts/{id}` | **new** fn in `crm/contacts.ts` → `getContact()` | extend |
| `ghl_get_pipelines` | `GET /opportunities/pipelines` | **new** `crm/pipelines.ts` → `getPipelines()` | new lib |
| `ghl_search_opportunities` | `GET /opportunities/search` | **new** `listOpportunities()` in `crm/opportunities.ts` (refactor internal `fetchOpportunities` to share a raw fetch) | extend |
| `ghl_list_conversations` | `GET /conversations/search` | `crm/conversations.ts` → `listConversations()` (+ optional `query` passthrough) | small extend |
| `ghl_get_conversation_messages` | `GET /conversations/{id}/messages` | `crm/conversations.ts` → `getMessages()` | reuse |
| `ghl_list_calendar_events` | `GET /calendars/events` + `/calendars/` | `crm/calendars.ts` → `listAppointments()` / `listCalendars()` | reuse |

### Tool input schemas (zod)

- `ghl_list_locations`: `{}` — no input.
- `ghl_get_location`: `{ locationId }`.
- `ghl_search_contacts`: `{ locationId, query?, limit? }`.
- `ghl_get_contact`: `{ locationId, contactId }`.
- `ghl_get_pipelines`: `{ locationId }`.
- `ghl_search_opportunities`: `{ locationId, pipelineId?, status?, query?, limit? }`.
- `ghl_list_conversations`: `{ locationId, query?, cursor?, limit? }`.
- `ghl_get_conversation_messages`: `{ locationId, conversationId, limit? }`.
- `ghl_list_calendar_events`: `{ locationId, calendarId?, startDate?, endDate? }`
  (dates as `YYYY-MM-DD`; default window mirrors the existing calendar panel
  default if omitted).

Each `locationId` field carries a `.describe(...)` pointing agents to
`ghl_list_locations` / `get_project` for how to obtain it.

## Data flow

```
agent
  → ghl_list_locations   (or get_project → ghlLocationId)
  → locationId
  → ghl_* tool
  → crmFetch(locationId, path)      # loads + refreshes per-location OAuth token
  → LeadConnector v2 API
  → ok(json)                        # projected to lean shapes
```

Handlers reuse the existing lean projections (`RawContact` → name/email/phone,
`RawConversation` → best-name/last-message, etc.) so agents receive compact
rows, not HighLevel's ~30-field raw payloads.

## Error handling

- Every handler wraps its lib call in `try/catch` → `err(message)`; nothing
  throws to the transport.
- **Unconnected location:** `crmFetch` already throws
  `GhlLocation not found for locationId=X`. Handlers detect this and return:
  `No connected HighLevel account for locationId=X — connect it at /admin/integrations/crm`.
- **Upstream 4xx/5xx:** `crmFetchJson` already inlines HighLevel's error body;
  handlers surface it verbatim inside `err(...)`.
- **Timeouts:** `crmFetch`'s 30s AbortController already converts hangs into a
  readable timeout error.

## Scope / access — v1 accepted risks

- **Read-only.** No create/update contact, create opportunity, send message, or
  book appointment. Writes hit live client CRMs — deferred to v2 after the read
  path is proven in real agent use.
- **Any valid `AgentAccessKey` can reach any connected location.** This matches
  the existing server model (`search_analytics_clients` is already
  cross-client). GHL data is more sensitive (PII, message bodies). A per-key
  location allowlist is noted as **future hardening**, not v1.

## Documentation sync (required by CLAUDE.md's "adding an MCP tool" rule)

- Bump the tool count `30 → 39` and extend the tool grid in
  `src/components/admin/api-docs-content.tsx` (currently
  `Available tools (30)` at ~line 1912).
- Document the new tools in `MM-Task-Tracker.md`.
- Update the MCP server section + tool list/count in `CLAUDE.md`.

## Implementation notes

- `ok()` / `err()` are currently module-local helpers in `route.ts`. Either
  export them for reuse in `mcp-tools.ts`, or duplicate the two-line helpers
  there. Prefer exporting to avoid drift.
- Refactor `crm/opportunities.ts`: the internal `fetchOpportunities` is
  revenue-shaped and cached. Extract a lean raw `searchOpportunities(locationId,
  params)` that both the new MCP tool and the existing revenue section can call,
  or add a sibling function — do not change the revenue section's behavior.
- `ghl_list_locations` reads `GhlLocation` and its `project` / `client`
  relations (via `Project.ghlLocationId` / `Client.ghlLocationId` back-refs).
  Confirm the relation names during implementation.
- New lib files follow the existing `crm/*.ts` house style: lean projected
  return types, `locationId`-first args, errors propagate to the caller.

## Out of scope (v1)

- Any write operation (create/update/send/book).
- Per-key or per-role location access control.
- Mirroring HighLevel's full MCP tool catalog (payments, social planner, blogs,
  emails, custom fields).
- Changes to `prod-ghl-mcp` itself (unfixable; will be superseded by pointing
  agents at the MagnetOS MCP connector instead).

## Verification

- `npx tsc --noEmit` and `npm run lint` clean.
- Manual: with a valid `AgentAccessKey`, call `ghl_list_locations`, then
  `ghl_get_location` / `ghl_search_contacts` / `ghl_get_pipelines` against a
  connected non-agency client location; confirm real data returns and an
  unconnected location returns the friendly error.
- Confirm `get_project` now includes `ghlLocationId`.
- Confirm the api-docs count/grid and `MM-Task-Tracker.md` match the shipped
  tool set.
