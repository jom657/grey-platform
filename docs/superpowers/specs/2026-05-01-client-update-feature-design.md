# Client Update Feature — Design Spec

**Date:** 2026-05-01
**Status:** Approved (pending implementation plan)
**Owner:** Jom

## Problem

Lack of transparency about work-in-progress is the leading cause of client cancellations and the leading source of inbound "what are you doing for me?" calls. Clients pay for outcomes they can't see; the team works hard but communicates the work in ad-hoc, inconsistent ways.

## Goal

Give project members a one-click way to send a comprehensive, well-formatted progress update to the client from inside the project — auto-drafted by the AI agent already linked to that project, edited by the member, and sent via the agency's existing Gmail account. WhatsApp delivery follows in a later phase.

The feature is built on the existing AI Agents module: the agent linked to the project (via `ClientProjectLink`) already knows the client's brand voice, has access to project tasks via tools, and can be trained globally with reusable statement-pattern skills (e.g. one skill per deliverable type: `client-update-page-speed`, `client-update-gbp-seo`, `client-update-dashboard-intro`).

## Scope of v1

In:
- Email-only delivery via existing Gmail send.
- Project-level trigger (one button summarizes the whole project: completed, ongoing, issues).
- AI-categorized tasks across kanban columns of any naming convention.
- Subtask-level reporting for ongoing tasks.
- Member-editable draft → review → confirm flow.
- Audit log per send (`ClientUpdate` + `ClientUpdateTask` snapshot).
- Project-side AI tab (read-only configuration view, full invocation surface).
- Per-message and per-skill-run usage origin tracking (`AGENTS_TAB` vs `PROJECT_TAB`).
- Floating Client Assistant mounted on project pages.

Deferred (Section 8 of design):
- WhatsApp send.
- Draft persistence.
- Structured before/after photo pairs.
- Per-column categorizer override UI.
- `ClientContact` sub-model (multi-contact).
- Auto-trigger sends on task status change.
- Approval workflow (member → manager → send).
- Email open/click tracking.
- Per-client tone/structure overrides beyond existing `Client.toneOfVoice`.
- i18n.
- Feeding sent updates into memory extraction.

## Architecture overview

```
                              ┌──────────────────────────┐
                              │  Project AI Tab          │
                              │  (Project Mgmt UI)       │
                              │                          │
   Member ──┬──► [Send         │  Members invoke. Read-   │
            │     Update CTA]──┤  only on agent config.  │
            │                  └────────────┬─────────────┘
            │                               │
            │   ┌───────────────────────────┼────────────────────┐
            │   │                           ▼                    │
            │   │   composeClientUpdate(input)  ── server lib    │
            │   │                                                │
            │   │   1. load tasks + columns + subtasks           │
            │   │   2. AI categorize columns → cat per task      │
            │   │   3. pattern-skills (parallel SkillRun calls)  │
            │   │   4. composer LLM → DraftPayload               │
            │   │                                                │
            │   └────────────────┬───────────────────────────────┘
            │                    │
            └─► AgentChat ──► draft_client_update tool ──┘
                                 │
                                 ▼
                          ┌──────────────────────────┐
                          │  Draft Modal             │
                          │  Member edits / picks    │
                          │  attachments / removes   │
                          │  tasks                   │
                          └────────┬─────────────────┘
                                   │ Send
                                   ▼
                       sendClientUpdate(payload)
                                   │
                       ┌───────────┴───────────────┐
                       ▼                           ▼
                 Render React Email          Persist:
                 + Gmail send                ClientUpdate (SENT|FAILED)
                                             ClientUpdateTask[] snapshot
                                             ActivityLog entry
```

The composer is a deterministic pipeline (not a free-form agent loop). Both entry points wrap the same primitive.

---

## Section 1 — Data model

### 1.1 — `Client` model: add three fields

