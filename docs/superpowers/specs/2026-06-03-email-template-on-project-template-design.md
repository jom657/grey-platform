# Email Template Pre-fill on Project Templates — Design

**Status:** Draft
**Date:** 2026-06-03
**Author:** Jom + Claude

## Problem

The Per-Task Email Templates feature (shipped 2026-06-02) lets admins pre-attach an `EmailTemplate` to a `Task` via `Task.defaultEmailTemplateId` so the "Email client" button on that task says *"Send completion email"* and opens the picker with the right template selected. This works great for one-off tasks created by hand, but every project we spin up from a `ProjectTemplate` arrives with that field empty — even when the underlying task is exactly the kind of task that should always fire a specific email (e.g., *"Welcome Call" → "Welcome email"*, *"SEO Audit Complete" → "Audit ready email"*). Today admins must walk through every newly-created project and set the default per task by hand, which is tedious enough that they skip it and the feature goes underused.

## Goal

Let admins pre-wire `defaultEmailTemplateId` at the `TemplateTask` layer so it carries through automatically when a project is created from that template. One field on the template task, one extra line in the instantiation loop — every project spun up from the template inherits the assignment for free.

## Non-goals (v1)

- **Retroactive updates to existing projects.** Changing the template's email-template assignment later does NOT touch already-created projects/tasks (decision: pure pre-fill, option A from brainstorm).
- **Bulk-apply / sync tool** to push template changes onto existing instantiated projects (option C from brainstorm — deferred).
- **Per-column or per-status defaults** (e.g., "every task that lands in Done fires X email") — only per-template-task defaults.
- **Cross-template duplication** — moving a task between templates doesn't carry the email template.
- **AI-suggested template** based on task title.
- **Surfacing the email template on `TemplateSubtask`** — subtasks don't have their own send button; only tasks do.

## Decisions (summary)

| Decision | Choice |
|---|---|
| Carry-over semantics | Pure pre-fill — copy on project creation, then independent |
| Storage | New nullable `TemplateTask.defaultEmailTemplateId` FK to `EmailTemplate` |
| FK behaviour | `onDelete: SetNull` (matches `Task.defaultEmailTemplate` already in schema) |
| UI surface | New email-template picker in the existing `TemplateTaskEditor`, next to title / priority / due-days |
| List-view affordance | Small mail icon + template name chip on template tasks that have one pre-attached |
| Permission gate | `requireManager()` — same gate as every other template-task mutation in `actions/templates.ts` |
| Carry-over insertion point | Add `defaultEmailTemplateId: task.defaultEmailTemplateId` to `prisma.task.create({ data: ... })` at `actions/templates.ts:722` |
| Picker filter | `enabled: true` only (matches TaskModal picker behaviour) |
| Migration | Additive nullable column — no backfill, zero impact on existing templates |

## Data model

One additive change to `prisma/schema.prisma`:

```prisma
model TemplateTask {
  id          String   @id @default(cuid())
  title       String
  description String?
  position    Int
  priority    Priority @default(MEDIUM)
  dueDays     Int?
  columnId    String
  templateId  String
  defaultEmailTemplateId String?       // NEW

  template    ProjectTemplate   @relation(fields: [templateId], references: [id], onDelete: Cascade)
  column      TemplateColumn    @relation(fields: [columnId], references: [id], onDelete: Cascade)
  assignees   User[]            @relation("TemplateTaskAssignees")
  departments Department[]      @relation("TemplateTaskDepartments")
  subtasks    TemplateSubtask[]
  defaultEmailTemplate EmailTemplate? @relation("TemplateTaskDefaultEmail", fields: [defaultEmailTemplateId], references: [id], onDelete: SetNull)   // NEW
}

model EmailTemplate {
  // ... existing fields unchanged
  defaultOnTemplateTasks TemplateTask[] @relation("TemplateTaskDefaultEmail")   // NEW reciprocal
}
```

Migration name: `add_default_email_template_to_template_task`. Pure additive, no backfill required, no impact on existing rows.

