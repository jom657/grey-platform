# Per-Task Email Templates — Design

**Status:** Draft
**Date:** 2026-06-02
**Author:** Jom + Claude

## Problem

When a team member finishes a specific task (e.g., "Blog post published", "Website page live", "SEO audit complete"), they want to ping the client about that single deliverable — quick, focused, "here's what we just shipped". Today the only client-comms path is the existing Send Client Update flow, which is a bulk multi-task progress email composed by an LLM pipeline. That flow is overkill for a single-task ping: it pulls every task in the project, runs ~9 LLM calls, and renders a multi-section "What we completed / In progress / Issues" email. Members end up either skipping client comms or writing one-off Gmail messages outside MagnetOS, which kills the audit trail.

## Goal

Give members a one-task-one-email path: admin-curated reusable templates, attach a default template per task (optional), member clicks "Email client" inside the task modal, picker → preview → send. Static templates with variable substitution — no LLM in the hot path, instant, predictable. All sends tracked alongside existing `ClientUpdate` records so the project's audit feed shows both kinds of comms in one place.

## Non-goals (v1)

- Auto-send when a task moves to a "Done" column — deferred (the data model supports it; we ship the manual flow first)
- Per-column or per-project default templates — only per-task defaults
- LLM polish / AI rewriting — templates are static. Pure string substitution.
- Subtask, project, or date variables — only the variables in §1
- Scheduled sends ("send at 9am tomorrow")
- Free-form "send to anyone" recipient input — always goes to `Client.contactEmail`
- Template versioning / drafts — overwrite-in-place
- Template categories / folders — flat list until count justifies grouping
- Daily digest entry for sent task emails — they appear in `RecentUpdatesPanel`
- Open / click tracking beyond Resend's defaults

## Decisions (summary)

| Decision | Choice |
|---|---|
| Template intelligence | Static markdown + `{{variable}}` substitution. No LLM in send path. |
| Template scope | Global library — one set across all clients/projects |
| Storage | New `EmailTemplate` Postgres table |
| Management surface | New "Email" tab on the existing `/templates` page (alongside Project Templates) |
| Trigger flow | Picker by default; admin can pre-attach a default template per task |
| Trigger placement | "Email client" button inside `TaskModal` (team-side only) |
| Send semantics | Picker → editable preview modal → Send (not one-click fire) |
| Recipient | `Client.contactEmail` + editable CC (pre-fills with `Client.ccEmails`) |
| "Send me a copy" | Checkbox that CCs the sender |
| Attachments | Attachment picker scoped to the source task only (no cross-task picker) |
| Tracking | Reuse `ClientUpdate` with a `kind` discriminator (`BULK_PROGRESS` \| `TASK_EMAIL`) |
| Email rendering | New lean `TaskEmailTemplate.tsx` React Email component (not the bulk template) |
| Variables | `task_title`, `task_description`, `task_url`, `client_name`, `client_first_name`, `agency_name` |
| Access — manage | `requireAdminOrManager()` |
| Access — send | `requireProjectMembership()` (team members; CLIENT users blocked) |
| Idempotency | 30s window on `(taskId, kind=TASK_EMAIL, status=SENT)` |

## Data model

Three changes — one new model, one Task column, two ClientUpdate columns.

```prisma
model EmailTemplate {
  id           String   @id @default(cuid())
  name         String                   // "Blog post live", "Audit complete"
  description  String?                  // shown as subtitle in the picker
  subject      String                   // supports {{variable}} substitution
  bodyMarkdown String   @db.Text        // supports {{variable}} substitution
  enabled      Boolean  @default(true)
  createdById  String
  createdAt    DateTime @default(now())
  updatedAt    DateTime @updatedAt

  createdBy User           @relation("EmailTemplateCreator", fields: [createdById], references: [id])
  defaultOn Task[]         @relation("TaskDefaultEmailTemplate")
  sends     ClientUpdate[]

  @@index([enabled, name])
}

model Task {
  // ...existing fields
  defaultEmailTemplateId String?
  defaultEmailTemplate   EmailTemplate? @relation("TaskDefaultEmailTemplate", fields: [defaultEmailTemplateId], references: [id], onDelete: SetNull)
}

enum ClientUpdateKind {
  BULK_PROGRESS
  TASK_EMAIL
}

model ClientUpdate {
  // ...existing fields
  kind            ClientUpdateKind @default(BULK_PROGRESS)
  emailTemplateId String?
  emailTemplate   EmailTemplate?   @relation(fields: [emailTemplateId], references: [id], onDelete: SetNull)
}
```

**Migration notes**:
- Existing `ClientUpdate` rows default to `kind = BULK_PROGRESS` — preserves history without backfill scripts.
- `onDelete: SetNull` on both `defaultEmailTemplateId` and `emailTemplateId` so admins can delete a template without cascading to tasks or audit history.
- `enabled` flag (vs. hard delete) is the recommended path — preserves "used N times" counts on the audit log.