```prisma
model Client {
  // ... existing fields
  contactEmail      String?
  ccEmails          String[]   @default([])
  preferredChannel  String     @default("EMAIL")  // EMAIL | WHATSAPP | BOTH (only EMAIL used in v1)
}
```

### 1.2 — `ClientUpdate` model (new)

```prisma
model ClientUpdate {
  id              String              @id @default(cuid())
  clientId        String
  projectId       String
  triggeredById   String
  channel         String              @default("EMAIL")
  recipientEmail  String              // resolved from client.contactEmail at send time
  ccEmails        String[]            @default([])
  subject         String
  bodyMarkdown    String              @db.Text
  bodyHtml        String              @db.Text   // rendered HTML at send time
  links           Json                @default("[]")
  // Shape: [{ label: string, url: string }]
  attachmentRefs  Json                @default("[]")
  // Shape: [{ attachmentId: string, mode: "inline" | "file" }]
  skillsUsed      String[]            @default([])  // → Skill.id, audit which patterns the composer invoked
  scopeSince      DateTime?
  status          ClientUpdateStatus
  errorMessage    String?
  sentAt          DateTime?
  createdAt       DateTime            @default(now())

  client          Client              @relation(fields: [clientId], references: [id], onDelete: Cascade)
  project         Project             @relation(fields: [projectId], references: [id], onDelete: Cascade)
  triggeredBy     User                @relation(fields: [triggeredById], references: [id])
  taskLinks       ClientUpdateTask[]

  @@index([projectId, createdAt])
  @@index([clientId, status])
}

enum ClientUpdateStatus {
  SENT
  FAILED
}
```

### 1.3 — `ClientUpdateTask` model (new) — per-task snapshot rows

```prisma
model ClientUpdateTask {
  id                      String        @id @default(cuid())
  clientUpdateId          String
  taskId                  String?       // FK is onDelete: SetNull — preserves audit if task is deleted later
  taskTitle               String        // snapshot
  category                String        // "completed" | "ongoing" | "issue"  (skip rows are NOT persisted)
  columnName              String?       // snapshot
  subtasksDone            Int           @default(0)
  subtasksTotal           Int           @default(0)
  completedSubtaskTitles  String[]      @default([])  // titles ✓ at send time, frozen for audit

  clientUpdate            ClientUpdate  @relation(fields: [clientUpdateId], references: [id], onDelete: Cascade)
  task                    Task?         @relation(fields: [taskId], references: [id], onDelete: SetNull)

  @@index([taskId])
  @@unique([clientUpdateId, taskId])
}
```

### 1.4 — Usage origin on existing models

Add an enum and a field to two existing models so we can break out costs by surface (members on project tab vs admin training in agents tab):

```prisma
enum UsageOrigin {
  AGENTS_TAB
  PROJECT_TAB
}

model AgentMessage {
  // ... existing fields
  origin UsageOrigin @default(AGENTS_TAB)
}

model SkillRun {
  // ... existing fields
  origin UsageOrigin @default(AGENTS_TAB)
}
```

**Origin assignment rules:**
- Message created via the project-tab chat surface → `PROJECT_TAB`.
- Message created via the agents-tab chat surface → `AGENTS_TAB`.
- `SkillRun` triggered from project AI tab → `PROJECT_TAB`.
- `SkillRun` triggered from agents tab admin UI → `AGENTS_TAB`.
- `SkillRun` created as a child of a tool call inside a conversation → inherits origin from the parent `AgentMessage`.
- `ClientUpdate` does not need an origin field — it is always project-side by definition.

### 1.5 — Existing `Skill` model — no schema change

Statement-pattern skills get added with `skillType: PROMPT_ONLY` and a slug prefix `client-update-`. Admins manage them in the agents tab as today. The pattern of a skill captures voice + structure for one deliverable type; the composer assembles relevant ones per draft.

---

## Section 2 — Permission split

Today every action in `src/actions/agents/*` is wrapped in `requireAdminOrManager()`. Split into two helpers:

