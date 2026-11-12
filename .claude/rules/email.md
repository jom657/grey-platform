---
paths:
  - "src/lib/email.ts"
  - "src/lib/gmail.ts"
  - "src/lib/email-templates/**"
  - "src/actions/email.ts"
  - "src/app/api/email/**"
  - "src/lib/scheduler.ts"
---

# Email notifications

Email notifications are sent via the **Gmail API** (OAuth2) with React Email templates. The single send path is `sendEmail()` in `src/lib/email.ts` → `sendEmailViaGmail()` in `src/lib/gmail.ts`, which renders the React template to HTML, assembles a raw RFC 2822 MIME message (To/Cc/Reply-To, UTF-8 header encoding, text + HTML parts, attachments), and calls `gmail.users.messages.send`. Sends from `GMAIL_USER_EMAIL` with display name "MagnetOS". Reuses the same `GMAIL_CLIENT_ID` / `GMAIL_CLIENT_SECRET` / `GMAIL_REFRESH_TOKEN` OAuth credentials as Google Drive; when any are missing, sends are a silent no-op.
- **Instant emails**: Task assignments, due soon, overdue, comments, mentions, project invitations
- **Digest emails**: Daily and weekly summaries — proactively includes overdue tasks and tasks due within 48h, plus any queued reactive emails (comments, mentions)
- **Templates**: React Email components in `src/lib/email-templates/`
- **Queue + type switch**: `src/actions/email.ts` — `sendEmailNow()` maps `EmailType` → template, `sendDailyDigests()` / `sendWeeklyDigests()` build digests
- **API routes**: `/api/email/send` (process queue), `/api/email/digest` (send digests), `/api/email/unsubscribe`
- **Scheduler**: `src/lib/scheduler.ts` — node-cron runs digests at 9 AM PHT daily/weekly (started in `instrumentation.ts`). **Not** triggered by vercel.json — app is on Railway.
- **Settings**: Users can enable/disable emails and choose frequency (instant, daily, weekly) in notification settings
