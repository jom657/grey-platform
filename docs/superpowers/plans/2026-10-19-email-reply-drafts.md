# Email Reply Drafts Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Every client email task gets an agent-drafted reply that the team edits and sends from MagnetOS, as `info@`, inside the client's Gmail thread.

**Architecture:** A new `EmailReply` table holds drafts and sent replies (never comments: the Client Requests board is client-visible). The inbox route enqueues a draft job (BullMQ, concurrency 1, inline serial fallback); the worker gathers context (Gmail thread, Client Brain, project tasks), runs one `claude -p` on the sidecar via `runSidecarPrompt`, and stores the JSON result. A team-only "Reply" tab in the TaskModal edits, sends (Gmail `threadId` + `In-Reply-To`/`References`), discards or redrafts.

**Tech Stack:** Next.js 16 server actions, Prisma 7 (Postgres, shared dev/prod DB), BullMQ + IORedis, googleapis Gmail v1, Jest.

**Spec:** `docs/superpowers/specs/2026-10-19-email-reply-drafts-design.md`

## Global Constraints

- Nothing is ever sent without a person clicking Send. No auto-send path anywhere.
- Drafts and sent replies are never `Comment` rows and never trigger client notifications.
- Every action and route refuses CLIENT users (`rejectIfClient()` from `src/lib/role-guards.ts`); any team role (ADMIN / MANAGER / MEMBER) may draft, edit, send, discard.
- Replies are sent from `GMAIL_USER_EMAIL` (`info@magnetmarketingseo.com`) with `threadId = Task.sourceThreadId`.
- Draft worker concurrency is 1; inline fallback also runs one at a time.
- Drafts only for `Task.sourceKind = "email"` automatically; the manual button works for any task with `sourceThreadId` whose `sourceKind` isn't `"meeting-notes"`.
- Migration is additive only (shared DB). Remove any unrelated drift lines (e.g. `SystemSettings.defaultSerpProvider` default) from the generated SQL.
- Default sign-off: `Best,\n${AGENCY_NAME ?? "Magnet Marketing SEO"} team`.
- Agent body rules: plain text, US English, no em/en dashes, no invented dates/prices/results, no task ids or MagnetOS links.
- Commit trailer: `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`. Never push. The per-task "Commit" steps run only if the user has said to commit during execution; otherwise leave the work uncommitted and report.

## Review Focus

1. **Double send** (double click, two teammates, retry after a timeout): exactly one Gmail send; the second call returns "already sent". → Task 5 test `sends once under concurrent calls`.
2. **CLIENT user calls an action directly** (crafted request): refused, nothing returned. → Task 6 test `refuses CLIENT users on every action`.
3. **Meeting-notes post to the inbox route**: no draft enqueued, `sourceKind = "meeting-notes"`. → Task 4 test `does not draft meeting-notes tasks`.
4. **Non-ASCII subject/body** (accents, smart quotes, emoji): headers RFC 2047 encoded, body UTF-8, nothing mangled. → Task 2 test `encodes non-ASCII subject and body`.
5. **Thread whose latest message is ours / no read scope**: recipients fall back to the last *client* message, else `sourceFromEmail`; drafting and sending still work without read scope. → Task 2 test `replyAllRecipients skips our own messages` and Task 3 test `drafts from the task description without read scope`.

---

### Task 1: Schema — `EmailReply`, `Task.sourceKind`

**Files:**
- Modify: `prisma/schema.prisma` (Task model; new enum + model)
- Create: `prisma/migrations/20261019010000_email_replies/migration.sql`

**Interfaces:**
- Produces: `enum EmailReplyStatus { DRAFTING READY SENDING SENT DISCARDED SUPERSEDED FAILED }`; `model EmailReply { id String @id @default(cuid()); taskId String; task Task @relation(..., onDelete: Cascade); threadId String; status EmailReplyStatus @default(DRAFTING); to String[]; cc String[]; subject String @default(""); body String @default(""); flags Json?; note String?; error String?; inReplyToMessageId String?; sentMessageId String?; createdById String?; sentById String?; sentAt DateTime?; createdAt; updatedAt; @@index([taskId, createdAt]) }`; `Task.sourceKind String?` (`"email" | "meeting-notes"`), `Task.emailReplies EmailReply[]`. User relations optional for `createdById`/`sentById` (plain String ids are fine, no FK needed).