## Server actions

Two touchpoints in `src/actions/templates.ts`:

1. **`updateTemplateTask(taskId, data)`** — extend the `data` shape to accept `defaultEmailTemplateId: string | null` and pass it through to the `prisma.templateTask.update` call. Empty string / `null` means "clear the assignment". Guarded by `requireManager()` (already in place).

2. **Project instantiation loop** — inside `applyTemplate` (or whichever action wraps the `prisma.task.create` at line 722), add one field:

   ```ts
   await prisma.task.create({
     data: {
       // ... existing fields ...
       defaultEmailTemplateId: task.defaultEmailTemplateId,  // NEW
     },
   });
   ```

   That's the entire copy logic. After this point the new `Task` row is fully independent of the source `TemplateTask` — matches how `title`, `description`, `priority`, `dueDays` already behave.

No new server actions are needed. We piggyback on the existing `listEmailTemplates()` action (from the per-task-email-templates feature) to populate the picker.

## UI

**1. Template-task editor (per-task config inside `/templates/[id]/edit` or wherever `TemplateTaskEditor` lives)**

Add a `<EmailTemplatePicker>` (the same combobox already used in `TaskModal`'s properties grid — we reuse the component, don't fork it) in the properties area next to **Priority** / **Due days**. Empty state shows "No default email template" with a *Pick template* CTA. Selected state shows the template name + a small × to clear. Component contract:

```tsx
<EmailTemplatePicker
  value={templateTask.defaultEmailTemplateId}
  onChange={(id) => updateTemplateTask(templateTask.id, { defaultEmailTemplateId: id })}
/>
```

**2. Template tasks list (the per-column task list shown in the template editor)**

When a template task has `defaultEmailTemplateId` set, render a small mail-icon chip with the template name next to the existing priority pill. Sky-500 to match the per-task email row colour in `RecentUpdatesPanel`. Hover tooltip: *"Will pre-fill on new projects"*.

**3. Project creation flow**

No UI change. The pre-fill happens silently when `applyTemplate` runs.

**4. (Optional v1 polish — flag, not blocker)**

In `TaskModal`, when a task has `defaultEmailTemplateId` AND its project came from a template, show a faint *"Pre-filled from template"* hint above the existing email-template picker. Helps admins understand the provenance. Could be deferred to v2.

## Permissions

No new gates. Existing rules cover this:

- **Template task mutations** — already guarded by `requireManager()` in `actions/templates.ts`. The new picker simply flows through `updateTemplateTask`, which already requires manager.
- **Project creation from template** — already requires manager. Pre-fill is invisible to non-managers.
- **Sending the email** — unchanged from the existing per-task-email-templates flow. `requireProjectMembership()` on the send action; CLIENT users still blocked from the send button.

## Edge cases

| Case | Behaviour |
|---|---|
| Template's email template is deleted before project creation | `SetNull` clears `TemplateTask.defaultEmailTemplateId`. New projects get tasks with no default. No error. |
| Template's email template is deleted AFTER project creation | Only affects the template task. Tasks already created from it retain whatever they copied (or `SetNull` clears them via the existing `Task.defaultEmailTemplate` FK). Independent of the template change. |
| Template's email template is disabled (not deleted) | Pre-fill still happens on new projects. The `SendTaskEmailModal` already filters disabled templates from its picker, so the user sees the assignment but can't send through it until re-enabled. Same behaviour as existing `Task.defaultEmailTemplateId` against a disabled template. |
| Admin changes the template's assignment in March, existing January projects | Existing tasks unchanged. Only projects created from March onward inherit the new assignment. Documented as expected behaviour (see Non-goals). |
| Template task deleted but the project that was spun off still exists | Project tasks unaffected — they were copies. |
| Two templates have a task that's been duplicated/forked from one to the other | Each holds its own `defaultEmailTemplateId` independently. No shared link. |

## Files touched

Verified during spec authoring against the actual codebase:

- `prisma/schema.prisma` — add `defaultEmailTemplateId` + relation on `TemplateTask`, reciprocal relation on `EmailTemplate`
- `prisma/migrations/<timestamp>_add_default_email_template_to_template_task/migration.sql` — new migration
- `src/actions/templates.ts` — extend `updateTemplateTask` signature to accept `defaultEmailTemplateId`; add one line to `applyTemplate`'s task creation loop (line ~722, inside `prisma.task.create`)
- `src/components/template/template-builder.tsx` — mount the email-template picker on each template task row; render the mail-icon chip on tasks with a pre-attached template
- `src/components/task/email-template-select.tsx` — **NEW**, extracted reusable component. Today the picker logic lives inline inside `src/components/task/task-modal.tsx` (lines ~116-126 for the `listEmailTemplates` fetch + ~574-585 for the shadcn `<Select>` with a `"__none__"` sentinel). We extract it once so the template-builder and task-modal share one implementation; task-modal is refactored to use the new component.
- `src/types/index.ts` (or wherever `TemplateTask` types live) — extend the TS shape returned by `getTemplate` to include `defaultEmailTemplateId` + the joined `defaultEmailTemplate` row (id + name only)

No changes needed in: `src/actions/email-templates.ts` (existing `listEmailTemplates` is reused as-is), `SendTaskEmailModal`, `RecentUpdatesPanel`, any email rendering code, or any analytics/audit code.

## Test plan

Manual (since the templates surface has no Jest coverage today):

1. Create an email template *"Welcome email"* via `/templates` Email tab.
2. Create a project template *"SEO Onboarding"* with a *"Welcome Call"* task. In the template editor, attach *Welcome email* to *Welcome Call*. Verify the mail-icon chip renders.
3. Create a new project from the *SEO Onboarding* template. Open the *Welcome Call* task — confirm the "Email client" button reads *"Send completion email"* and the picker pre-selects *Welcome email*.
4. Edit the template — switch the assignment on *Welcome Call* to *Welcome email v2*. Create another project. Verify the new project gets *v2* and the original project still has the original *Welcome email*.
5. Delete *Welcome email*. Verify the template task's assignment clears (`SetNull`) and the original project's task assignment also clears.
6. Disable *Welcome email v2*. Create another project. Verify the template task still shows the assignment, the new task carries it, but the SendTaskEmailModal hides it from the active picker.
7. Try to update `defaultEmailTemplateId` as a non-MANAGER role — verify the action returns the existing unauthorized error.

Optional Jest tests (recommended but not blocking — match the per-task-email-templates spec's pattern):
- `actions/templates.test.ts` — extend the existing suite (if any) with one happy-path test for `updateTemplateTask({ defaultEmailTemplateId })` and one for the `applyTemplate` carry-over.

## Migration & rollout

1. Run `prisma migrate dev --name add_default_email_template_to_template_task` on the dev DB.
2. Deploy schema + code together (single PR).
3. Existing project templates work unchanged (column nullable, no backfill).
4. Existing projects created before this ship continue to behave identically — no automatic pre-fill on already-instantiated tasks.

## Risks

- **Low.** This is a single nullable column, one UI mount, one line in the instantiation loop. The biggest risk is forgetting to wire the picker's `onChange` to the `updateTemplateTask` action — covered by manual test step 2.
- **Component re-use risk.** If the existing email-template picker in `TaskModal` is tightly coupled to `Task` semantics (e.g., references `task.id` internally for some reason), we may need to extract a thinner shared component. Likely a quick refactor, not a blocker.

## Open questions

None blocking. Confirmed during brainstorm: pure pre-fill (option A), no bulk-apply tool, no live link.

## Out of scope (future v2)

- Bulk-apply: "Update existing projects using this template" button (option C from brainstorm).
- Per-column defaults: "every task that lands in Done fires X email."
- Email template assignment on `TemplateSubtask`.
- AI-suggested email template based on task title content.
- A "templates used in" reverse view on the `EmailTemplate` edit page showing every `TemplateTask` that references it (helps before deletion).
