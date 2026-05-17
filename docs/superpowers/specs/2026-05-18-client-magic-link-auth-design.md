# Client Magic-Link Authentication

**Date:** 2026-05-18
**Status:** Approved — ready for implementation

## Problem

Today, CLIENT users sign in via the same email+password form as internal team. That friction is unnecessary for external stakeholders: they don't manage the agency, they just want to check their projects' progress. We want them to sign in without ever picking or remembering a password, while internal team retains password auth.

## Goals

1. CLIENT users sign in by entering their email and a 6-digit code emailed to them. No password ever set.
2. Internal team (ADMIN / MANAGER / MEMBER) keeps existing password login.
3. When an admin adds a CLIENT user to a project, the system sends a welcome email with the portal URL automatically.
4. Built-in defenses against brute-force: per-email rate limit on code requests, attempt-count + expiry on verification.

## Non-goals

- SMS codes, biometric / WebAuthn, "remember this device", IP-based lockouts.
- Migrating existing CLIENT users off password auth (their `User.password` stays; the code flow simply replaces password as the primary path).
- A unified "passwordless for everyone" — internal team keeps password auth.

---

## Design

### 1. Data model

New Prisma model:

```prisma
model EmailVerificationCode {
  id          String   @id @default(cuid())
  email       String
  codeHash    String   // bcrypt hash of the 6-digit code
  expiresAt   DateTime
  attempts    Int      @default(0)
  consumedAt  DateTime?
  createdAt   DateTime @default(now())

  @@index([email, createdAt])
}
```

- **codeHash:** bcrypt(code, 10). Codes are 6 digits → narrow space; bcrypt + rate limit + attempt count cover brute-force.
- **expiresAt:** `createdAt + 10 minutes`.
- **attempts:** counter incremented on every `verifyClientCode` call against this row. After 5 failed attempts the row is unusable.
- **consumedAt:** set when verification succeeds. A consumed row can't be reused.

No FK to `User` — we lookup by `email` because the codes are issued before any session exists, and we want to fail-soft for non-existent emails (return success but send nothing, to avoid email-enumeration).

### 2. Server actions (new `src/actions/client-auth.ts`)

#### `requestClientCode(email): Promise<{ success: true; expiresInSeconds: number } | { error: string }>`

1. Validate email format (zod).
2. Rate-limit check: count `EmailVerificationCode` rows for this email created in the last 15 minutes. If ≥ 3, return `{ error: "Too many requests. Try again in a few minutes." }`.
3. Look up user by email. If user doesn't exist OR `role !== "CLIENT"` OR `isActive === false`: return `{ success: true, expiresInSeconds: 600 }` *without sending anything*. This avoids email enumeration.
4. Generate code: 6-digit numeric string, zero-padded (`Math.floor(Math.random() * 1_000_000).toString().padStart(6, "0")`).
5. `bcrypt.hash(code, 10)` → store row.
6. Send email via Resend with code + 10-min expiry text.
7. Return `{ success: true, expiresInSeconds: 600 }`.

#### `verifyClientCode(email, code): Promise<{ success: true } | { error: string }>`

1. Validate inputs (email format, code = 6 digits).
2. Find the most recent unconsumed, unexpired row for this email (`prisma.emailVerificationCode.findFirst({ where: { email, consumedAt: null, expiresAt: { gt: now } }, orderBy: { createdAt: "desc" } })`).
3. If none: `{ error: "Invalid or expired code." }`.
4. If `attempts >= 5`: return same generic error.
5. Increment `attempts` in a transaction. `bcrypt.compare(code, row.codeHash)`. If false: return generic error.
6. On match: set `consumedAt = now`. Return `{ success: true }`.

Generic errors hide whether email exists / code mismatched / attempts exhausted — defense-in-depth against enumeration.

### 3. NextAuth integration

Register a second `Credentials` provider named `client-code` alongside the existing password provider in `src/lib/auth.ts`:

```typescript
Credentials({
  id: "client-code",
  name: "Client code",
  credentials: {
    email: { type: "email" },
    code: { type: "text" },
  },
  authorize: async (creds) => {
    if (!creds?.email || !creds?.code) return null;
    const result = await verifyClientCode(String(creds.email), String(creds.code));
    if (!result.success) return null;
    const user = await prisma.user.findUnique({
      where: { email: String(creds.email) },
      select: { id: true, email: true, name: true, role: true },
    });
    if (!user || user.role !== "CLIENT") return null;
    return user;
  },
})
```

The existing password provider remains untouched. JWT session strategy unchanged.