- [ ] **Step 1:** Add the enum, model and `sourceKind` field.
- [ ] **Step 2:** `npx prisma migrate diff --from-config-datasource --to-schema prisma/schema.prisma --script -o prisma/migrations/20261019010000_email_replies/migration.sql`; strip unrelated lines; confirm only `CREATE TYPE`, `CREATE TABLE "EmailReply"`, index, FK, `ALTER TABLE "Task" ADD COLUMN "sourceKind"`.
- [ ] **Step 3:** `npx prisma migrate status` shows only this migration pending; `npx prisma migrate deploy && npx prisma generate`.
- [ ] **Step 4:** `npx tsc --noEmit` passes.
- [ ] **Step 5:** Commit `feat(email-replies): EmailReply model + Task.sourceKind`.

### Task 2: Gmail thread read + reply send (pure builders + thin API)

**Files:**
- Modify: `src/lib/gmail.ts` (export `getGmailClient`; let `buildRawEmail` accept `extraHeaders?: Record<string,string>` and export it)
- Create: `src/lib/email-replies/gmail.ts`
- Test: `src/lib/email-replies/__tests__/gmail.test.ts`

**Interfaces:**
- Produces:
  - `type ThreadMessage = { id: string; rfcMessageId: string | null; from: string; fromEmail: string; to: string[]; cc: string[]; date: Date; text: string }`
  - `parseThread(apiThread: gmail_v1.Schema$Thread): ThreadMessage[]` (pure; oldest first; text/plain part preferred, else HTML stripped to text; quoted history below `On … wrote:` / `-----Original Message-----` trimmed)
  - `readThread(threadId: string): Promise<{ ok: true; messages: ThreadMessage[] } | { ok: false; reason: "not_configured" | "no_scope" | "error"; error?: string }>` (`no_scope` when Google returns 403 insufficientPermissions)
  - `ownAddresses(): string[]` → lowercased `GMAIL_USER_EMAIL` + `info@magnetmarketingseo.com`
  - `replyAllRecipients(messages: ThreadMessage[], fallbackTo: string): { to: string[]; cc: string[]; answers: ThreadMessage | null }` (latest message NOT from an own address; to = its from, cc = its to+cc minus own addresses and minus `to`; no client message → `{ to:[fallbackTo], cc:[], answers:null }`)
  - `replySubject(subject: string): string` (prefix `Re: ` unless it already starts with `re:` case-insensitive)
  - `buildReplyRaw(a: { to: string[]; cc: string[]; subject: string; body: string; inReplyTo: string | null; references: string[] }): string` (uses `buildRawEmail`, text-only body, `In-Reply-To`/`References` headers when present, From display name = AGENCY_NAME)
  - `sendGmailReply(a: { threadId: string; raw: string }): Promise<{ id: string }>` (`users.messages.send({ userId:"me", requestBody:{ raw: base64url, threadId } })`; throws on failure or missing config)

- [ ] **Step 1: Failing tests**: `parseThread` (two messages, order, quoted history trimmed, HTML-only part converted); `replyAllRecipients skips our own messages` (latest is from info@ → answers the client message before it; own addresses removed from cc); fallback when no client message; `replySubject` (`"Hi"`→`"Re: Hi"`, `"RE: Hi"` unchanged); `buildReplyRaw` contains `In-Reply-To: <abc@x>` and `References: <a@x> <abc@x>`; `encodes non-ASCII subject and body` (subject `Café — “quote” 🚀` appears as `=?UTF-8?B?…?=`, decoded body equals input).
- [ ] **Step 2:** Run `npx jest src/lib/email-replies/__tests__/gmail.test.ts` → FAIL.
- [ ] **Step 3:** Implement. `readThread` calls `users.threads.get({ userId:"me", id, format:"full" })`.
- [ ] **Step 4:** Tests PASS; `npx jest src/lib` still green (gmail.ts refactor must not change `sendEmailViaGmail` output).
- [ ] **Step 5:** Commit `feat(email-replies): Gmail thread read + threaded reply send`.

