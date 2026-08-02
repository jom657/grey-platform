# Automations UI — Design Spec

**Date:** 2026-08-01
**Status:** Approved design → ready for implementation plan
**Author:** Jom + Claude
**Builds on:** `2026-07-31-forum-mentions-finder-design.md` (the engine, already merged to `staging`)

---

## 1. Summary

Give MagnetOS a first-class **Automations** area — an operator-facing surface where the
team acts on what background agents produce, instead of the builder-facing Skills console
nobody uses. An **Automation** is the product object (e.g. *Forum Mentions Finder*): it
owns a schedule, a skill, an opt-in list of clients, and a results **inbox**.

This is a **presentation + product layer on top of the already-built forum-mentions engine**
— the `ForumMention` data, the sidecar run path, and the fan-out logic already exist. The
work here is the `Automation` model, client enrollment, the inbox UI, and re-homing the
scheduler under `Automation`.

**Design north star (from research):** operators live in an *outcome inbox* with a tight
decision surface (engage / dismiss), not a runs/logs console. Noisy surfaces get ignored, so
keep the inbox lean and the config tucked away. Sources: HITL approval-inbox patterns,
social-listening lead tools (Devi/ReplyGuy), Hatchworks agent-UX patterns, the Zapier-vs-n8n
"simple auditing beats execution DB" lesson.

---

## 2. Decisions locked during brainstorming

| # | Question | Decision |
|---|----------|----------|
| 1 | v1 scope | **Hub + Forum Mentions detail.** Build `/automations` (a thin list that can hold many) but only wire Forum Mentions for real. |
| 2 | Client coverage | **Explicit opt-in per automation** (`AutomationClient` enrollment). Engine scans enrolled + eligible clients only. |
| 3 | Tasks vs inbox | **Inbox is the surface; task on demand.** Drop the sidecar's auto-task step; add a manual "Create task" button per mention. |
| — | Nav / access | New **Automations** item under the *AI Features* sidebar section; ADMIN/MANAGER gated. Skills stays as admin back-office. |

---

## 3. Data model

### 3.1 New models

```prisma
model Automation {
  id            String    @id @default(cuid())
  key           String    @unique          // "forum-mentions" — stable slug for /automations/[key]
  name          String
  description   String?
  skillId       String                      // the CLAUDE_CODE skill it runs
  cronExpr      String
  enabled       Boolean   @default(false)
  digestChannel String?                     // DiscordChannelKey, e.g. "forum-mentions"
  input         Json?                        // base input merged into each run (e.g. serpProvider)
  nextRunAt     DateTime?
  lastRunAt     DateTime?
  lastRunOk     Boolean?
  lastRunError  String?
  createdById   String
  createdAt     DateTime  @default(now())
  updatedAt     DateTime  @updatedAt
  skill         Skill              @relation(fields: [skillId], references: [id])
  createdBy     User               @relation(fields: [createdById], references: [id])
  clients       AutomationClient[]

  @@index([enabled, nextRunAt])
}

model AutomationClient {
  id              String   @id @default(cuid())
  automationId    String
  clientAccountId String
  enabled         Boolean  @default(true)
  createdAt       DateTime @default(now())
  automation      Automation    @relation(fields: [automationId], references: [id], onDelete: Cascade)
  clientAccount   ClientAccount @relation(fields: [clientAccountId], references: [id], onDelete: Cascade)

  @@unique([automationId, clientAccountId])
  @@index([automationId, enabled])
}

enum MentionStatus { NEW ENGAGED DISMISSED }
```

`ForumMention` gains `status MentionStatus @default(NEW)` (drives the inbox filter + Engage/
Dismiss). Existing `respondedAt` is stamped when status→ENGAGED; existing `taskId` is set by
"Create task". `Skill`, `User`, and `ClientAccount` get the inverse relations.

### 3.2 Relationship to the merged engine

- The merged `ScheduledSkill.ALL_ACTIVE_CLIENTS` fan-out was the stepping stone. Automations
  replace it: the client list now comes from `AutomationClient`, and cron/digest read off the
  `Automation`. The now-unused `ScheduledSkill.targetScope/postDigest/digestChannel` columns
  **stay in the schema** (dropping columns/enum values on the shared prod DB is destructive and
  pointless) but go dormant.
- `ForumMention` remains the forum-specific results table. **No generic results abstraction in
  v1** (YAGNI — only forum-mentions is wired).

---

## 4. Engine refactor

- **Extract `runAutomation(automation, now)`** from the merged `runFanOutSchedule`. Identical
  body — claim-first `nextRunAt` advance, bounded concurrency (3), per-client `SkillRun` with
  `clientAccountId`, digest assembled from run summaries — but:
  - client list = `AutomationClient where enabled` ∩ `ClientAccount where status=ACTIVE AND aiContext not empty`;
  - `cronExpr` / `digestChannel` / `input` read off the `Automation`.
