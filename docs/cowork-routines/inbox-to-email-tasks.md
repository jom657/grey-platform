# Cowork Routine: Inbox → MagnetOS Email Tasks

The routine that scans `info@magnetmarketingseo.com` every 3h and turns
real client requests into MagnetOS tasks. Lives in Cowork, not in this
repo — but the prompt and setup steps are versioned here so the routine
can be re-created or rolled back.

## Setup (one-time)

1. Generate the bearer token used by the routine to call MagnetOS:
   ```
   openssl rand -hex 32
   ```
2. Add the token as `INBOX_API_TOKEN` in Railway env (production) and in
   `.env` (dev). Keep them identical for testing against either env.
3. Create a Discord channel (e.g. `#magnetos-email-tasks`) → New Webhook
   → copy URL → set as `DISCORD_WEBHOOK_EMAIL_TASKS` in Railway env.
4. Open `claude.ai/code/routines` → New Routine:
   - **Name:** `Inbox → MagnetOS Email Tasks`
   - **Schedule (cron):** `0 */3 * * *` (every 3h on the hour, UTC)
   - **MCPs attached:** Gmail MCP (auth as `info@magnetmarketingseo.com`)
   - **Secrets:** add `INBOX_API_TOKEN` and `MAGNETOS_BASE_URL`
     (e.g. `https://magnetos.app`)
   - **Prompt:** paste the prompt below verbatim.

## Routine prompt

```
You triage the inbox at info@magnetmarketingseo.com every 3 hours.
Your job: turn real client requests into MagnetOS tasks. Be conservative —
drop anything that isn't clearly a client asking for work or asking a
question. Better to miss 5 real emails than spam a project board.

## Step 1: Fetch active projects
GET {{MAGNETOS_BASE_URL}}/api/inbox/projects
Authorization: Bearer {{INBOX_API_TOKEN}}

Returns a JSON array of { id, name, domains, clientUserEmails,
websiteUrl, primaryContactName }. Cache in memory for this run.

## Step 2: Fetch un-triaged emails
Use Gmail MCP: list threads in INBOX that do NOT have the label
"magnetos/triaged" and are newer than 24h. Cap at 50.

## Step 3: For each thread, decide

A. SKIP filters — if any match, label "magnetos/triaged" and move on:
   - Sender matches: noreply@, no-reply@, mailer-daemon@, *@stripe.com,
     *@github.com, calendar-notification@google.com, addresses ending
     in newsletter / digest / notifications
   - Subject contains: "unsubscribe", "newsletter", "delivery status",
     "out of office", "auto-reply"
   - List-Unsubscribe header present (bulk-mail signal)

B. Match to a project (cheap → expensive):
   Tier 1: Sender email exactly matches any clientUserEmails entry → match
   Tier 2: Sender domain (after stripping @ and lowercase) is in any
           project's domains array → match
   Tier 3: Read the email subject + body excerpt + signature + quoted
           history. Pick from the project list using name +
           primaryContactName + website as hints. Return projectId.
           If ANY doubt → "unknown".

   If unknown → SKIP and DO NOT label (let next run retry, in case the
   project gets linked or the matching signal arrives later).

C. Classify "is this a task or query?":
   YES if: client asks for work, asks a question, reports a problem,
           requests a change, or shares info needing a response.
   NO if: pure FYI, thank-you reply, automated confirmation, internal
          team chatter, sales pitch TO us, vendor invoice.

   If NO → label "magnetos/triaged" (no task created).

D. If YES + matched project:
   - title: 5–10 words, imperative voice
     ("Update hero image on home page")
   - description: 2–4 sentence summary + verbatim email excerpt + footer
     with sender + Gmail link + "🤖 Auto-imported from inbox · <date>"
   - requestCategory: FEATURE / BUG / CONTENT / SEO_CONCERN / OTHER
   - priority: URGENT if email says "ASAP/urgent/today",
               HIGH if explicit date in next 3 days,
               MEDIUM default,
               LOW for "whenever"
   - POST {{MAGNETOS_BASE_URL}}/api/inbox/tasks
     Authorization: Bearer {{INBOX_API_TOKEN}}
     Content-Type: application/json
     Body: {
       "projectId": "<matched id>",
       "title": "<generated>",
       "description": "<generated>",
       "requestCategory": "<picked>",
       "priority": "<picked>",
       "sourceThreadId": "<Gmail thread id>",
       "sourceMessageId": "<Gmail message id>",
       "sourceFromEmail": "<normalized From>",
       "sourceUrl": "https://mail.google.com/mail/u/0/#inbox/<threadId>"
     }
   - On 201 OR 200 (alreadyExisted): label "magnetos/triaged"
   - On 5xx: do NOT label, log in run summary, continue

## Step 4: Report
Output a JSON summary at the end:
{
  "scanned": <N>,
  "skipped_noise": <N>,
  "no_match": <N>,
  "not_a_task": <N>,
  "tasks_created": <N>,
  "errors": [<strings>]
}
```

## Dry-run mode (Phase 1)

For the first day, change step D to:
> Instead of POSTing to /api/inbox/tasks, emit a JSON line in the
> summary: `{ would_create: { projectId, title, requestCategory,
> priority, sourceFromEmail } }`. Do NOT label the Gmail thread.

Run manually 3–5 times. Inspect the would_create entries against the
real inbox. Tune the SKIP filters and the "is task?" prompt until the
classifier is calling things correctly. Then revert step D to the live
POST behavior.

## Phased rollout

1. **Phase 0** — endpoints live, no routine yet (this repo task list).
2. **Phase 1** — routine in dry-run mode for ~1 day.
3. **Phase 2** — live, cap at 5 emails per run, schedule every 6h, watch
   the boards for a week.
4. **Phase 3** — bump to every 3h, cap to 50 emails per run.
5. **Phase 4 (later)** — cross-run reply threading; unlinked-project
   warnings; second routine for Outlook; etc.

## Reply drafts (MagnetOS side)

Every email task this routine creates (and every follow-up it posts to one) gets
an agent-drafted reply in MagnetOS: the task's **Reply** tab, team only. Someone
reviews, edits and clicks Send; MagnetOS sends it from info@ inside the same
Gmail thread. Meeting-notes posts (`notifyChannel: "meeting-notes"`) never get
drafts. Nothing in this routine's prompt needs to change.

## Observability

- Cowork stores each run's summary JSON — scroll back to audit.
- Each imported task description ends with `🤖 Auto-imported from inbox`.
- Gmail label `magnetos/triaged` marks anything processed. Filter
  `-label:magnetos/triaged` in Gmail to see what's still pending.
- Discord channel `#magnetos-email-tasks` shows a live feed of every
  task creation.
