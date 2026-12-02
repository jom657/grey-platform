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

Email notifications are sent via the **Gmail API** (OAuth2) with React Email templates. The single send path is `sendEmail()` in `src/lib/email.ts` → `sendEmailViaGmail()` in `src/lib/gmail.ts`, which renders the React template to HTML, assembles a raw RFC 2822 MIME message (To/Cc/Reply-To, UTF-8 header encoding, text + HTML parts, attachments), and calls `gmail.users.messages.send`. **Senders on the platform** (`src/lib/platform/sender.ts`; no server-setting Gmail since Task B0; Task E1): `sendEmail` requires `context` (`EmailContext`): `TEAM_EMAIL` for team members and agency staff (notifications, digests, invitations, agency sign-in codes) → `platformSender()` (grey account `info@team.marketing`, name = `getPlatformBrand().name`); or `{ clientAccountId | projectId | agencyId }` for client-facing mail → `pickSender(ctx)`, which resolves the agency from the context (client → project → agency id; an unknown client/project is NONE, never a fall-through), **never from the recipient**: the agency's own `GOOGLE_GMAIL` connection → `AGENCY_GMAIL`; else the grey account with display name `Agency.brandName` (fallback `name`) and `Reply-To` = `Agency.replyToEmail` → `GREY_AS_AGENCY` (no `replyToEmail` → NONE); else NONE with a reason. A BROKEN own Gmail is NONE, never grey. Magnet goes the same way (no house branch). A missing or empty context is a type error and a runtime refusal. Callers no longer pass `fromName` / `replyTo`. `emailContextForUser(userId, projectId?)` (`src/lib/email-context.ts`) picks the context for mail to a platform user (CLIENT → its project's agency; everyone else → team). Order in `sendEmail`: context check → recipient guard (`findBlockedRecipients(emails, agencyId | null)`: another agency's client is dropped from an agency's mail, every client from team mail; a failed lookup sends nothing) → `OUTBOUND_MODE` → sender → for client mail `clientEmailGate` (Task E2: the agency needs `replyToEmail` and now ≥ `clientEmailStartsAt`, which is set to now + 7 days the first time it can send; `src/lib/agencies/client-email-notice.ts`). Client templates carry the agency's brand and logo (`brandForContext` / `emailBrandForUser` + `withEmailBrand` in `base-layout.tsx`); a CLIENT user's digests are split per agency (`digestGroupsForUser` in `src/lib/email-context.ts`). `sendEmailViaGmail` requires the `sender` and refuses a `replyTo` with a line break. `Agency.replyToEmail` is set on the agency page (team, validated in `updateAgency`); `Agency.clientEmailStartsAt` drives E2's 7-day notice (agency page and portal, `ClientEmailNotice`). Team members still sign in with their password when no email can go out (break-glass, `src/lib/__tests__/break-glass-signin.test.ts`).
- **Instant emails**: Task assignments, due soon, overdue, comments, mentions, project invitations
- **Digest emails**: Daily and weekly summaries — proactively includes overdue tasks and tasks due within 48h, plus any queued reactive emails (comments, mentions)
- **Templates**: React Email components in `src/lib/email-templates/`
- **Queue + type switch**: `src/actions/email.ts` — `sendEmailNow()` maps `EmailType` → template, `sendDailyDigests()` / `sendWeeklyDigests()` build digests
- **API routes**: `/api/email/send` (process queue), `/api/email/digest` (send digests), `/api/email/unsubscribe`
- **Scheduler**: `src/lib/scheduler.ts` — node-cron runs digests at 9 AM PHT daily/weekly (started in `instrumentation.ts`). **Not** triggered by vercel.json — app is on Railway.
- **Settings**: Users can enable/disable emails and choose frequency (instant, daily, weekly) in notification settings
