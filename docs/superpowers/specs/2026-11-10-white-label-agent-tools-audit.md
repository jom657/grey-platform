# White-label: MCP and external API audit

Date: 2026-11-10. Goal: let our Discord agents onboard and work on white-label clients (Kogan LLC first) through the MagnetOS MCP server (`/api/mcp`) and `/api/ext/*`, without filing them under Magnet or reaching the client under our name.

**Status (2026-11-10):** the four "Must fix" items are built on `feat/white-label-agencies`: `src/lib/projects/provision.ts` (shared by `POST /api/ext/projects` and MCP `create_client_project`), `src/lib/agencies/mcp-tools.ts` (`list_agencies`, `create_client_project`), agency on `search_projects` / `get_project` / `get_client_account`, and `dropPortalAccessIfWhiteLabel` in `setClientAgency`. The two "Should fix" items were built on 2026-11-11: `createMuseKey` / `rotateMuseKey` refuse white-label projects and `authenticateMuse` rejects their existing keys (401); the `blog_*`, `photo_*` and `seo_fix_*` client tools call `featureBlockFor` (`src/lib/agencies/features.ts`), which passes when the agency has the tool or its automation.

**Branch review (2026-11-11):** a four-part review of the whole branch found no critical issues and nine fixed ones: magnet ids cleared for white-label clients + GBP ids only with `clients.gbp_login` set (loader reads each location with its own login, no fallback); portal users dropped on every project-link path, with their queued mail cancelled and project-less portal users deactivated; white-label clients without email matched by agency + name; CallRail leads retried when Whapi rejects a send; parked white-label LSA follow-ups no longer block the batch; reply delete checks the location's agency; Baileys ignores white-label groups. Left open (not asked for): MANAGER can call the agency server actions although the page is ADMIN-only; manual video editor runs and manual monthly-highlights drafts don't check agency features. The onboarding skill (`docs/agent-skills/onboard-white-label-client/SKILL.md`) uses these tools. `create_client_project` defaults the owner to the API key's owner.

## Must fix before onboarding through agents

1. **No way to create a client project from MCP.** MCP has no create-project tool. Agents would have to call `POST /api/ext/projects`, which never takes an agency: `ensureClientAccount` is called without `agencyId` ([route.ts:254](../../../src/app/api/ext/projects/route.ts), [route.ts:32](../../../src/app/api/ext/projects/route.ts)) and falls back to the house agency ([services.ts:173](../../../src/lib/onboarding/services.ts)). A Kogan client would be saved as ours.
   - Add MCP `create_client_project { agencyId (required), businessName, ownerId, contactEmail?, contactName?, services? }` with a shared helper in `src/lib/` reused by the REST route.
   - Add `agencyId` to `POST /api/ext/projects`. Unknown id → 400. Dedup hit on a client in another agency → 409 (`ClientAgencyConflictError` already exists).
   - **Decided (2026-11-10): no agency, no client.** Creating a client project without `agencyId` is refused (400 "Name the agency") on both MCP and REST. Nothing defaults to Magnet. Magnet's id is `agency_magnet`, returned by `list_agencies`.
   - Before the REST change ships, the n8n checkout flow and any other caller of `POST /api/ext/projects` must send `"agencyId": "agency_magnet"`, or new purchases will fail. Calls that only update an existing project (dedup hit) don't need it.

2. **No way to find an agency.** Add MCP `list_agencies` → `{ id, name, kind }` for each agency. No connection secrets.

3. **The agent can't tell a client's agency.** `search_projects`, `get_project` and `get_client_account` don't return it. Add `agency: { id, name, kind }` to each so the agent can confirm before writing anything.

4. **Portal invite if the order is wrong.** `assign_project_client` refuses white-label clients ([assign-client.ts:80](../../../src/lib/onboarding/assign-client.ts)), but only once the project is linked to a white-label client. On a project with no client yet, it creates a CLIENT user. And `setClientAgency` ([clients.ts:223](../../../src/actions/clients.ts)) moves a client to an agency without removing CLIENT users already on its project. Fix: moving a client to a white-label agency unlinks and reports its portal users, and the skill never calls `assign_project_client`.

## Should fix (client-facing paths with no agency check)

5. **Muse connector** (`/api/muse/v1/*`, `src/actions/muse-keys.ts`): a client-facing API branded "MagBot", with no agency check anywhere in `src/lib/muse`. Refuse to create Muse keys for white-label projects, and make `withMuse` reject existing keys for them.

6. **Automation MCP tools skip agency features.** `blog_run_context` / `blog_submit`, `photo_run_context` / `photo_submit` and `seo_fix_run_context` / `seo_fix_submit` take a `clientAccountId` and don't check `clientHasFeature`. The scheduled and Run now paths check it, but any agent with an API key can call the tools directly, so asking the Discord agent to "write a blog post for <Kogan client>" would skip the `tool:content` switch. Add the same feature check inside each run-context tool. (GBP calls are already safe: `getAgencyGoogleToken` refuses when the feature is off.)

## Fine as is

- `send_whatsapp_message`: already refuses white-label groups (`groupAllowsManualSend` in `agent-send.ts`).
- `update_client_details`: changing contact details is internal. Email sends are filtered by `findWhiteLabelRecipients` in `sendEmail`.
- Tasks, subtasks, subprojects, templates, forms, progress, Drive files: internal only.
- `vault_list_client_logins` / `vault_put_client_login`: store under `Clients/<Business>` the same way for any agency.
- Analytics tools (`search_analytics_clients`, `get_client_kpis`, `get_client_platform_report`): internal reads. Nice to have: show the agency in results.
- `ghl_*`: read-only, explicit `locationId`. Kogan's own clients won't be under our HighLevel install unless they connect it, so these just won't find them.
- `/api/inbox/projects`: lists every active project for the Cowork inbox routine. Reply drafts are already refused for white-label clients. Nice to have: return the agency so the routine can skip them.

## Docs to update when built

- Bump the MCP tool count and grid in `src/components/admin/api-docs-content.tsx`.
- Document the new tools in `MM-Task-Tracker.md`.
- CLAUDE.md: the MCP section and the white-label section.
