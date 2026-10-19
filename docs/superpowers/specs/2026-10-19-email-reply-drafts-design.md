# Email reply drafts: reply to client emails from MagnetOS

Goal 4 of the Bryce roadmap ("close the loop"): an email task comes in, an agent works it, and the
team answers the client without leaving MagnetOS. Nothing reaches a client until a person approves it.

## Why

Today the Cowork routine reads `info@magnetmarketingseo.com` every 3 hours and turns real client
requests into tasks (`POST /api/inbox/tasks`). To answer, someone opens Gmail, reads the thread,
looks up the project, and writes a reply by hand. The goal is: the reply is already drafted when the
team opens the task, they approve or edit it, and it goes out from MagnetOS as a normal reply in the
client's existing Gmail thread.

## Decided with the user

- Every new email task gets a **draft reply** written by the agent (Claude on the sidecar).
- The team can **edit**, **send**, **discard**, or **draft again** (with an optional note such as
  "shorter" or "say we'll do it Friday").
- **Nothing is ever sent automatically.** A person clicks Send.
- The reply is sent **from MagnetOS through Gmail as `info@magnetmarketingseo.com`** (this is
  already `GMAIL_USER_EMAIL`), **in the same Gmail thread**, so the client sees a normal reply.
- When the client writes again, the routine already appends that message to the same task; the agent
  drafts the next reply the same way.
- Only the team sees drafts. **Any team role** (ADMIN / MANAGER / MEMBER) can send.
- After sending, the task moves to the board's **In Review** column.
- **Volume:** drafts run **one at a time** on the sidecar, queued behind the other agents (same Max
  subscription). At a usage limit or sidecar error the draft becomes `FAILED` with
  "Couldn't draft yet, try again" and a Try again button. No pay-per-token fallback.

## Goals

1. A draft is waiting on the task within a few minutes of the task (or a follow-up) arriving.
2. The draft is grounded: the full email thread, the client's AI Context, and the project's recent
   and open tasks, so it can say concrete, true things ("the homepage update went live last week").
3. One click to send; the reply threads correctly in Gmail for both us and the client.
4. A record of what was sent, by whom, when, on the task.

## Non-goals (v1)

- Auto-sending, scheduled sends, or sending without a human click.
- Replies to emails that didn't become tasks, or to non-client senders.
- Attachments on replies, rich HTML formatting, rich-text editor (plain text with line breaks).
- The agent changing tasks (creating subtasks, moving columns) on its own.
- Replying from a team member's personal mailbox.

## Anti-goals (would make it a failure even if it works)

- A draft or an internal note visible to the client (the task sits on a client-visible board).
- A reply that lands as a new email thread instead of inside the client's conversation.
- A reply that promises dates, prices or work the team never agreed to, sent without anyone noticing
  (the agent must flag these; see Drafting rules).
- Sending twice (double click, retry, two people at once).
- The client getting in-app / email notifications from MagnetOS about our internal draft activity.

## Constraints from the existing code

- **Board visibility.** Fresh inbox tasks land in the project's **Client Requests** subproject
  (`ensureClientRequestsSubproject`), which CLIENT users can see, comments included. Team comments
  there also notify the client (counter-party fan-out in `createComment`). Therefore drafts and the
  sent-reply log are **not comments**. They live in their own table and render in a team-only panel
  in the task modal. The CLAUDE.md note that email tasks go to a team-only "Email Tasks" board is out
  of date; update it.
- **Mail send path.** `sendEmailViaGmail` (`src/lib/gmail.ts`) builds a raw RFC 2822 message and calls
  `gmail.users.messages.send` with the shared `GMAIL_*` OAuth credentials. Replies need a new
  function that also passes `threadId` and sets `In-Reply-To` / `References` to the original
  message's `Message-ID` header.
- **Reading the thread** needs a Gmail read scope (`gmail.readonly` or `gmail.modify`) on the same
  refresh token. It may only have send + Drive today. The builder must check (e.g. a
  `users.threads.get` call fails with insufficient scope). If missing, the user re-consents once to
  add `gmail.readonly`; until then, see Fallbacks.
- **Agent.** Use the existing one-off sidecar call `runSidecarPrompt` (`src/lib/agents/skills/sidecar.ts`,
  `claude -p`, Max subscription), like Blog House Rules "Improve with AI" and services Find with AI.
  This is team-facing: a person reviews every draft before anything reaches a client, the same as
  blog posts. MagnetOS gathers all context itself and puts it in the prompt; the agent needs no MCP
  tools and returns JSON.
- **Background work.** Drafting takes up to a few minutes; it must not run inside the inbox route's
  request (the routine waits on that response). Use a BullMQ queue + worker booted from
  `instrumentation.ts`, **concurrency 1**, with the inline fire-and-forget fallback when Redis is
  down (same pattern as `crmWebhookQueue` / provisioning; inline runs must also go one at a time).
- **Shared database** (dev and prod): the migration is additive only.

## How it works

### 1. Trigger
- `POST /api/inbox/tasks`, fresh task created → enqueue a draft for that task.
- Same route, follow-up message on an existing task (the comment branch) → enqueue a new draft;
  any older draft still waiting is marked superseded.