- **New scheduler pass `tickAutomations()`** in `src/lib/agents/skills/scheduler.ts` (or a new
  `src/lib/automations/scheduler.ts`), registered alongside the existing per-minute cron. Finds
  `Automation where enabled AND nextRunAt <= now`, runs `runAutomation`, records outcome.
- **Remove** the `ALL_ACTIVE_CLIENTS` branch from `tickScheduledSkills`, revert the
  `SkillSchedulesPanel` scope/digest controls and the `createScheduledSkill` fan-out fields
  (dead-code cleanup — `ScheduledSkill` returns to single-client only).
- **Sidecar `forum-mentions-finder` SKILL.md**: drop Step 7 (auto-create task). It logs
  mentions via `log_forum_mention` and returns the one-line summary; no task creation.

---

## 5. UI

### 5.1 Navigation
Add **Automations** (`/automations`, icon e.g. `Workflow`/`Bot`) under the *AI Features*
section in `src/components/shared/sidebar.tsx`. ADMIN/MANAGER only. Skills item stays.

### 5.2 `/automations` — hub
A thin list. Each row: name, one-line description, on/off `Switch` (→ `toggleAutomation`), and
a status line `last run · next run · N new today`. Row click → `/automations/[key]`. Empty of
config knobs — just the roster of automations (one today). Server component; data via
`listAutomations()`.

### 5.3 `/automations/[key]` — detail (3 tabs)

**Results** (default) — the inbox.
- Cards from `ForumMention` for this automation's clients, default filter `status=NEW`.
- Filters: status (New / Engaged / Dismissed), client, platform.
- Card anatomy: platform icon + client name + subreddit/group + age + service tag; snippet;
  a muted "why it matched" line; actions.
- Actions: `Open thread ↗` (external), `Mark engaged` (→ `status=ENGAGED`, `respondedAt=now`),
  `Dismiss` (→ `status=DISMISSED`), overflow `Create task` (→ existing task create, stamps
  `taskId`). Optimistic UI via `useTransition`.

**Clients** — enrollment roster.
- Every `ClientAccount` listed with an enroll `Switch` (→ `setAutomationClientEnrollment`).
- Ineligible clients (no `aiContext`) show a "No AI Context" warning badge + a link to fill it.
- Per row: last-scanned time + total hit count.

**Settings** (admin) — the plumbing that used to be the whole Skills page.
- `cronExpr` preset picker, SERP provider (reuse the existing setting), digest channel (empty =
  no digest), which skill it runs (read-only display of the mapped `CLAUDE_CODE` skill).
- Saves via `updateAutomationSettings`.

### 5.4 Server actions — `src/actions/automations.ts`
All `requireAdminOrManager()`:
`listAutomations()`, `getAutomation(key)`, `toggleAutomation(id, enabled)`,
`updateAutomationSettings(id, {cronExpr, digestChannel, input})` (digest posts iff `digestChannel` is set),
`setAutomationClientEnrollment(automationId, clientAccountId, enabled)`,
`listMentions(automationId, {status?, clientAccountId?, platform?})`,
`setMentionStatus(mentionId, status)`, `createTaskFromMention(mentionId)`.

---

## 6. Testing

Jest (matching existing suites):
- `runAutomation` fans out over enrolled + eligible clients only (excludes unenrolled and
  no-`aiContext`), posts exactly one digest.
- `tickAutomations` selects due automations and claim-first advances `nextRunAt`.
- `setMentionStatus`: NEW→ENGAGED stamps `respondedAt`; NEW→DISMISSED sets status; any
  transition allowed (free undo).
- `setAutomationClientEnrollment` upserts the join row idempotently.
- `listMentions` honours status/client/platform filters.
- **UI:** browser-verify hub + detail (Results/Clients/Settings) in light **and** dark on the
  dev server; no auto-start (user runs `npm run dev`).

---

## 7. Out of scope (v1)

- A generic results abstraction (forum-mentions stays specific; future automations bring their
  own result shape).
- Creating brand-new automation *types* from the UI (seeded; admins edit settings, not invent
  engines).
- In-app notifications for new mentions (Discord digest stays the push channel).
- Bulk inbox actions (engage/dismiss all), saved views, per-client custom queries.
- Auto-posting/commenting — **never** (carried over from the engine spec).

---

## 8. Migration & rollout notes

- Migration adds `Automation`, `AutomationClient`, `MentionStatus`, `ForumMention.status`, and
  inverse relations. Additive — no drops.
- Seed switches from a `ScheduledSkill(ALL_ACTIVE_CLIENTS)` row to an `Automation` row
  (`key="forum-mentions"`, `skillId=forum_mentions_finder`, disabled until the sidecar is live).
  Existing enrolled-client set starts empty — admins opt clients in from the Clients tab.
- The sidecar `SKILL.md` change (drop task step) ships with the sidecar repo, not this branch.
- Single Railway instance caveat unchanged (the automations tick shares the process).