### 2.1 — `requireAdminOrManager()` — unchanged, gates configuration

Wraps actions for: agent CRUD, system prompt edits, model changes, knowledge upload/delete, memory edit/dismiss/promote, skill create/edit/delete (including `client-update-*` patterns), client CRUD (including the new contact fields), API keys, model overrides.

### 2.2 — `requireProjectMembership(projectId)` — new, gates invocation

Located in `src/lib/agents/auth.ts`. Resolves the linked `Client` via `ClientProjectLink` and returns `{ userId, projectId, client, origin: 'PROJECT_TAB' }`.

```ts
async function requireProjectMembership(projectId: string) {
  const session = await auth()
  if (!session?.user?.id) redirect('/login')
  const userId = session.user.id

  const project = await prisma.project.findUnique({
    where: { id: projectId },
    include: {
      members: { select: { id: true } },
      clientLinks: { include: { client: true } },
    },
  })
  if (!project) throw new Error('Project not found')

  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { role: true },
  })
  const isPrivileged = user?.role === 'ADMIN' || user?.role === 'MANAGER'
  const isMember = project.ownerId === userId || project.members.some((m) => m.id === userId)
  if (!isPrivileged && !isMember) {
    throw new Error('Forbidden: not a project member')
  }

  if (project.clientLinks.length === 0) {
    throw new Error('No AI client linked to this project')
  }
  // Schema allows multiple links; the UI maintains 1:1. Pick first if multiple exist.
  return {
    userId,
    projectId,
    project,
    client: project.clientLinks[0].client,
    origin: 'PROJECT_TAB' as const,
  }
}
```

Members get: open + continue + start conversations on the linked client; send chat messages (cost attributed to `clientId`); trigger skills via the AI tab; trigger `sendClientUpdate`; read-only views of KB, memories, agent configs, and recent `ClientUpdate` rows.

### 2.3 — New action file

`src/actions/agents/project-invocation.ts` — only invocation actions, all gated by `requireProjectMembership`. Existing `src/actions/agents/*` files stay admin/manager-only.

---

## Section 3 — Composer pipeline

A single primitive both entry points (project AI tab CTA, chat tool) call into.

### 3.1 — Function signature

```ts
// src/lib/agents/client-updates/composer.ts

export interface DraftPayload {
  subject: string
  bodyMarkdown: string
  links: Array<{ label: string; url: string }>
  suggestedAttachmentIds: string[]
  taskBreakdown: Array<{
    taskId: string
    taskTitle: string
    category: 'completed' | 'ongoing' | 'issue' | 'skip'
    columnName: string
    subtasksDone: number
    subtasksTotal: number
    completedSubtaskTitles: string[]
  }>
  skillsUsed: string[]   // Skill.id list of pattern-skills the composer invoked
}

export interface ComposeInput {
  clientId: string
  projectId: string
  origin: UsageOrigin
  triggeredById: string
  scope?: {
    since?: Date
    includeOngoing?: boolean
    includeIssues?: boolean
    includeCompleted?: boolean
  }
}

export async function composeClientUpdate(input: ComposeInput): Promise<DraftPayload>
```

### 3.2 — Pipeline steps

1. **Load context.** All tasks for the project with their columns, subtasks, and recent comments. Linked Client (name, toneOfVoice, targetAudience, primaryColor). Project name. Default `since` from the most recent `ClientUpdate.sentAt` for this project (null = include all, used on first run).

2. **Categorize columns (one Haiku call, batched).** Pass column names → get back a map `{ columnName: 'completed' | 'ongoing' | 'issue' | 'skip' }`. Result is per-request, not cached across drafts (column names can change). Each task inherits its column's category. Any column missing from the response → default to `skip`. If the call fails entirely → all tasks default to `ongoing` so the member sees them and can adjust.

3. **Pattern selection on completed tasks.** For tasks tagged `completed`, query active skills with slug prefix `client-update-`. One Haiku call returns which skill IDs apply per completed task.