## Variables and substitution

Supported tokens, resolved server-side at send time:

| Token | Source |
|---|---|
| `{{task_title}}` | `Task.title` |
| `{{task_description}}` | `Task.description` (markdown left as-is) |
| `{{task_url}}` | `${NEXT_PUBLIC_APP_URL}/projects/${projectId}?taskId=${taskId}` |
| `{{client_name}}` | `Client.name` |
| `{{client_first_name}}` | Parsed from `Client.contactName` if present; else best-effort parse of the local-part of `Client.contactEmail`; falls back to empty string |
| `{{agency_name}}` | `process.env.AGENCY_NAME` (same as bulk template) |

**Substitution function** lives in `src/lib/email-templates/substitute.ts` — pure function, unit-testable:

```ts
substituteVariables(template: string, vars: Record<string, string>): string
```

Rules:
- Replace exact `{{name}}` occurrences (no whitespace inside braces, no nested expressions).
- Unknown tokens are **left as-is** so authoring mistakes are visible to the admin in the preview pane and to members in the send modal.
- Empty values substitute to empty strings (no "undefined" leaking through).
- Substitution runs against BOTH subject and body before render.
- **One canonical substitution point**: a `resolveTaskEmailTemplate(taskId, templateId)` server action returns `{ subject, body }` with all variables substituted. Called by the member modal when the template picker changes, and by the admin preview against the synthetic example. The send action takes the (possibly member-edited) subject/body verbatim and does not re-substitute — substitution already happened when the template was resolved. If the member edits to introduce a new `{{var}}` string, it goes out literally (matches the "leave unknown tokens visible" rule).

## Template management — `/templates` becomes tabbed

The existing `/templates` page (currently "Project Templates" only) becomes a tabbed surface.

**Routes**:

```
/templates                          # tabbed list — modified existing page
  ?tab=project (default)            #   → existing Project Templates UI, unchanged
  ?tab=email                        #   → new Email Templates list
/templates/new                      # project template create — unchanged
/templates/[templateId]/edit        # project template edit — unchanged
/templates/email/new                # email template create — NEW
/templates/email/[id]/edit          # email template edit — NEW
```

**Access**: existing page-level gate (ADMIN or MANAGER) applies to both tabs. CLIENT users redirect to `/dashboard`.

**Tab implementation**: client-side tab component synced via `?tab=` searchParam (same pattern as the analytics source switcher). Server component reads the param, hydrates the active tab's data only — the inactive tab isn't queried.

**Email tab — list view**:
- Columns: name, description (truncated), enabled toggle, last updated, "Used N times" (count of `ClientUpdate` rows where `emailTemplateId = this.id` AND `status = SENT`), action menu (Edit, Duplicate, Delete).
- Primary action: "New email template" button → `/templates/email/new`.
- Empty state: centered "No email templates yet" + CTA to create the first one.

**Email tab — editor** (used by both create and edit pages):
- Fields: name (required), description (optional, single-line), subject (required, supports vars), body markdown (required, supports vars), enabled (default true).
- Two-pane: form on the left, **live preview** on the right.
- Preview renders the **full `TaskEmailTemplate` React Email component** (the same chrome the client sees) using a fixed synthetic example: `task_title = "Sample task"`, `task_description = "A short description of what was done."`, `client_name = "Acme Co"`, `client_first_name = "Sam"`, `task_url = "https://example.com/tasks/sample"`, `agency_name = AGENCY_NAME`. No real client/task data needed for preview. Iframe sandbox pattern (same as the member send modal preview).
- Variables reference panel below the body field — clickable chips that insert the token at the cursor position.
- Server validation rejects empty name/subject/body; client-side errors inline on the field.

**Server actions** in `src/actions/email-templates.ts`:
- `listEmailTemplates(opts?: { onlyEnabled?: boolean })` — used by admin list (all) and member picker (enabled only)
- `getEmailTemplate(id)`
- `createEmailTemplate(input)`
- `updateEmailTemplate(id, input)`
- `deleteEmailTemplate(id)`
- `toggleEmailTemplate(id, enabled)`
- `resolveTaskEmailTemplate(taskId, templateId)` → `{ subject, body }` with variables substituted from the task + project + client context. Used by the member modal on template-pick.
- `resolveTaskEmailTemplateSynthetic(templateId)` → `{ subject, body }` substituted against the fixed synthetic example. Used by the admin editor preview.
- All mutations gated by `requireAdminOrManager()`. `listEmailTemplates` and the two `resolve*` actions allow any authenticated team member (`resolveTaskEmailTemplate` additionally requires `requireProjectMembership(task.projectId)`).

## Member send flow — `TaskModal` integration

