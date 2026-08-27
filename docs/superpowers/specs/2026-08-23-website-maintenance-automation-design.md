# Website Monthly Maintenance — Automation Design

**Date:** 2026-08-23
**Status:** Approved (design) — pending implementation plan
**Author:** Jom + Claude

## Goal

Add a second MagnetOS Automation — **"Website Monthly Maintenance"** — that runs
once a month per enrolled hosted client. On each run it:

1. Runs the automatable, **public-URL-only** website checks against the client's
   site, and
2. **Kicks off the runbook** by spinning up the month's maintenance board on the
   client's project (the "Website Monthly Hosting & Maintenance" template), so a
   human has the manual half teed up.

It mirrors the existing **Forum Mentions Finder** automation pattern: a DB
`Automation` row + a `CLAUDE_CODE` `Skill` whose editable `promptTemplate` is the
logic, executed on the generic `magnetos-runner` sidecar, fanned out per enrolled
client by the existing scheduler.

Source skill/runbook: `monthly-website-maintenance` (SKILL.md) — a 33-check, 5-
category team runbook. Only ~9 checks are fully automatable and ~8 agent-assisted;
~15 stay manual. This automation covers the **public-URL automatable subset** and
scaffolds the board for the manual remainder.

This is a Delivery Automation under the capacity-scaling initiative.

## Decisions (locked)