### Task 3: Draft context, prompt, parsing, and the drafting job

**Files:**
- Create: `src/lib/email-replies/prompt.ts`, `src/lib/email-replies/context.ts`, `src/lib/email-replies/draft.ts`, `src/lib/email-replies/queue.ts`, `src/lib/email-replies/worker.ts`
- Modify: `src/instrumentation.ts` (start worker, same try/catch shape as provisioning)
- Test: `src/lib/email-replies/__tests__/{prompt,draft}.test.ts`

**Interfaces:**
- Consumes: Task 2 `readThread`, `replyAllRecipients`, `replySubject`; `runSidecarPrompt({ runId, skillName, prompt })` (`src/lib/agents/skills/sidecar.ts`); `buildClientContext(clientAccountId)` (`src/lib/clients/brain-context.ts`).
- Produces:
  - `type DraftContext = { clientName: string; clientContext: string; contactName: string | null; thread: ThreadMessage[] | null; fallbackEmail: string; openTasks: { title: string; column: string }[]; doneTasks: { title: string; doneAt: Date }[]; sentReplies: { sentAt: Date; body: string }[]; note: string | null; signOff: string }`
  - `buildDraftPrompt(ctx: DraftContext): string` — caps: thread newest-first kept to 12,000 chars then re-ordered oldest-first; open tasks ≤ 30; done (last 30 days) ≤ 20; client context ≤ 6,000 chars. Contains every Drafting rule from the spec and asks for ONLY `{"subject","body","flags"}`.
  - `parseDraft(out: string): { subject: string; body: string; flags: string[] } | null` (tolerates ``` fences / prose around the JSON; strips em/en dashes from body → ", "; null when body empty)
  - `buildDraftContext(taskId: string, note: string | null): Promise<{ ctx: DraftContext; recipients: { to: string[]; cc: string[] }; inReplyToMessageId: string | null; threadSubject: string }>` (no read scope → `thread: null`, fallback text = task description + follow-up comments starting `📧 Follow-up email`)
  - `requestDraft(taskId: string, opts: { note?: string | null; userId?: string | null }): Promise<{ replyId: string }>` in `draft.ts` — marks any `DRAFTING`/`READY` row for the task `SUPERSEDED`, creates a `DRAFTING` row, enqueues.
  - `runDraft(replyId: string): Promise<void>` — builds context, runs sidecar (`skillName: "email-reply"`, `runId: \`email-reply-${replyId}\``), on success `READY` + fields; on any error `FAILED` with `"Couldn't draft yet, try again"` + the raw message appended; skips if the row is no longer `DRAFTING`.
  - `queue.ts`: `emailReplyQueue = new Queue<{ replyId: string }>("email-reply", { connection: getRedisConnection(), defaultJobOptions: { attempts: 1 } })`; `enqueueDraft(replyId)` → `add("draft", { replyId }, { jobId: \`draft:${replyId}\` })`, on throw runs `runDraft` through a module-level promise chain (one at a time).
  - `worker.ts`: `startEmailReplyWorker()` → `new Worker("email-reply", job => runDraft(job.data.replyId), { connection, concurrency: 1 })`.

- [ ] **Step 1: Failing tests** (`prompt.test.ts`): prompt includes the client name, the newest thread message, an open task title, the team note, the sign-off, and the phrase `Return ONLY`; long thread truncates oldest first; `parseDraft` handles fenced JSON, strips `—`, returns null on garbage.
- [ ] **Step 2: Failing tests** (`draft.test.ts`, prisma + sidecar + gmail mocked): `requestDraft supersedes the active draft`; `runDraft stores READY with recipients from replyAllRecipients`; `runDraft marks FAILED when the sidecar throws` (error text starts `Couldn't draft yet`); `drafts from the task description without read scope` (readThread → `no_scope`, prompt contains the description excerpt, `to = [sourceFromEmail]`); `runDraft does nothing when the row was discarded meanwhile`.
- [ ] **Step 3:** Run → FAIL. Implement. Wire the worker in `instrumentation.ts` inside the nodejs block.
- [ ] **Step 4:** Tests PASS; `npx tsc --noEmit`.
- [ ] **Step 5:** Commit `feat(email-replies): agent drafting job (sidecar, one at a time)`.