4. **Pattern execution (parallel `SkillRun` calls).** For each `(task, skillId)` pair, invoke existing `executeSkill` with the task input (title, description, completed subtasks, attachments). Each `SkillRun` is created with `origin: input.origin`. Each returns a statement block (string).

5. **Final assembly (one composer LLM call).** Receives:
   - Categorized task lists (completed with statement blocks; ongoing with subtask progress; issues with brief context)
   - Client tone-of-voice + target audience
   - Suggested links/attachments inferred from task attachments
   Returns structured JSON: `{ subject, bodyMarkdown, suggestedLinks, suggestedAttachmentIds, taskBreakdown }`. The composer LLM call's cost row is logged with `origin: input.origin`.

6. **Return** `DraftPayload` to caller. Modal opens pre-filled.

### 3.3 — Two entry points

- **Project AI tab → primary CTA card** → server action `draftClientUpdate(projectId, scope?)` → calls `composeClientUpdate` directly → opens modal.
- **Project header → secondary button** → same server action, same modal.
- **Chat (agent tool)** — new tool `draft_client_update` registered in `src/lib/agents/tools/registry.ts`. Tool parameters: optional `since` (ISO date string). Tool body calls `composeClientUpdate` with the project's `clientId`/`projectId` resolved from the conversation context. Tool result type `DraftPayload`. `ToolCallCard` renders an inline "📤 Draft ready — Open & review" button that opens the same modal.

### 3.4 — Why deterministic, not free-form agent loop

- Predictable cost ceiling: 1 column-categorizer call + 1 pattern-selector call + N parallel pattern skills + 1 composer call. No runaway loops.
- Same code path for both entry points → same look/feel, same audit trail.
- Skills remain the source of voice truth — admin updates a skill once, every future draft picks it up.

---

## Section 4 — Entry points & UI

### 4.1 — Project AI tab (next to "Activity")

**Tab name:** "AI". Sparkles icon. Layout (top to bottom):

1. **Header strip** — eyebrow `AI WORKSPACE` + client name + chip `Linked to {Client.name}` + (admin-only) link `Manage in Agents tab →`.

2. **Send Client Update CTA card** — prominent, top.
   ```
   📤 Send Client Update
   Auto-summarize project progress for {Client.name}.
   Last sent: 3 days ago (12 tasks)             [ Compose update → ]
   ```
   Only renders when `Client.contactEmail` is set. Otherwise inline notice + (admin-only) link to Client settings.

3. **Usage card (PROJECT_TAB only)** — tokens this month, cost this month, `↗` delta vs last month. Tabular nums. Reads SUM(`AgentMessage.costCents`) + SUM(`SkillRun.costCents`) where `clientId = X AND origin = 'PROJECT_TAB'`.

4. **Agents grid** — cards for each agent on this client (Client Assistant first, then customs). Click → opens existing `AgentChat` component scoped to the agent.

5. **Skills panel** — list of runnable skills (skills with slug prefix `client-update-` are excluded — those are statement-pattern building blocks, not direct member-runnable). "Run" button opens existing skill input modal; result appears in a results drawer. SkillRuns created with `origin: PROJECT_TAB`.

6. **Recent updates panel** — last 10 `ClientUpdate` rows for this project (`SENT` and `FAILED`). Columns: when, scope-summary ("12 tasks: 7✅ 4🔧 1⚠️"), who, status. Click → expand to view subject/body/links/attachments.

7. **Recent conversations panel** — last 10 `AgentConversation` rows for this client where any message has `origin: PROJECT_TAB`. Click → opens `AgentChat` on that conversation. New conversation button → starts a fresh thread.

### 4.2 — Project header

Secondary "Send Client Update" button beside Settings. Same target as the AI tab CTA.

### 4.3 — Floating Client Assistant on project pages

