---
paths:
  - "src/actions/**"
---

# Server actions

All mutations go through `src/actions/`:
- `auth.ts` - Sign up, login
- `projects.ts` - Project CRUD, addProjectMembers with invitation emails. **`createProject` auto-provisions client portal access**: for a CLIENT project with a client contact email (new-client email is required in the create modal; existing picked clients use their `contactEmail`), it calls `assignClientToProject` to find-or-create the passwordless CLIENT user + link it to `clientUsers`, then `sendClientWelcomeEmail` (magic-link `/client-login` invite). Best-effort (never fails creation); the welcome only sends on the client's first project link (no re-spam). Clients are passwordless — they sign in via a 6-digit emailed code, so there is no set-password step.
- `tasks.ts` - Task CRUD, moveTask with position handling, assignment emails
- `subtasks.ts` - Subtask CRUD
- `comments.ts` - Comment CRUD with @mention detection and email notifications
- `email.ts` - Email queue management, digest sending, unsubscribe handling
- `notifications.ts` - In-app notification CRUD
- `reminders.ts` - Task reminders and user preferences
- `attachments.ts` - File attachments with local/Google Drive storage
- `google-drive.ts` - Google Drive folder configuration per project
- `whatsapp.ts` - WA connection control, group listing, link/unlink project↔group, message fetching, subproject default
- `agents/agents.ts` - per-client + global agent CRUD (`createAgent` / `createGlobalAgent` / `updateAgent`); built-in agents have name/role/systemPrompt locked
- `agents/skills.ts` - skill CRUD, attach/detach to agent, manual `runSkill`, sync `testRunSkill` (used by Test Run panel), `saveSkillSampleInput`. Auto-seeds the generic + sample skills on first list.
- `agents/scheduled-skills.ts` - `listScheduledSkills` / `createScheduledSkill` / `toggleScheduledSkill` / `deleteScheduledSkill`. cron-expr validated via `cron-parser` before insert.
- `agents/project-invocation.ts` - the bridge from PM to AI: `pmLoadAgentChat` (one-shot loader for the floating sheet), `pmCreateConversation` (stamps origin=PROJECT_TAB + projectId, prunes overflow past 5), `pmListAgentConversations`, `pmGetConversation`, `pmGetFloatingAiState` (soft access check for the floating button — handles unlinked-project case), `getProjectAiTabData`, `draftClientUpdate`, `sendClientUpdate`.
- `agents/composer-config.ts` - `listGlobalAgents` (drives `/agents/global`), composer agent config helpers
- `agents/system-defaults.ts` (and `lib/agents/system-defaults.ts`) - admin-editable System Default LLM (provider + model) used by anything that has no agent context: Test Run, scheduled runs, fallback for skills with no override

Actions check auth via `auth()` or `requireAdminOrManager()` / `requireProjectMembership(projectId)`, validate inputs, and call `revalidatePath()` for ISR updates.