- **Scope:** auto-checks **+ kick off the runbook** (apply the template / create
  the month's board). Not a full self-driving run — the manual checks remain a
  human job inside the created board.
- **Results surface:** **report into the MagnetOS task** — no new Prisma model, no
  bespoke Results UI. The maintenance report is written onto the client's board;
  the automation's own tab shows generic **run history** (SkillRun).
- **Site access:** **public URL only.** No WordPress credentials stored anywhere.
  Site URL comes from `ClientAccount.website` (already exists). WP-login checks
  (user roles, plugin/theme versions, alt-text *fixes*) stay manual in the board.
  A future encrypted-credential store (AES-256-GCM, the GHL/ApiKey pattern) could
  automate those later — explicitly out of scope here.
- **Template:** the "Website Monthly Hosting & Maintenance" project template
  **already exists**. Its id is resolved by name at seed time and stored in
  `Automation.input.maintenanceTemplateId`; the prompt references it.
- **Discord:** yes — a per-run summary posts to a new `website-maintenance`
  Discord channel.
- **Cron:** monthly, `0 18 1 * *` (1st of month, 18:00 UTC = 2 AM PHT). Editable
  from the Settings tab. Seeded **disabled**; enable after a manual test run.

## Architecture

Reuses the fully-generic automation plumbing unchanged:

- `src/lib/automations/scheduler.ts` — `tickAutomations` → `runAutomation`
  (claims row, computes `nextRunAt`, fans out enrolled+eligible clients in batches
  of 3) → `runClientOnce` (creates a `SkillRun`, calls `executeSkill`).
- `src/app/api/automations/tick/route.ts` — external cron entrypoint.
- `src/lib/agents/skills/sidecar.ts` — POSTs `{ runId, skillName, prompt }` to the
  sidecar; the prompt is `magnetos-runner` + interpolated inputs + client Brain
  context.
- `/automations/[key]` detail page — resolves the automation by `key`.

**Eligibility note:** the scheduler only runs enrolled clients with
`clientAccount.status = ACTIVE` **and non-empty `aiContext`**. Hosted clients must
therefore have some Brain/aiContext on file (most do). A client with no `website`
is handled gracefully by the prompt (skips with a clear message) but is *not*
excluded by the scheduler's eligibility filter.

### Per-run flow (the prompt logic)

For client `{{clientName}}` / `{{clientAccountId}}`, template id
`{{maintenanceTemplateId}}`:

1. `get_client_account({{clientAccountId}})` → `{ businessName, website,
   projectId, clientDrive }`.
2. If `website` is empty or `projectId` is null → STOP, return exactly
   `skipped (no website on file)` (or `skipped (no linked project)`).
3. `create_subproject({ projectId, name: "Website Maintenance — <Mon YYYY>",
   templateId: {{maintenanceTemplateId}} })` → new board with the 5 category tasks
   + 33 subtasks. (`create_subproject` with `templateId` creates a fresh board;
   `apply_template` is for an existing board — we want fresh per month.)
4. Run the public-URL checks:
   - `get_site_health(website, "mobile")` + `get_site_health(website, "desktop")`
     — Core Web Vitals + Lighthouse score.
   - SSL validity + expiry — sidecar `curl`/openssl on the domain.
   - 404 / redirect-chain sweep — fetch sitemap + key pages via `curl`.
   - Metadata on key pages — title / meta description / H1 presence.
   - Alt-text **detection** — parse `<img>` for missing `alt`.
   - Drive review — `list_drive_files` for the project (new client submissions).
5. Compose a maintenance report (per-category pass / needs-attention / fail +
   changelog + recommendations).
6. Write the report **into the board**: `list_tasks(subprojectId)` to get the task
   / subtask ids, then `create_task` a "📋 Monthly Report — <Mon YYYY>" task with
   the report as its description, and `update_subtask` to tick the auto-checks that
   passed.
7. Return a ONE-LINE summary (stored on `SkillRun.output`, folded into the Discord
   digest).

The exact report placement + which subtasks auto-tick live in the **prompt**
(editable from Settings → no redeploy to tune).

## Components / files

### New MCP tools (`src/app/api/mcp/route.ts`)

1. **`get_client_account(clientAccountId)`** — deterministic resolution the
   sidecar needs. Returns `{ businessName, website, projectId, clientDrive }` from
   `ClientAccount` (+ its `project` relation). Logic in a small
   `src/lib/client-accounts/lookup.ts` (or inline; follow the forum-mentions
   `src/lib/forum-mentions/log.ts` style). Read-only.
2. **`get_site_health(url, strategy)`** — thin wrapper over the existing
   `src/lib/pagespeed` lib so the sidecar gets CWV + Lighthouse using our
   `PAGESPEED_API_KEY` (no key on the sidecar). `strategy` = `mobile` | `desktop`.
   Read-only. Returns "not configured" gracefully when the key is unset.

Reused existing tools (no change): `create_subproject`, `list_tasks`,
`create_task`, `update_subtask`, `list_drive_files`.

### Seed script — `scripts/seed-website-maintenance-skill.ts`

Mirrors `scripts/seed-forum-mentions-skill.ts`. Idempotent.

- `prisma.skill.upsert` on `name: "website_maintenance"`:
  `displayName: "Website Monthly Maintenance"`, `skillType: "CLAUDE_CODE"`,
  `claudeCodeSkillName: "magnetos-runner"`, `inputSchema: [clientAccountId,
  clientName]`, `promptTemplate` = the logic above.
- Resolve the template id: `prisma.projectTemplate.findFirst({ where: { name:
  "Website Monthly Hosting & Maintenance" } })` → throw a clear error if missing.
  (Verify the exact template model name + string against the DB during
  implementation.)
- `prisma.automation.create` (only if `key: "website-maintenance"` absent):
  `name`, `description`, `skillId`, `cronExpr: "0 18 1 * *"`, `enabled: false`,
  `digestChannel: "website-maintenance"`,
  `input: { maintenanceTemplateId: <resolved id> }`,
  `nextRunAt: computeNextRun(cronExpr)`, `createdById: <first ADMIN>`.

### Discord channel (`src/lib/notifications/discord.ts`)

Add `website-maintenance` to `DiscordChannelKey` + `ENV_VAR_BY_CHANNEL` (env
`DISCORD_WEBHOOK_WEBSITE_MAINTENANCE`). Missing env = silent no-op (existing
behavior). The scheduler already posts a per-run digest to `digestChannel`.

### Detail-page UI — generic "Runs" panel

The current Results tab (`src/components/automations/AutomationDetailTabs.tsx`) is
hard-wired to `MentionInbox` (the Forum Mentions *lead inbox*), which would render
empty/wrong for this automation. Fix:

- Gate the first tab by automation type. For `forum-mentions` keep
  `MentionInbox` (labeled "Results"). For others, render a new generic
  **`AutomationRunsPanel`** (labeled "Runs") listing `SkillRun` rows for this
  automation: client · date · status (ok/fail) · one-line output · link to the
  client board.
- New action `listAutomationRuns(automationId, { cursor, limit })` in
  `src/actions/automations.ts` — `SkillRun` where `automationId`, newest first,
  keyset-paginated, joined to client name. (The Clients tab's per-client
  `listClientRuns` stays as is.)
- Add the `0 18 1 * *` label to `CRON_LABELS` in `automations/[key]/page.tsx`
  ("Monthly · 1st, 2 AM PHT").

The **Clients** and **Settings** tabs are already generic and need no change
(enroll/unenroll, per-client "Run now", cron + prompt editing).

## Prerequisites (data / ops — not code)

- The "Website Monthly Hosting & Maintenance" project template exists (confirmed).
- Enrolled clients have `ClientAccount.website` set and a linked `project`.
- `PAGESPEED_API_KEY` set (for `get_site_health`); `DISCORD_WEBHOOK_WEBSITE_MAINTENANCE` set (for the digest); sidecar `magnetos-runner` live with `.mcp.json` → `https://magnetos.io/api/mcp` (already true for Forum Mentions).
- Roll-out: seed (disabled) → enroll a hosted client → per-client "Run now" test →
  verify board + report + Discord → flip `enabled` on.

## Out of scope (v1)

- WP-login checks (user roles, plugin/theme versions, alt-text/metadata *fixes*) —
  need credentials; stay manual in the board.
- A bespoke cross-client maintenance dashboard / report model — deferred; the
  board is the results surface.
- Deep Ahrefs / GSC audit automation — manual per the runbook.
- Auto-remediation (bulk alt-text/metadata writes) — read-only detection only.

## Testing

- Unit: `get_client_account` resolution (website/project/drive; null-project and
  no-website paths). `get_site_health` "not configured" path. `listAutomationRuns`
  pagination shape. Seed script template-not-found error.
- Manual E2E: seed → enroll one hosted client → "Run now" → assert a
  "Website Maintenance — <Mon YYYY>" board is created with 33 subtasks, a report
  task exists, passed auto-checks are ticked, `SkillRun.output` is a one-liner,
  and the Discord digest posts.