The existing `ClientAssistantPanel` (floating bottom-right button, currently mounted only inside `/agents`) gets mounted on `/projects/[projectId]/*` too, scoped to the project's linked client. Same component, same behavior. All messages and tool calls flow through with `origin: PROJECT_TAB`.

### 4.4 — Draft modal

Opens after `composeClientUpdate` returns. Three regions:

**Top — Recipient bar:**
- `To: {Client.contactEmail}` (read-only)
- CC pills (default from `Client.ccEmails`, member can add/remove for this send)
- Yellow banner if a `SENT` `ClientUpdate` exists for this project within the last 7 days: *"Last update sent 3d ago covering 12 tasks. Send another?"*

**Middle — Tasks included panel:**

```
┌─ Tasks included ──────────────────────────────────────────┐
│ Columns: To Do → skip · In Progress → ongoing             │
│ · Done → completed · Blocked → issue                      │
│                                                           │
│ ✅ Completed (4)                                          │
│   ☑ GBP On-Page SEO                                       │
│   ☑ Page Speed Optimization                               │
│   ...                                                     │
│ 🔧 In Progress (3)                                        │
│   ☑ Mobile Optimization — 3 of 5 steps done               │
│       ✓ Compress hero images                              │
│       ✓ Defer non-critical JS                             │
│       ✓ Enable Brotli                                     │
│       [show 2 remaining]                                  │
│   ☑ 3rd-Party Reviews Landing Page — no subtasks          │
│ ⚠️ Issues (1)                                             │
│   ☑ Blog Migration — comment flagged blocker              │
│ ▸ Show planned/skipped (5)                                │
└───────────────────────────────────────────────────────────┘
```
Each task and each completed-subtask line is checkbox-toggleable. Default all selected (skip section collapsed; member can opt skipped tasks IN).

**Editable fields:**
- Subject (single line, AI-drafted, member edits)
- Body (markdown editor, AI-drafted, member edits)
- Links — each row `[label] [url] [×]`, "+ Add link"
- Attachments — each row with a mode toggle:
  ```
  [thumb] before.png        280 KB   [Inline ▾]   [×]
  [icon]  ahrefs-report.pdf 1.2 MB   [Inline ▾]   [×]
                              [+ From task] [+ Upload]
  ```
  Mode `Inline` (default) → URL embedded in HTML. Mode `Attach to email` → file attached to Gmail. Running total: *"Total attached: 19.5 MB / 25 MB"*. Send disables if attached total exceeds 25 MB.

**Live preview pane (collapsible):** Renders the React Email template with current state. Implementation note: branding env vars (`AGENCY_*`) are server-only — preview is rendered via a server endpoint that returns HTML, not by mounting the email component on the client. Modal calls the endpoint as the member edits (debounced 300 ms).

**Actions:** `Cancel` (discards in-memory draft) | `Send` (calls `sendClientUpdate`).

### 4.5 — Categorizer transparency

The column → category mapping decided by the AI is shown verbatim in the modal so members can see how the board was interpreted. They don't override here in v1; if they disagree they uncheck individual tasks.

### 4.6 — Per-update audit / project history

The "Recent updates" panel on the AI tab is the canonical view of past sends. No per-task badge (since v1 uses a project-level trigger), and no entries in the project Activity tab beyond the existing `ActivityLog` write on send/fail.

---

## Section 5 — Email template

### 5.1 — File layout

```
src/lib/email-templates/client-update/
  base-layout.tsx        # Magnet Marketing branded layout (separate from BaseLayout)
  client-update.tsx      # Main template — receives DraftPayload + context
  components/
    section-header.tsx
    task-list.tsx
    links-block.tsx
    attachments-block.tsx
```

### 5.2 — Branding (env-driven)

```env
AGENCY_NAME="Magnet Marketing"
AGENCY_LOGO_URL="https://..."        # optional, falls back to text wordmark
AGENCY_PRIMARY_COLOR="#0EA5E9"       # used for headers, CTA buttons
AGENCY_REPLY_TO="hello@magnetmarketing.com"   # optional Reply-To header
```

