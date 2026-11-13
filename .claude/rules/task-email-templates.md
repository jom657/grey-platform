---
paths:
  - "src/lib/email-templates/**"
  - "src/actions/email-templates.ts"
  - "src/actions/task-emails.ts"
  - "src/app/*/templates/**"
  - "src/components/templates/**"
  - "src/components/task/send-task-email-modal/**"
  - "src/app/api/email-templates/**"
  - "src/app/api/task-emails/**"
---

# Per-task email templates

Lean per-task client-comms path, distinct from the AI-composed bulk "Send Client Update". Static markdown templates with `{{variable}}` substitution — no LLM in send path.

- **Schema**: `EmailTemplate` table (global library, admin-curated). `Task.defaultEmailTemplateId` (nullable FK) for per-task pre-attachment. `ClientUpdate.kind` (`BULK_PROGRESS` | `TASK_EMAIL`) discriminator + `emailTemplateId` reference — single audit log for both kinds of comms.
- **Variables**: `{{task_title}}`, `{{task_description}}`, `{{task_url}}`, `{{client_name}}`, `{{client_first_name}}`, `{{agency_name}}`. Pure string substitution in `src/lib/email-templates/substitute.ts`; unknown tokens are left as-is so authoring mistakes are visible. Single canonical substitution point at template-pick time (`resolveTaskEmailTemplate` server action).
- **Management**: `/templates` page is tabbed — Project Templates + Email + **Service Setup** (`?tab=service-setup`). Admin/manager only. Create at `/templates/email/new`; edit at `/templates/email/[id]/edit`. Editor has a two-pane layout with live preview against synthetic data (renders the full `TaskEmailTemplate` chrome via `/api/email-templates/preview-synthetic`). The **Service Setup** tab maps each service package → ordered project templates (boards) + a Drive template folder, consumed by onboarding auto-provisioning (see "Onboarding auto-provisioning" below).

- **Trigger**: "Email client" button in `TaskModal` (hidden from CLIENT users — `readOnly` mode). When a task has `defaultEmailTemplateId` set, the button reads "Send completion email" and the modal opens with that template preselected. Otherwise the picker opens with no template selected.
- **Admin-only default-template field**: dropdown in `TaskModal`'s properties grid (gated on `currentUserRole === 'ADMIN' | 'MANAGER'`). Sets `Task.defaultEmailTemplateId` via `setTaskDefaultEmailTemplate` server action. Updates local task state so the button label flips to "Send completion email" without a refresh.
- **Modal**: `SendTaskEmailModal` — template picker (combobox), editable subject + body (substituted by `resolveTaskEmailTemplate`), CC override (pre-fills with `Client.ccEmails`), "Send a copy to me" checkbox, attachment picker scoped to the source task's attachments (inline vs file mode), collapsible live preview via `POST /api/task-emails/preview`. Send disabled until a template is picked.
- **Send action**: `sendTaskEmail` in `src/actions/task-emails.ts`. 30s idempotency window keyed on `(taskId, kind=TASK_EMAIL, status=SENT)`. Failure persists a `ClientUpdate { status: FAILED, errorMessage }` row — same pattern as the bulk send. Activity log entry typed `TASK_EMAIL_SENT`.
- **Rendering**: new lean `TaskEmailTemplate.tsx` React Email component (no completed/ongoing/issues sections — single warm intro → body → attachments → agency sign-off). Shares `AttachmentsBlock` via the new `src/lib/email-templates/_shared/` module.
- **Files**: `src/lib/email-templates/{substitute,task-email/task-email,_shared/attachments-block}.ts(x)`, `src/actions/{email-templates,task-emails}.ts`, `src/app/(dashboard)/templates/email/{new,[id]/edit}/page.tsx`, `src/app/api/{email-templates/preview-synthetic,task-emails/preview}/route.ts`, `src/components/{templates/email/{EmailTemplatesList,EmailTemplateEditor},templates/TemplatesTabs,task/send-task-email-modal/SendTaskEmailModal}.tsx`. `setTaskDefaultEmailTemplate` action appended to `src/actions/tasks.ts`.
- **Audit feed**: appears in `RecentUpdatesPanel` (project AI tab) alongside bulk updates. `TASK_EMAIL` rows render with a sky-500 mail icon and a `· task: <title>` suffix; bulk rows keep the existing emerald send icon + per-category counts.
- **Tests**: 23 new Jest tests — substitution helper (13), CRUD list (4), resolve actions (2), CC list helper (4).
- **Out of scope (v1)**: auto-trigger on column move, per-column / per-project default templates, AI polish, scheduled sends, subtask/project/date variables, free-form recipients, template versioning, template categories, silent-attachment-drop warning (gap shared with the bulk send — flagged for follow-up across both paths).