- **Only real email tasks** are eligible. The meeting-notes routine posts to the same route
  (`notifyChannel: "meeting-notes"`) with a `sourceThreadId` too, so the route records the kind:
  new additive column `Task.sourceKind` (`"email"` when `notifyChannel` is absent or
  `"email-tasks"`, `"meeting-notes"` otherwise; null for older tasks). Drafts only for
  `sourceKind = "email"`; older tasks with a Gmail `sourceUrl` and no meeting-notes channel can use
  the manual button. *(Builder's call.)*
- A **Draft reply** button on any email task lets the team ask for one by hand (e.g. a task created
  before this shipped, or after a discard).
- **Follow-ups the routine misses** (it skips thank-you / FYI replies, and its `-label:magnetos/triaged`
  filter may hide new messages on a labeled thread): when the panel opens, with read scope, MagnetOS
  checks the thread for client messages newer than the last draft or sent reply and shows
  "New message from the client" + Draft reply. Changing the routine prompt is out of scope.
  *(Builder's call.)*

### 2. Context the agent gets (built by MagnetOS)
- The Gmail thread: every message's From / Date / plain-text body, oldest first, quoted history and
  signatures trimmed where easy, capped (newest messages win if too long).
- Client: business name, AI Context (Client Brain markdown), primary contact name.
- Project: open tasks (title + column) and tasks completed in the last 30 days, capped.
- Our previous sent replies on this thread (from the new table).
- The team's note when it's a "Draft again".
- The sender name to sign as (the clicking user isn't known at draft time, so sign as the agency;
  see Drafting rules).

### 3. Drafting rules (in the prompt)
- Plain, warm, short (most replies 3-8 sentences). US English. No em dashes. No buzzwords.
- Answer what the client asked. If the request needs work, acknowledge it and say the team is on it,
  **without inventing dates, prices or results**. Use facts from the tasks only.
- Return JSON: `{ "subject": "...", "body": "...", "flags": ["..."] }`. `flags` lists anything the
  reviewer must check: a promised date, a price, a claim not backed by a task, a question the agent
  couldn't answer, an angry or sensitive tone.
- Never include internal notes, task ids, or MagnetOS links in the body.
- Sign off with a line the team can edit, default `Best,\n{AGENCY_NAME} team`.

### 4. Data
New model `EmailReply` (one row per draft or sent reply):
- `taskId`, `threadId` (Gmail), `status`: `DRAFTING | READY | SENT | DISCARDED | SUPERSEDED | FAILED`
- `to`, `cc` (string[]), `subject`, `body`, `flags` (Json). **Recipients default to reply-all** on the
  client's latest message in the thread: its From as `to`, its To + Cc as `cc`, minus
  `info@magnetmarketingseo.com` and any agency address. Without read scope: `to = sourceFromEmail`,
  no CC. Both editable before sending. *(Builder's call.)*
- `note` (the "Draft again" instruction), `error` (draft or send failure text)
- `inReplyToMessageId` (the Gmail message it answers), `sentMessageId` (Gmail id after send)
- `createdById` (null for automatic drafts), `sentById`, `sentAt`, timestamps
- One active (`DRAFTING` / `READY`) draft per task at a time.

### 5. The task modal panel ("Email reply", team only)
Shown on tasks that have `sourceThreadId`, never rendered for CLIENT users, and the server actions
refuse CLIENT users.
- **Drafting:** "Drafting a reply…" (polls until ready).
- **Ready:** To / CC / Subject / Body, editable in place; the reviewer flags as an amber list above the
  body; buttons **Send reply**, **Draft again** (opens a note box), **Discard**, plus **Open in Gmail**
  (`sourceUrl`).
- **Sent:** a log of sent replies (who, when, the text, collapsed by default).
- **Failed:** the error and **Try again**.

### 6. Sending
- `sendEmailReply(replyId, edits)` server action: any team role; saves the edited fields, then sends.
- **Someone answered in Gmail already:** right before sending (with read scope) re-read the thread;
  if any message is newer than the one the draft answers (ours or the client's), don't send: show
  "The thread has a newer message (from X, at time). Draft again or send anyway?" with both buttons.
  Without read scope this check is skipped. *(Builder's call.)*
- Idempotent: claim the row atomically (`updateMany` where status `READY` → `SENDING`-like claim, or
  a `sentAt IS NULL` guard), so a double click or two people can't send twice.
- Calls the new Gmail reply function with `threadId`, `In-Reply-To` / `References`, subject prefixed
  `Re:` when needed, From `MagnetOS`-style display name set to the agency name.
- On success: `SENT` + `sentMessageId` + `sentById` / `sentAt`; move the task to the board's
  **In Review** column (if it has one and the task is still in New); write an activity-log entry.
  No comment, no client notification.
- On failure: keep the edited draft, set the error, show it; the user can retry.

## Fallbacks
- **No Gmail read scope:** draft from the task description (summary + email excerpt) and the
  follow-up comments; send with `threadId` only (Gmail threads it on our side; the client's client
  may still group it by subject). Show a one-line admin hint "Re-connect Gmail with read access for
  full threads".
- **Sidecar not configured / run fails:** draft row `FAILED` with the reason; the panel offers
  Try again; nothing else breaks.
- **Gmail not configured:** the panel says sending isn't set up; drafts still work.

## Testing
- Unit: prompt builder (context caps, rules present), JSON parsing of the agent reply, reply MIME
  (headers, threadId, Re: subject, UTF-8), send idempotency, supersede on follow-up, CLIENT refusal.
- Route: fresh task and follow-up both enqueue; duplicate redelivery doesn't.
- Manual: one real thread on a test client: draft appears, edit, send, check it threads in Gmail on
  both sides, task moves to In Review.

## Left to the builder
File and component names, the exact queue name, prompt wording within the rules above, how the
panel fits the existing TaskModal layout (follow `docs/ui-patterns.md`, verify light + dark),
polling interval, and context caps.