No `Unsubscribe` link — these are direct client comms, not marketing.

### 5.3 — Template structure

1. Header — agency logo/name + primary color band.
2. Greeting — `Hi {Client.name},`. Composer can override the salutation.
3. Opening paragraph — composer-generated, ~2 sentences.
4. **`✅ Completed`** section — for each completed task, the pattern-skill statement block (already in client voice). Each block can include inline links/attachments referenced by ID.
5. **`🔧 In Progress`** section — for each ongoing task: bold title + "X of Y steps done" + bulleted list of completed subtask titles.
6. **`⚠️ Issues`** section — only rendered if there are any. Brief: task title + one-line context from agent + (optional) what's blocking.
7. Links block — `links[]` rendered as styled CTA buttons (one per line, agency-color background).
8. Attachments block —
   - Images (`mimeType` starts `image/`) → inline `<img src={attachment.url} />` thumbnails (max width 280px), click-through to full URL.
   - Other files (PDF, video, etc.) → file-icon + filename + size, click-through link.
9. Closing — composer-generated sign-off + agency rep name (defaults to triggering team member's name; not editable in v1).

### 5.4 — Plain-text fallback

Auto-generated from the markdown body for clients on text-only mail readers. No images, links rendered as `Label (url)`.

---

## Section 6 — Send mechanics

### 6.1 — Server action

`sendClientUpdate(input)` in `src/actions/agents/project-invocation.ts`.

```ts
export interface SendClientUpdateInput {
  projectId: string
  subject: string
  bodyMarkdown: string
  links: Array<{ label: string; url: string }>
  attachmentRefs: Array<{ attachmentId: string; mode: 'inline' | 'file' }>
  ccEmails: string[]
  taskBreakdown: Array<{
    taskId: string | null
    taskTitle: string
    category: 'completed' | 'ongoing' | 'issue'
    columnName: string | null
    subtasksDone: number
    subtasksTotal: number
    completedSubtaskTitles: string[]
  }>
  scopeSince: Date | null
  skillsUsed: string[]
}
```

### 6.2 — Flow

1. `requireProjectMembership(projectId)` → returns `{ userId, client, origin }`.
2. **Idempotency window**: query for an existing `ClientUpdate` for this `projectId` with `sentAt > now - 30s`. If one exists, return its id without re-sending.
3. **Validate**: `client.contactEmail` exists; total `file`-mode attachment size ≤ 25 MB; subject + body non-empty; at least one task in breakdown.
4. **Render** markdown → HTML via existing markdown utility (same one already used elsewhere in app).
5. **Render React Email** template `client-update.tsx` with `{ client, agencyEnv, subject, html body, links, attachments, taskBreakdown, triggeredBy }`.
6. **Resolve attachments**:
   - `inline` → already in HTML via `attachment.url` (no work).
   - `file` → fetch bytes (`attachment.url` if remote, disk read if local storage). Pass to Gmail.
7. **Extend `src/lib/gmail.ts`** to accept an optional `attachments` param and build `multipart/mixed` Gmail messages when provided.
8. Call `sendEmail({ to: client.contactEmail, cc: ccEmails, subject, react, attachments, replyTo: AGENCY_REPLY_TO })`.
9. **On success**:
   - Create `ClientUpdate` row (`status: SENT`, `sentAt: now`, `bodyHtml: rendered`).
   - Bulk-create `ClientUpdateTask` rows from `taskBreakdown` (skip rows are not persisted).
   - Insert an `ActivityLog` entry: *"{user.name} sent client update covering {N} tasks"*.
   - `revalidatePath('/projects/[projectId]')` so AI tab + recent updates list refresh.
10. **On failure**:
   - Create `ClientUpdate` row (`status: FAILED`, `errorMessage`).
   - Insert `ActivityLog` entry: *"Client update send failed: {error}"*.
   - Throw — server action returns error to modal.

---

## Section 7 — Edge cases & errors

| Scenario | Behavior |
| --- | --- |
| Project has no linked Client | Send Client Update button hidden. AI tab empty state with admin-only link to settings. |
| Linked Client has no `contactEmail` | Button hidden. Inline notice on AI tab: *"Add a client contact email to enable client updates"* + (admin-only) link. |
| Non-member tries to call action | `requireProjectMembership` throws → 403 → toast on client. |
| Composer LLM error (rate limit, timeout) | Modal opens with error banner: *"Couldn't auto-draft. Try again or compose manually."* + empty editable fields. Member can write + send manually. |
| Categorizer LLM error | Falls back to grouping all tasks under "ongoing." Member can re-categorize manually by toggling. |
| One pattern-skill fails | Other skills continue. Composer assembly receives whatever succeeded. Failed skills logged in `SkillRun` with `status: FAILED`. |
| Gmail send fails (auth, rate limit, bad recipient) | `ClientUpdate.status = FAILED`, error message stored. Modal toast surfaces error. Member can re-open the failed update from AI tab and retry. |
| Attachment fetch fails during send | The single attachment is dropped from the email; warning surfaces in toast: *"Couldn't attach `walkthrough.mp4`. Sent without it."* `ClientUpdate` records succeed. |
| Multiple `ClientProjectLink` rows on one project | Use first link; log warning to console. (Schema allows but UI maintains 1:1.) |
| Task deleted between draft and send | `taskId` becomes `null` in `ClientUpdateTask` (FK is `onDelete: SetNull`). Audit row preserves `taskTitle` snapshot. |
| Subtask renamed/deleted between draft and send | `completedSubtaskTitles` snapshot is what was captured at draft time → still appears in email + audit. |
| Member presses Send twice quickly | First call returns success/failure. Second call within 30s sees the existing row → returns it instead of re-sending. |
| Cost rollup races (two concurrent drafts on same project) | Each draft creates its own `SkillRun` / `AgentMessage` rows independently. SUM-aggregations are racy-safe. |
| Concurrent chat in shared thread | Each message is its own LLM call sequenced per request; cost bills correctly; conversation history is the source of truth for any new reply. No locks. Members are encouraged via UI to start new conversations for new working sessions. |

---

## Section 8 — Out of scope for v1

- WhatsApp send.
- Draft persistence (modal-local only).
- Structured before/after photo pairs.
- Per-column categorizer override UI.
- Multiple `ClientContact` records.
- Auto-trigger sends on task status change.
- Approval workflow (member → manager → send).
- Email open/click tracking.
- Per-client tone/structure overrides beyond existing `Client.toneOfVoice`.
- i18n.
- Sent updates fed into memory extraction.

---

## Open implementation questions (to resolve in the plan)

1. **Markdown utility** — confirm which markdown lib is already in the codebase for converting `bodyMarkdown` → HTML before passing into React Email rendering. (Likely `react-markdown` or similar.)
2. **Public URL for local-storage attachments** — verify that the existing `Attachment.url` for `storageType: LOCAL` is reachable without auth from the recipient's email client. If not, expose a signed-URL endpoint for client-update inline rendering.
3. **Idempotency window** — 30 seconds is a hand-pick. Confirm or tighten/loosen based on expected human reaction time.
4. **Per-column override UI** — deferred to v2 unless the AI categorizer proves wrong frequently in practice.
5. **Floating Client Assistant on project pages** — confirm the existing `ClientAssistantPanel` doesn't already conflict with the existing `FloatingChat` widget in the bottom-right corner of project pages. May need stacking strategy.
6. **`AGENCY_LOGO_URL` and other env vars** — server-only. The live preview in the modal uses a server-side render endpoint, not client-side template mounting. Confirmed — no `NEXT_PUBLIC_*` exposure needed.