**One new button in the task modal action row**: "Email client" (mail icon).

- Hidden from CLIENT users (`requireProjectMembership` covers this on the server; the button itself is conditional on the user's role in the client component).
- Disabled with tooltip when:
  - Project has no linked Client → tooltip: "Link a client in project settings"
  - Client has no `contactEmail` → tooltip: "Set a contact email for this client"
- If `task.defaultEmailTemplateId` is set, the button label becomes **"Send completion email"** and clicking opens the modal with that template preselected.
- Otherwise label is **"Email client"** and the modal opens to the picker (no template selected — member must pick).

**Admin-only field inside `TaskModal`**: "Default email template" dropdown in the right-rail metadata section (alongside priority/assignee). Visible only to ADMIN/MANAGER. Sets `Task.defaultEmailTemplateId`. Includes a "None" option to clear the default.

**`SendTaskEmailModal`** — new component at `src/components/task/send-task-email-modal/SendTaskEmailModal.tsx`:

Structure (top-to-bottom):

1. **Template picker** — combobox listing enabled templates by name + description. Preselected to `task.defaultEmailTemplateId` if set.
2. **Recipient** — "To: client@example.com" (static, shows `Client.contactEmail`) + editable CC chip input pre-filled with `Client.ccEmails`.
3. **"Send me a copy"** checkbox — when checked, the sender's email is added to CC at submit time.
4. **Subject** — editable input. Substituted from the picked template; updated whenever the picker changes.
5. **Body (markdown)** — editable textarea. Substituted from the picked template; updated whenever the picker changes.
6. **Attachment picker** — task's own attachments only, each with checkbox + Inline/Attach-file dropdown (mirrors the existing bulk modal's row UI). Attachment metadata is passed in as a prop from `TaskModal` (already loaded with the task) — no separate server roundtrip on modal open.
7. **Email preview** — collapsible section. When opened, debounced fetch to a new preview server action that renders the full React Email component with current state. Same iframe sandbox pattern as the bulk modal.
8. **Footer** — Cancel + Send. Send disabled when no template picked, subject empty, body empty, or attachments exceed 25 MB Gmail limit.

**Picker swap behavior**: when the member changes the picker selection after editing subject/body, prompt "Reset edits? Your changes will be replaced." with Cancel/Reset buttons. Cancel keeps the old template selected.

## Email rendering — new lean React Email component

**New file**: `src/lib/email-templates/task-email/task-email.tsx`

Visual structure:
- Agency header (logo + name) — pulled from `AGENCY_NAME`, `AGENCY_LOGO_URL`, `AGENCY_PRIMARY_COLOR` env vars (same as bulk template).
- Warm intro line — fixed: "A quick update from {agency_name}." (Header copy; not configurable in v1.)
- Body — rendered HTML from substituted markdown. Uses the existing `renderMarkdownToHtml` helper.
- Optional inline attachments — rendered the same way as the bulk template: `<img>` for images, link card for files. Reuses the existing inline-attachment helper (extracted into a shared module if not already).
- Sign-off — "— {agency_name}" (no individual sender name; matches bulk template behavior).

**Shared module** — if the inline-attachment renderer isn't already extracted from `client-update.tsx`, extract it to `src/lib/email-templates/_shared/inline-attachments.tsx`. Both bulk and task templates import from there.

**No** "What we completed / In progress / Issues" sections. **No** task breakdown. **No** CTA button rows (links go in the body markdown itself if needed).

## Backend wiring

**Send server action** — `src/actions/task-emails.ts`:

```ts
sendTaskEmail({
  taskId: string,
  templateId: string,
  subject: string,
  bodyMarkdown: string,
  ccEmails: string[],
  sendCopyToSender: boolean,
  attachmentRefs: AttachmentRef[]   // reuse existing type from bulk modal
}): Promise<{ id: string; idempotent: boolean }>
```

Flow:

1. `requireProjectMembership(task.projectId)` — auth gate, throws for CLIENT users.
2. Load task (with project + client + attachments). Reject if project unlinked or client missing `contactEmail`.
3. Load `EmailTemplate` by id. Reject if not found or `enabled = false` — toast in modal prompts member to pick another.
4. **Idempotency** — look for `ClientUpdate` where `kind = TASK_EMAIL`, source task matches via `ClientUpdateTask`, `status = SENT`, `sentAt > now - 30s`. If found, return `{ id, idempotent: true }`.
5. Use the (possibly member-edited) subject/body verbatim. No re-substitution — substitution happened at template-pick time via `resolveTaskEmailTemplate`. If the member typed raw `{{whatever}}` in their edits, it goes out literally (matches the substitution rule that unknown tokens are visible).
6. Resolve attachments — same `fetchAttachmentBytes` helper as bulk `sendClientUpdate`. 25 MB Gmail limit guard.
7. Resolve effective CC list: provided `ccEmails` + sender's email if `sendCopyToSender`. Dedupe.
8. Render `TaskEmailTemplate` to HTML via `@react-email/components` `render()`.
9. `sendEmail(...)` via existing Resend wrapper. `fromName: AGENCY_NAME`, `replyTo: AGENCY_REPLY_TO`.
10. On success: create `ClientUpdate { kind: TASK_EMAIL, emailTemplateId, taskLinks: [{ taskId, taskTitle, category: 'completed', columnName, subtasksDone: 0, subtasksTotal: 0, completedSubtaskTitles: [] }], bodyHtml: <snapshot>, status: SENT, sentAt: now() }`.
11. On failure: create `ClientUpdate { ..., status: FAILED, errorMessage }`. Same pattern as bulk.
12. Best-effort `ActivityLog { type: 'TASK_EMAIL_SENT', metadata: { clientUpdateId, taskId, templateId } }`.
13. `revalidatePath('/projects/[projectId]')`.

**Preview server action** — same file, same input shape minus the send-specific fields. Returns `{ html: string }`. Used by the modal's collapsible preview pane via a thin `/api/task-emails/preview` POST route (mirrors the existing `/api/agents/client-updates/preview` pattern).

**Existing `RecentUpdatesPanel`** — already queries `ClientUpdate` rows. Adds `kind` to its row renderer:
- `BULK_PROGRESS` rows render as today.
- `TASK_EMAIL` rows render with a different icon (e.g., single envelope vs. stack), title pattern `"Task email: <task title>"`, link points to the task instead of the client update detail page.

## Access gates and edge cases

| Surface | Gate |
|---|---|
| `/templates?tab=email` (list, create, edit) | ADMIN or MANAGER — same page-level redirect as today |
| All `email-templates.ts` mutations | `requireAdminOrManager()` |
| `listEmailTemplates()` (member picker) | any authenticated user; filters to `enabled = true` |
| `sendTaskEmail()` | `requireProjectMembership(task.projectId)` — CLIENT users blocked |
| Setting `Task.defaultEmailTemplateId` | ADMIN/MANAGER only (gated in the task update server action) |
| "Email client" button | Hidden in `TaskModal` for CLIENT users |

**Edge cases**:

- **Template deleted while modal is open** → server action returns "Template no longer exists" → toast + close modal. Member reopens with refreshed list.
- **Template disabled mid-flow** → server action rejects on send. Toast: "This template is no longer available. Pick another." Modal stays open with picker open.
- **Task has no `defaultEmailTemplateId`** → button label stays "Email client"; modal opens with no template preselected; Send disabled until picker selection made.
- **Project unlinked from Client** → button disabled with tooltip pointing to project settings.
- **Client has no `contactEmail`** → button disabled with tooltip pointing to client settings.
- **Variable references a missing field** (e.g., `{{client_first_name}}` when `Client.contactName` is null and email local-part is unparseable) → substitutes to empty string. Substitution function logs a debug warning for observability.
- **Attachment fetch fails** (Google Drive 404, local file deleted) → skip that attachment, continue with the rest. Don't fail the whole send. Toast notes "1 attachment skipped (unavailable)".
- **Double-click on Send** → 30s idempotency window catches it server-side; second call returns `{ idempotent: true }` and the modal closes normally.
- **Anchor template count for `defaultEmailTemplateId`** — if an admin disables a template that's set as a default on N tasks, the dropdown on those tasks still shows the (disabled, italicized) template name so admins can see what's set, but the member's "Send completion email" button label falls back to "Email client" and the picker doesn't preselect it.

## Out of scope / explicitly punted

Already in non-goals at the top — reiterating the most likely "why didn't you add X" questions:

- **Auto-trigger on column move** — data model supports `Task.defaultEmailTemplateId`; v2 can wire a column-move hook to open the preview modal automatically when a task with a default template lands in a column marked "completion". v1 stays manual.
- **Per-column / per-project defaults** — task-level default is enough for v1. If a project has 50 "Done" tasks per month all using the same template, the admin can pre-attach them in bulk by clicking through (or via a future bulk-edit UI).
- **AI polish** — explicitly rejected during brainstorm. The whole point of this feature is fast/predictable/cheap. The existing Send Client Update flow covers the AI-composed case.
- **Subtask / project / date variables** — not requested. Easy to add later by extending the substitution map without schema changes.
- **CLIENT-visible received-emails log** — out of scope. CLIENT users see their requests via the Client Requests flow, not a separate received-emails view.
- **Template-level default CC list** — CC always defaults from `Client.ccEmails`. Templates don't carry their own CC list (would complicate the data model and is rarely needed when global library + per-client recipients works).

## Open questions

None at write time. All design decisions resolved during brainstorm.
