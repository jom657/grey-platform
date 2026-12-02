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

Email notifications are sent via the **Gmail API** (OAuth2) with React Email templates. The single send path is `sendEmail()` in `src/lib/email.ts` → `sendEmailViaGmail()` in `src/lib/gmail.ts`, which renders the React template to HTML, assembles a raw RFC 2822 MIME message (To/Cc/Reply-To, UTF-8 header encoding, text + HTML parts, attachments), and calls `gmail.users.messages.send`. **Senders on the platform** (`src/lib/platform/sender.ts`; no server-setting Gmail since Task B0): after the white-label drop and the `OUTBOUND_MODE` check, `sendEmail` calls `pickSenderKind(recipients)`. **house** only when a recipient is one of Magnet's (HOUSE-agency) clients (client account contact/cc/project email, AI Agents client on a HOUSE client, CLIENT user on a HOUSE project) and no recipient is agency staff: `houseAgencySender()` = `agencySender(houseAgencyId)` = Magnet's own `GOOGLE_GMAIL` agency connection (from its `accountEmail`), else the grey account with Magnet's `brandName` as display name, else nothing (a BROKEN own Gmail sends nothing; caller's `fromName` kept). **platform** (`platformSender()`: the grey account `info@team.marketing`, name = `getPlatformBrand().name`, caller's `fromName` ignored) for everything else: team mail (notifications, digests, sign-in codes), agency users, portal mail. `platformOnly: true` forces it (agency sign-in codes in `src/actions/client-auth.ts`). Not connected → `{ success:false, error:"Platform sender not connected" | "Agency sender not connected" }`. `sendEmailViaGmail` requires the `sender`. Team members still sign in with their password when no email can go out (break-glass, `src/lib/__tests__/break-glass-signin.test.ts`).
- **Instant emails**: Task assignments, due soon, overdue, comments, mentions, project invitations
- **Digest emails**: Daily and weekly summaries — proactively includes overdue tasks and tasks due within 48h, plus any queued reactive emails (comments, mentions)
- **Templates**: React Email components in `src/lib/email-templates/`
- **Queue + type switch**: `src/actions/email.ts` — `sendEmailNow()` maps `EmailType` → template, `sendDailyDigests()` / `sendWeeklyDigests()` build digests
- **API routes**: `/api/email/send` (process queue), `/api/email/digest` (send digests), `/api/email/unsubscribe`
- **Scheduler**: `src/lib/scheduler.ts` — node-cron runs digests at 9 AM PHT daily/weekly (started in `instrumentation.ts`). **Not** triggered by vercel.json — app is on Railway.
- **Settings**: Users can enable/disable emails and choose frequency (instant, daily, weekly) in notification settings