### Task 4: Inbox route — record `sourceKind`, trigger drafts

**Files:**
- Modify: `src/app/api/inbox/tasks/route.ts`
- Test: `src/app/api/inbox/tasks/__tests__/route.test.ts` (create if absent; mock prisma, `requestDraft`, discord, ensure-subproject)

**Interfaces:**
- Consumes: `requestDraft(taskId, {})` (Task 3).
- Produces: `sourceKind` = `"meeting-notes"` when `notifyChannel === "meeting-notes"`, else `"email"`; set on create. Fresh email task → `requestDraft(task.id, {})`; follow-up message on an existing `sourceKind = "email"` task → `requestDraft(existing.id, {})`; same-message redelivery → nothing. `requestDraft` failures are caught and logged, never fail the route.

- [ ] **Step 1: Failing tests**: `drafts a fresh email task`; `does not draft meeting-notes tasks` (and stores `sourceKind: "meeting-notes"`); `drafts again on a follow-up email`; `does not draft on a redelivered message`; `still returns 201 when requestDraft throws`.
- [ ] **Step 2:** Run → FAIL. Implement (select `sourceKind` in the dedup lookup).
- [ ] **Step 3:** Tests PASS.
- [ ] **Step 4:** Commit `feat(email-replies): inbox tasks draft a reply on arrival`.

### Task 5: Sending

**Files:**
- Create: `src/lib/email-replies/send.ts`
- Test: `src/lib/email-replies/__tests__/send.test.ts`

**Interfaces:**
- Consumes: Task 2 `readThread`, `buildReplyRaw`, `sendGmailReply`.
- Produces: `sendEmailReply(replyId: string, edits: { to: string[]; cc: string[]; subject: string; body: string }, userId: string, opts?: { force?: boolean }): Promise<{ ok: true } | { ok: false; code: "NOT_READY" | "ALREADY_SENT" | "NEWER_MESSAGE" | "INVALID" | "SEND_FAILED"; error: string; newer?: { from: string; date: string } }>`
  - Validate: ≥1 `to`, every address a valid email, subject 1–200, body 1–20,000 → else `INVALID`.
  - Unless `force`: `readThread`; if any message's date is after the message the draft answers (`inReplyToMessageId`; or the draft's `createdAt` when null) → `NEWER_MESSAGE` with that message's from/date (skip the check on `no_scope` / `not_configured`).
  - Claim: `updateMany({ where: { id, status: "READY" }, data: { status: "SENDING", ...edits } })`; count 0 → `ALREADY_SENT` if status SENT/SENDING, else `NOT_READY`.
  - Send with `references` = all thread rfcMessageIds (or `[inReplyTo]`).
  - Success → `SENT`, `sentMessageId`, `sentById`, `sentAt`; move the task to its subproject's `In Review` column only if it is in `New`; `prisma.activityLog.create({ data: { projectId, userId, type: "EMAIL_REPLY_SENT", metadata: JSON.stringify({ taskId, replyId, to, cc }) } })` (catch errors).
  - Failure → back to `READY` with `error` set, edits kept, `SEND_FAILED`.

- [ ] **Step 1: Failing tests**: `sends with threadId and In-Reply-To`; `sends once under concurrent calls` (two parallel calls, the second `updateMany` returns count 0 → one `sendGmailReply` call, second result `ALREADY_SENT`); `warns when the thread has a newer message` and `force sends anyway`; `keeps the edits and reverts to READY when Gmail fails`; `moves New → In Review, leaves other columns alone`; `rejects an invalid address`.
- [ ] **Step 2:** Run → FAIL. Implement.
- [ ] **Step 3:** Tests PASS.
- [ ] **Step 4:** Commit `feat(email-replies): send a reply in the client's Gmail thread`.

### Task 6: Server actions

**Files:**
- Create: `src/actions/email-replies.ts`
- Test: `src/actions/__tests__/email-replies.test.ts`