**Why a second provider** rather than custom logic in the existing one: each provider has its own `authorize` and the client-code path has different validation rules (no bcrypt password compare, instead the verification action handles its own hashing/attempts/expiry). Two providers keep both paths cleanly typed and testable.

### 4. `/client-login` page

New route at `src/app/(auth)/client-login/page.tsx`. Two-step UI inside one form:

**Step 1 — Email entry:**
- Email input.
- "Send sign-in code" button → calls `requestClientCode(email)`.
- On success, transitions to Step 2.

**Step 2 — Code entry:**
- 6-digit code input (single field, numeric, auto-focused).
- 10-minute countdown timer (client-side, derived from `expiresInSeconds`).
- "Resend code" button (disabled for first 30 seconds, then enabled).
- "Back" link returns to Step 1.
- Submit → `signIn("client-code", { email, code, redirect: false })`. On success, `window.location.href = "/dashboard"`.

Styling follows the existing `/login` page chrome (auth layout).

### 5. CLIENT invite email

When `addProjectClient(projectId, userId)` succeeds, queue a `CLIENT_INVITE` email if this is the user's **first** project link (`prisma.project.count({ where: { clientUsers: { some: { id: userId } } } }) === 1` *before* the insert, or check after with `=== 1` post-connect). Idempotency: don't email if the user has been linked to another project before. Use the existing `email-queue` infrastructure plus a new React Email template `src/lib/email-templates/client-invite.tsx`.

Email content:
- Subject: "Welcome to {{ AGENCY_NAME }} — your client portal"
- Body: Brief welcome, the portal URL (`${NEXT_PUBLIC_APP_URL}/client-login`), instructions ("Enter your email, then check inbox for a 6-digit code"), and the linked project name.

Add `CLIENT_INVITE` to the existing `EmailType` union (or wherever the union lives).

### 6. Login form helper

On the existing `/login` page (`src/components/auth/login-form.tsx`), add a "Are you a client? Sign in here →" link that points to `/client-login`. No automatic redirect on email-blur — keep the existing single-step UX intact for internal team.

### 7. Admin user-management form

When creating a user with `role === "CLIENT"` in `src/components/admin/user-management.tsx`, hide the password field (since CLIENT users authenticate via code). The existing server action `createUser` already supports nullable password — confirm during implementation. If not, allow null.

---

## Files changed

**New:**
- `prisma/migrations/<ts>_add_email_verification_code/migration.sql`
- `src/actions/client-auth.ts`
- `src/app/(auth)/client-login/page.tsx`
- `src/app/(auth)/client-login/client-login-form.tsx`
- `src/lib/email-templates/client-invite.tsx`

**Modified:**
- `prisma/schema.prisma` — `EmailVerificationCode` model
- `src/lib/auth.ts` — add `client-code` Credentials provider
- `src/actions/projects.ts` — trigger invite email from `addProjectClient`
- `src/components/auth/login-form.tsx` — small "Are you a client?" link
- `src/components/admin/user-management.tsx` — hide password field when role=CLIENT
- `src/actions/email.ts` or wherever EmailType lives — add `CLIENT_INVITE`
- `src/actions/users.ts` (or `src/actions/auth.ts`) — allow null password on CLIENT creation if it doesn't already

---

## Error handling & edge cases

- **Code expired:** generic "Invalid or expired code" error. User clicks Resend.
- **Attempts exhausted:** same generic error. User requests a fresh code.
- **Email enumeration:** `requestClientCode` succeeds (returns same shape) regardless of whether the email belongs to a real CLIENT user. No email is actually sent for non-clients.
- **CLIENT user demoted to MEMBER mid-flow:** the NextAuth `authorize` callback re-checks `role === "CLIENT"` so a demoted user can't sign in via the code path.
- **CLIENT user deactivated (`isActive=false`):** `requestClientCode` treats them as non-existent (no email sent).
- **User already has a session and visits `/client-login`:** existing layout / middleware can redirect to `/dashboard`.

## Testing

- Unit (jest): generate-code helper, code-format validation, rate-limit window math.
- Manual:
  - Admin creates CLIENT user via /admin/users — invite email arrives.
  - Admin adds CLIENT to a project via Manage Clients dialog — invite email arrives only on first link.
  - CLIENT visits /client-login, enters email, receives code, signs in, lands on /dashboard.
  - Invalid code shows generic error, attempts counter increments.
  - After 5 wrong attempts, generic error persists. Requesting fresh code works.
  - Rate limit: requesting 4 codes in 15 min returns "Too many requests".
  - Internal team /login still works with password.
