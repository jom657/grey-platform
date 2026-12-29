---
paths:
  - "src/actions/**"
  - "src/lib/auth.ts"
  - "src/lib/team-role.ts"
  - "src/lib/agents/skills/event-stream.ts"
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

**Who is signed in** (`src/lib/auth.ts`): the sign-in cookie only says who is asking. `auth()` reads the user row on every request (`activeTeamRole` in `src/lib/team-role.ts`; calls share one read while a page renders) and answers `null` unless they are an active ADMIN, MANAGER or MEMBER right now, so a team member who is switched off, deleted or taken off the team is out on their next click, and a changed role counts at once. `session.user.role` is the row's role. If the database can't answer it throws; it never lets anyone in on the cookie alone. `src/proxy.ts` still routes by the cookie's role, so the proxy is never the check: every page, action and route needs its own (a layout isn't enough, Next.js doesn't run it again between pages). A page sends them to sign-in with `redirect("/login")`; `return null` leaves an empty screen.

**Every export of a `"use server"` file can be called from a browser**, used by a screen or not. So each checks who is asking, and a helper for our own code goes in `src/lib/` instead. `src/lib/__tests__/server-actions-guard.test.ts` fails on one without a check; the few public ones (sign-in, invitations, access page, start form) are listed there.

**A live stream (SSE) checks again while it is open.** Use `liveStreamResponse` or `eventStreamResponse` (`src/lib/agents/skills/event-stream.ts`), which require `stillAllowed` (asked every 25 s; a no, or two checks in a row that fail or don't answer, closes the stream) and the request's `signal` (stops it when the reader left early). There is no request any more by then, so it can't use `auth()`: keep the user id and ask `activeTeamRole(userId)`, or `portalViewerActive(me)` for a portal viewer. Answers that end by themselves (an agent's reply, the HighLevel re-check) finish.

Access keys (`TeamAgentKey`, `AgentAccessKey`, `MuseKey`) belong to the agent, not the person: they keep working when the person who made them is switched off, until someone revokes them.