**Interfaces:**
- Consumes: `rejectIfClient()`, `requestDraft`, `sendEmailReply`, `readThread`, `replyAllRecipients`.
- Produces (all start with `rejectIfClient()`; return `{ ok:false, error }` for CLIENT):
  - `getTaskEmailReplies(taskId): Promise<{ ok: true; eligible: boolean; active: EmailReplyView | null; sent: EmailReplyView[]; newClientMessage: { from: string; date: string } | null; gmailUrl: string | null; readScope: boolean; gmailConfigured: boolean } | { ok:false; error }>` — `eligible` = task has `sourceThreadId` and `sourceKind !== "meeting-notes"`; `newClientMessage` = latest client message newer than the newest draft/sent row (via `readThread`, null without scope).
  - `EmailReplyView = { id, status, to, cc, subject, body, flags: string[], note, error, createdAt, sentAt, sentByName }`
  - `requestEmailReplyDraft(taskId, note?: string)` → `{ ok:true, replyId }` (refuses ineligible tasks).
  - `saveEmailReplyEdits(replyId, edits)` (status READY only).
  - `sendEmailReplyAction(replyId, edits, opts?: { force?: boolean })` → passes through `sendEmailReply` result; `revalidatePath` the project page.
  - `discardEmailReply(replyId)` (DRAFTING/READY/FAILED → DISCARDED).

- [ ] **Step 1: Failing tests**: `refuses CLIENT users on every action` (each of the five returns ok:false and touches no prisma write / Gmail); `getTaskEmailReplies marks meeting-notes tasks ineligible`; `requestEmailReplyDraft passes the note and user`.
- [ ] **Step 2:** Run → FAIL. Implement.
- [ ] **Step 3:** Tests PASS.
- [ ] **Step 4:** Commit `feat(email-replies): server actions`.

### Task 7: TaskModal "Reply" tab

**Files:**
- Create: `src/components/task/EmailReplyPanel.tsx`
- Modify: `src/components/task/task-modal.tsx` (tab trigger + `TabsContent` next to Comments, rendered only when `!readOnly && task.sourceThreadId`); extend `TaskWithDetails` in `src/types` with `sourceThreadId?`, `sourceKind?`, `sourceUrl?` if missing.

**Interfaces:**
- Consumes: Task 6 actions.
- Produces: `EmailReplyPanel({ taskId }: { taskId: string })`. States per spec §5: Drafting (poll `getTaskEmailReplies` every 4 s while `DRAFTING`), Ready (To / CC as comma-separated inputs, Subject input, Body textarea, amber flags list above the body, buttons **Send reply**, **Draft again** (note box), **Discard**, **Open in Gmail**), Failed (error + **Try again**), New client message banner (+ **Draft reply**), empty state with **Draft reply**, Sent log (who, when, collapsed body). `NEWER_MESSAGE` result → inline warning "The thread has a newer message (from X, at time)" with **Draft again** / **Send anyway** (`force`). No read scope → muted one-liner "Re-connect Gmail with read access for full threads". `gmailConfigured: false` → Send disabled with "Sending email isn't set up in MagnetOS" (drafts still work). Follow `docs/ui-patterns.md` (chips `bg-amber-500/12 …`, semantic tokens only).

- [ ] **Step 1:** Build the panel and wire the tab.
- [ ] **Step 2:** `npx tsc --noEmit` and `npm run lint` pass.
- [ ] **Step 3:** Ask the user to run `npm run dev` and check the tab on an email task in light + dark (don't start the server yourself).
- [ ] **Step 4:** Commit `feat(email-replies): Reply tab in the task modal`.

### Task 8: Docs

**Files:**
- Modify: `CLAUDE.md` (Inbox → Email Tasks section: tasks land in the **Client Requests** board (client-visible), not a team-only Email Tasks board; add an "Email reply drafts" bullet: model, queue/worker, sidecar skill name `email-reply`, send path, read-scope fallback, CLIENT exclusion); `docs/cowork-routines/inbox-to-email-tasks.md` (one line: MagnetOS drafts a reply per email task).

- [ ] **Step 1:** Edit both files.
- [ ] **Step 2:** Full `npx jest`, `npx tsc --noEmit`, `npm run lint` green.
- [ ] **Step 3:** Commit `docs: email reply drafts`.
