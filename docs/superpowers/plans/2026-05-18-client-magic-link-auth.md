# Client Magic-Link Auth Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task.

**Goal:** CLIENT users sign in by entering their email and a 6-digit code emailed to them. Internal team keeps password login. Admin adding a CLIENT user triggers a welcome email.

**Architecture:** New `EmailVerificationCode` table holds bcrypt-hashed 6-digit codes with TTL + attempt count. Two server actions (`requestClientCode`, `verifyClientCode`) own the flow; NextAuth gets a second `Credentials` provider `client-code` that calls the verify action. New `/client-login` page is a 2-step form. Existing password login at `/login` is unchanged.

**Tech Stack:** NextAuth 5 Credentials provider, Prisma 7, bcryptjs, Resend + React Email, Next 16 App Router. jest for the small set of unit tests.

**Spec:** [`docs/superpowers/specs/2026-05-18-client-magic-link-auth-design.md`](../specs/2026-05-18-client-magic-link-auth-design.md)

---

## Task 1: Add EmailVerificationCode Prisma model + migrate

**Files:**
- Modify: `prisma/schema.prisma`
- Create: `prisma/migrations/<ts>_add_email_verification_code/migration.sql`

- [ ] **Step 1: Add the model**

Append to `prisma/schema.prisma`:

```prisma
model EmailVerificationCode {
  id          String    @id @default(cuid())
  email       String
  codeHash    String
  expiresAt   DateTime
  attempts    Int       @default(0)
  consumedAt  DateTime?
  createdAt   DateTime  @default(now())

  @@index([email, createdAt])
}
```

- [ ] **Step 2: Generate migration**

```bash
npx prisma migrate dev --name add_email_verification_code
```

Expected: creates a single `CREATE TABLE "EmailVerificationCode"` + index migration. Prisma client regenerates.

- [ ] **Step 3: Type-check**

```bash
npx tsc --noEmit
```

Expected: 0 errors.

- [ ] **Step 4: Commit**

```bash
git add prisma/schema.prisma prisma/migrations/
git commit -m "feat(db): add EmailVerificationCode table for client magic-link auth

Co-Authored-By: Claude Opus 4.7 (1M context) <noreply@anthropic.com>"
```

---

## Task 2: Server actions — request + verify code

**Files:**
- Create: `src/actions/client-auth.ts`

- [ ] **Step 1: Write the actions**

Create `src/actions/client-auth.ts`:

```typescript
"use server";

import bcrypt from "bcryptjs";
import { z } from "zod";
import { Resend } from "resend";
import prisma from "@/lib/prisma";
import { renderClientInviteEmail, renderClientCodeEmail } from "@/lib/email-templates/client-code";

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const CODE_RE = /^\d{6}$/;
const CODE_TTL_MS = 10 * 60 * 1000;
const MAX_ATTEMPTS = 5;
const RATE_LIMIT_WINDOW_MS = 15 * 60 * 1000;
const RATE_LIMIT_MAX = 3;

const requestSchema = z.object({ email: z.string().regex(EMAIL_RE) });
const verifySchema = z.object({
  email: z.string().regex(EMAIL_RE),
  code: z.string().regex(CODE_RE),
});

function generateCode(): string {
  // 6-digit zero-padded numeric code
  return Math.floor(Math.random() * 1_000_000).toString().padStart(6, "0");
}

async function sendCodeEmail(email: string, code: string): Promise<void> {
  if (!process.env.RESEND_API_KEY) {
    console.warn("[client-auth] RESEND_API_KEY not set — code email skipped:", { email, code });
    return;
  }
  const resend = new Resend(process.env.RESEND_API_KEY);
  await resend.emails.send({
    from: process.env.EMAIL_FROM ?? "MM Tracker <notifications@yourdomain.com>",
    to: email,
    subject: "Your sign-in code",
    react: renderClientCodeEmail({ code }),
  });
}

export async function requestClientCode(
  email: string
): Promise<{ success: true; expiresInSeconds: number } | { error: string }> {
  const parsed = requestSchema.safeParse({ email });
  if (!parsed.success) return { error: "Invalid email address." };
  const normalized = parsed.data.email.toLowerCase();

  // Rate limit
  const since = new Date(Date.now() - RATE_LIMIT_WINDOW_MS);
  const recentCount = await prisma.emailVerificationCode.count({
    where: { email: normalized, createdAt: { gte: since } },
  });
  if (recentCount >= RATE_LIMIT_MAX) {
    return { error: "Too many requests. Try again in a few minutes." };
  }

  // Generic-success: only actually send when user is an active CLIENT
  const user = await prisma.user.findUnique({
    where: { email: normalized },
    select: { id: true, role: true, isActive: true },
  });

  if (user && user.role === "CLIENT" && user.isActive) {
    const code = generateCode();
    const codeHash = await bcrypt.hash(code, 10);
    await prisma.emailVerificationCode.create({
      data: {
        email: normalized,
        codeHash,
        expiresAt: new Date(Date.now() + CODE_TTL_MS),
      },
    });
    await sendCodeEmail(normalized, code);
  }

  return { success: true, expiresInSeconds: CODE_TTL_MS / 1000 };
}

export async function verifyClientCode(
  email: string,
  code: string
): Promise<{ success: true } | { error: string }> {
  const parsed = verifySchema.safeParse({ email, code });
  if (!parsed.success) return { error: "Invalid or expired code." };
  const normalized = parsed.data.email.toLowerCase();

  const row = await prisma.emailVerificationCode.findFirst({
    where: {
      email: normalized,
      consumedAt: null,
      expiresAt: { gt: new Date() },
    },
    orderBy: { createdAt: "desc" },
  });
  if (!row) return { error: "Invalid or expired code." };
  if (row.attempts >= MAX_ATTEMPTS) return { error: "Invalid or expired code." };

  await prisma.emailVerificationCode.update({
    where: { id: row.id },
    data: { attempts: { increment: 1 } },
  });

  const match = await bcrypt.compare(parsed.data.code, row.codeHash);
  if (!match) return { error: "Invalid or expired code." };

  await prisma.emailVerificationCode.update({
    where: { id: row.id },
    data: { consumedAt: new Date() },
  });

  return { success: true };
}
```

- [ ] **Step 2: Create email template stubs**

Create `src/lib/email-templates/client-code.tsx`:

```tsx
import { Html, Head, Body, Container, Heading, Text, Section } from "@react-email/components";

export function ClientCodeEmail({ code }: { code: string }) {
  return (
    <Html>
      <Head />
      <Body style={{ fontFamily: "system-ui, sans-serif", backgroundColor: "#f6f8fb", padding: 24 }}>
        <Container style={{ backgroundColor: "#fff", padding: 32, borderRadius: 12, maxWidth: 480 }}>
          <Heading style={{ fontSize: 20, margin: 0, marginBottom: 8 }}>Your sign-in code</Heading>
          <Text style={{ color: "#475569", margin: 0, marginBottom: 24 }}>
            Use this code to sign in to the client portal. It expires in 10 minutes.
          </Text>
          <Section style={{ textAlign: "center", padding: "16px 0" }}>
            <Text style={{
              fontSize: 32,
              letterSpacing: "0.4em",
              fontWeight: 700,
              fontFamily: "monospace",
              margin: 0,
            }}>
              {code}
            </Text>
          </Section>
          <Text style={{ color: "#64748b", fontSize: 12, marginTop: 24 }}>
            If you didn&apos;t request this, you can safely ignore this email.
          </Text>
        </Container>
      </Body>
    </Html>
  );
}

export function renderClientCodeEmail(props: { code: string }) {
  return <ClientCodeEmail {...props} />;
}

export function renderClientInviteEmail(props: { portalUrl: string; projectName: string; agencyName: string }) {
  return <ClientInviteEmail {...props} />;
}

export function ClientInviteEmail({ portalUrl, projectName, agencyName }: { portalUrl: string; projectName: string; agencyName: string }) {
  return (
    <Html>
      <Head />
      <Body style={{ fontFamily: "system-ui, sans-serif", backgroundColor: "#f6f8fb", padding: 24 }}>
        <Container style={{ backgroundColor: "#fff", padding: 32, borderRadius: 12, maxWidth: 480 }}>
          <Heading style={{ fontSize: 20, margin: 0, marginBottom: 8 }}>Welcome to {agencyName}</Heading>
          <Text style={{ color: "#475569", margin: 0, marginBottom: 16 }}>
            You&apos;ve been added to <strong>{projectName}</strong>. You can now view project progress and stay in the loop.
          </Text>
          <Section style={{ padding: "16px 0" }}>
            <a
              href={portalUrl}
              style={{
                display: "inline-block",
                backgroundColor: "#0ea5e9",
                color: "#fff",
                padding: "10px 18px",
                borderRadius: 8,
                textDecoration: "none",
                fontWeight: 600,
              }}
            >
              Open your portal
            </a>
          </Section>
          <Text style={{ color: "#475569", margin: 0, marginTop: 16 }}>
            No password needed. Enter your email — we&apos;ll send you a 6-digit sign-in code.
          </Text>
        </Container>
      </Body>
    </Html>
  );
}
```

- [ ] **Step 3: Type-check**

```bash
npx tsc --noEmit
```

Expected: 0 errors. If `@react-email/components` types are missing, add them (`npm i -D @types/react-email__components` — usually unnecessary, the package ships its own types).

- [ ] **Step 4: Unit tests**

Create `src/actions/__tests__/client-auth.test.ts`:

```typescript
import { requestClientCode, verifyClientCode } from "../client-auth";
import prisma from "@/lib/prisma";

// Skip if test DB isn't configured — these are integration-shaped tests
const SKIP = !process.env.DATABASE_URL;

(SKIP ? describe.skip : describe)("client-auth (integration)", () => {
  const testEmail = `test+${Date.now()}@example.com`;

  afterAll(async () => {
    await prisma.emailVerificationCode.deleteMany({ where: { email: testEmail } });
  });

  it("returns generic success even when email doesn't exist (no enumeration)", async () => {
    const result = await requestClientCode(testEmail);
    expect(result).toEqual({ success: true, expiresInSeconds: 600 });
    const rows = await prisma.emailVerificationCode.findMany({ where: { email: testEmail } });
    expect(rows).toHaveLength(0); // no row created for non-existent email
  });

  it("rejects malformed email", async () => {
    const result = await requestClientCode("not-an-email");
    expect("error" in result).toBe(true);
  });

  it("rejects malformed code", async () => {
    const result = await verifyClientCode("a@b.co", "abc");
    expect("error" in result).toBe(true);
  });

  it("rejects code when no row exists", async () => {
    const result = await verifyClientCode(testEmail, "000000");
    expect("error" in result).toBe(true);
  });
});
```

Run:

```bash
npx jest src/actions/__tests__/client-auth.test.ts
```

Expected: tests pass (or skip cleanly if DATABASE_URL is unset).

- [ ] **Step 5: Commit**

```bash
git add src/actions/client-auth.ts src/lib/email-templates/client-code.tsx src/actions/__tests__/client-auth.test.ts
git commit -m "feat(auth): requestClientCode + verifyClientCode actions + email templates

Co-Authored-By: Claude Opus 4.7 (1M context) <noreply@anthropic.com>"
```

---

## Task 3: NextAuth — add `client-code` Credentials provider

**Files:**
- Modify: `src/lib/auth.ts`

- [ ] **Step 1: Read current auth config**

Open `src/lib/auth.ts`. Locate the `providers` array — it should already contain a `Credentials` provider for password login.

- [ ] **Step 2: Add the second provider**

Add a new `Credentials` provider inside the same `providers: [...]` array, AFTER the existing one:

```typescript
Credentials({
  id: "client-code",
  name: "Client code",
  credentials: {
    email: { type: "email" },
    code: { type: "text" },
  },
  authorize: async (creds) => {
    const email = String(creds?.email ?? "").toLowerCase();
    const code = String(creds?.code ?? "");
    if (!email || !code) return null;

    const { verifyClientCode } = await import("@/actions/client-auth");
    const result = await verifyClientCode(email, code);
    if (!("success" in result) || !result.success) return null;

    const user = await prisma.user.findUnique({
      where: { email },
      select: { id: true, email: true, name: true, role: true, image: true },
    });
    if (!user || user.role !== "CLIENT") return null;

    return user;
  },
}),
```

Note: dynamic import of `client-auth` avoids a circular dependency between `auth.ts` and the action file.

- [ ] **Step 3: Type-check**

```bash
npx tsc --noEmit
```

Expected: 0 errors. If the existing `Credentials` provider needs a different import shape, match it.

- [ ] **Step 4: Commit**

```bash
git add src/lib/auth.ts
git commit -m "feat(auth): add client-code Credentials provider for magic-link sign-in

Co-Authored-By: Claude Opus 4.7 (1M context) <noreply@anthropic.com>"
```

---

## Task 4: `/client-login` page — two-step form

**Files:**
- Create: `src/app/(auth)/client-login/page.tsx`
- Create: `src/app/(auth)/client-login/client-login-form.tsx`

- [ ] **Step 1: Page server component**

Create `src/app/(auth)/client-login/page.tsx`:

```tsx
import { auth } from "@/lib/auth";
import { redirect } from "next/navigation";
import { ClientLoginForm } from "./client-login-form";

export default async function ClientLoginPage({
  searchParams,
}: {
  searchParams: Promise<{ email?: string }>;
}) {
  const session = await auth();
  if (session?.user) redirect("/dashboard");

  const { email } = await searchParams;
  return <ClientLoginForm initialEmail={email ?? ""} />;
}
```

- [ ] **Step 2: Client form component**

Create `src/app/(auth)/client-login/client-login-form.tsx`:

```tsx
"use client";

import { useState, useEffect, useTransition } from "react";
import Link from "next/link";
import { signIn } from "next-auth/react";
import { AlertCircle, ArrowRight, Loader2, Mail, KeyRound } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { requestClientCode } from "@/actions/client-auth";

type Step = "email" | "code";

export function ClientLoginForm({ initialEmail }: { initialEmail: string }) {
  const [step, setStep] = useState<Step>("email");
  const [email, setEmail] = useState(initialEmail);
  const [code, setCode] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();
  const [expiresAt, setExpiresAt] = useState<number | null>(null);
  const [secondsLeft, setSecondsLeft] = useState(0);
  const [resendEnabled, setResendEnabled] = useState(false);

  // Countdown
  useEffect(() => {
    if (!expiresAt) return;
    const tick = () => {
      const ms = expiresAt - Date.now();
      setSecondsLeft(Math.max(0, Math.floor(ms / 1000)));
    };
    tick();
    const i = setInterval(tick, 1000);
    return () => clearInterval(i);
  }, [expiresAt]);

  // Resend lockout
  useEffect(() => {
    if (step !== "code") return;
    setResendEnabled(false);
    const t = setTimeout(() => setResendEnabled(true), 30_000);
    return () => clearTimeout(t);
  }, [step, expiresAt]);

  function requestCode(e?: React.FormEvent) {
    e?.preventDefault();
    setError(null);
    startTransition(async () => {
      const result = await requestClientCode(email);
      if ("error" in result) {
        setError(result.error);
        return;
      }
      setExpiresAt(Date.now() + result.expiresInSeconds * 1000);
      setStep("code");
    });
  }

  function submitCode(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    startTransition(async () => {
      const result = await signIn("client-code", { email, code, redirect: false });
      if (result?.error) {
        setError("Invalid or expired code.");
        return;
      }
      window.location.href = "/dashboard";
    });
  }

  return (
    <div className="space-y-8">
      <div className="space-y-2.5">
        <p className="text-[11px] font-semibold uppercase tracking-[0.16em] text-muted-foreground">
          Client sign-in
        </p>
        <h1 className="text-[32px] font-semibold leading-[1.1] tracking-tight">
          {step === "email" ? "Enter your email" : "Enter your code"}
        </h1>
        <p className="text-sm text-muted-foreground">
          {step === "email"
            ? "We'll email you a 6-digit code."
            : `Sent to ${email}. Check your inbox — code is valid for ${Math.floor(secondsLeft / 60)}:${String(secondsLeft % 60).padStart(2, "0")}.`}
        </p>
      </div>

      {step === "email" ? (
        <form onSubmit={requestCode} className="space-y-4">
          <div className="space-y-1.5">
            <Label htmlFor="email">Email</Label>
            <div className="relative">
              <Mail className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
              <Input
                id="email"
                type="email"
                autoComplete="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="pl-9"
                placeholder="you@example.com"
              />
            </div>
          </div>
          {error && (
            <p className="flex items-center gap-2 text-sm text-rose-600">
              <AlertCircle className="h-4 w-4" />
              {error}
            </p>
          )}
          <Button type="submit" disabled={isPending || !email} className="w-full">
            {isPending ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <ArrowRight className="mr-2 h-4 w-4" />}
            Send sign-in code
          </Button>
        </form>
      ) : (
        <form onSubmit={submitCode} className="space-y-4">
          <div className="space-y-1.5">
            <Label htmlFor="code">6-digit code</Label>
            <div className="relative">
              <KeyRound className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
              <Input
                id="code"
                inputMode="numeric"
                autoComplete="one-time-code"
                pattern="\d{6}"
                maxLength={6}
                required
                autoFocus
                value={code}
                onChange={(e) => setCode(e.target.value.replace(/\D/g, "").slice(0, 6))}
                className="pl-9 tracking-[0.4em] font-mono text-lg"
                placeholder="000000"
              />
            </div>
          </div>
          {error && (
            <p className="flex items-center gap-2 text-sm text-rose-600">
              <AlertCircle className="h-4 w-4" />
              {error}
            </p>
          )}
          <Button type="submit" disabled={isPending || code.length !== 6} className="w-full">
            {isPending ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <ArrowRight className="mr-2 h-4 w-4" />}
            Sign in
          </Button>
          <div className="flex items-center justify-between text-sm">
            <button
              type="button"
              onClick={() => { setStep("email"); setCode(""); setError(null); }}
              className="text-muted-foreground hover:text-foreground"
            >
              ← Use a different email
            </button>
            <button
              type="button"
              onClick={() => requestCode()}
              disabled={!resendEnabled || isPending}
              className="text-primary hover:underline disabled:text-muted-foreground disabled:no-underline disabled:cursor-not-allowed"
            >
              Resend code
            </button>
          </div>
        </form>
      )}

      <div className="text-center text-sm text-muted-foreground">
        Team member?{" "}
        <Link href="/login" className="text-primary hover:underline">
          Sign in with password
        </Link>
      </div>
    </div>
  );
}
```

- [ ] **Step 3: Type-check**

```bash
npx tsc --noEmit
```

Expected: 0 errors.

- [ ] **Step 4: Commit**

```bash
git add src/app/\(auth\)/client-login/
git commit -m "feat(auth): /client-login page with two-step magic-link form

Co-Authored-By: Claude Opus 4.7 (1M context) <noreply@anthropic.com>"
```

---

## Task 5: Welcome invite email on first project link

**Files:**
- Modify: `src/actions/projects.ts`

- [ ] **Step 1: Update `addProjectClient`**

Open `src/actions/projects.ts`. Find `addProjectClient`. Replace the bottom (after `prisma.project.update`) with:

```typescript
  await prisma.project.update({
    where: { id: projectId },
    data: { clientUsers: { connect: { id: userId } } },
  });

  // First-link welcome email (idempotent — only fires on the very first link)
  try {
    const linkCount = await prisma.project.count({
      where: { clientUsers: { some: { id: userId } } },
    });
    if (linkCount === 1) {
      const [client, project] = await Promise.all([
        prisma.user.findUnique({ where: { id: userId }, select: { email: true, name: true } }),
        prisma.project.findUnique({ where: { id: projectId }, select: { name: true } }),
      ]);
      if (client?.email && project?.name) {
        await sendClientInviteEmail({
          to: client.email,
          projectName: project.name,
        });
      }
    }
  } catch (err) {
    console.error("[addProjectClient] welcome email failed:", err);
    // Don't fail the link operation if email fails.
  }

  revalidatePath("/projects");
  revalidatePath(`/projects/${projectId}`);
  return { success: true };
}
```

- [ ] **Step 2: Add `sendClientInviteEmail` helper**

In the same file (or in `src/actions/email.ts` if that's where send helpers live — check during implementation), add:

```typescript
import { Resend } from "resend";
import { renderClientInviteEmail } from "@/lib/email-templates/client-code";

async function sendClientInviteEmail(opts: { to: string; projectName: string }): Promise<void> {
  if (!process.env.RESEND_API_KEY) {
    console.warn("[client-invite] RESEND_API_KEY not set — invite email skipped:", opts);
    return;
  }
  const resend = new Resend(process.env.RESEND_API_KEY);
  const portalUrl = `${process.env.NEXT_PUBLIC_APP_URL ?? "http://localhost:3000"}/client-login`;
  const agencyName = process.env.AGENCY_NAME ?? "Magnet Marketing";
  await resend.emails.send({
    from: process.env.EMAIL_FROM ?? "MM Tracker <notifications@yourdomain.com>",
    to: opts.to,
    subject: `Welcome to ${agencyName} — your client portal`,
    react: renderClientInviteEmail({ portalUrl, projectName: opts.projectName, agencyName }),
  });
}
```

- [ ] **Step 3: Type-check**

```bash
npx tsc --noEmit
```

Expected: 0 errors.

- [ ] **Step 4: Commit**

```bash
git add src/actions/projects.ts
git commit -m "feat(projects): send welcome email on first project-client link

Co-Authored-By: Claude Opus 4.7 (1M context) <noreply@anthropic.com>"
```

---

## Task 6: Login form — "Are you a client?" link

**Files:**
- Modify: `src/components/auth/login-form.tsx`

- [ ] **Step 1: Add the link**

Open `src/components/auth/login-form.tsx`. Find the bottom of the form (just before the closing of the outer `<div>` or near the existing "Register" link). Add:

```tsx
<div className="text-center text-sm text-muted-foreground">
  Are you a client?{" "}
  <Link href="/client-login" className="text-primary hover:underline">
    Sign in with email code
  </Link>
</div>
```

If `Link` from `next/link` isn't already imported, add the import.

- [ ] **Step 2: Type-check**

```bash
npx tsc --noEmit
```

Expected: 0 errors.

- [ ] **Step 3: Commit**

```bash
git add src/components/auth/login-form.tsx
git commit -m "feat(auth): /login shows a 'Are you a client?' deep-link to /client-login

Co-Authored-By: Claude Opus 4.7 (1M context) <noreply@anthropic.com>"
```

---

## Task 7: Admin user-management — hide password for CLIENT role

**Files:**
- Modify: `src/components/admin/user-management.tsx`

- [ ] **Step 1: Inspect existing form**

Open `src/components/admin/user-management.tsx`. Find where the password field is rendered in the user-creation dialog. The form likely tracks role in state (since `<SelectItem value="CLIENT">` exists at lines 515, 597, 786 per earlier audit).

- [ ] **Step 2: Wrap the password field in a role check**

Wherever a `<Input type="password" />` (or similar) appears for the create-user form, wrap it:

```tsx
{role !== "CLIENT" && (
  <div className="space-y-1.5">
    <Label htmlFor="password">Password</Label>
    <Input
      id="password"
      type="password"
      value={password}
      onChange={(e) => setPassword(e.target.value)}
      required
    />
  </div>
)}
```

Adjust the `required` flag and any zod schema that validates the form so password is optional when role=CLIENT.

- [ ] **Step 3: Verify create-user server action allows null password**

Open the server action that creates users (likely `createUser` in `src/actions/users.ts` or `src/actions/admin.ts`). Confirm `password` is optional/nullable. If it currently requires a non-empty password, branch on role:

```typescript
const hashedPassword = role === "CLIENT" || !password
  ? null
  : await bcrypt.hash(password, 10);

await prisma.user.create({
  data: { email, name, role, password: hashedPassword, ... },
});
```

If you can't find it during implementation, search for `prisma.user.create` and follow the form's submit path.

- [ ] **Step 4: Type-check + lint**

```bash
npx tsc --noEmit && npm run lint
```

Expected: 0 errors.

- [ ] **Step 5: Commit**

```bash
git add src/components/admin/user-management.tsx src/actions/users.ts src/actions/admin.ts 2>/dev/null
git commit -m "feat(admin): hide password field when creating a CLIENT user

CLIENT users authenticate via 6-digit code, no password set on creation.

Co-Authored-By: Claude Opus 4.7 (1M context) <noreply@anthropic.com>"
```

---

## Task 8: Final integration verification

**Files:** None modified — verification only.

- [ ] **Step 1: Type-check + tests + build**

```bash
npx tsc --noEmit && npx jest && npm run build
```

Expected: all pass.

- [ ] **Step 2: Manual end-to-end (when ready)**

Ask the user to run `npm run dev` and walk through:

1. **As ADMIN, create a CLIENT user** via `/admin/users` — no password field appears. User is created.
2. **As ADMIN, add that CLIENT to a project** via Projects → ⋯ → Manage clients. A welcome email arrives at the CLIENT's inbox.
3. **As CLIENT (incognito), open `/client-login`** — enter email, click "Send code". Email with 6-digit code arrives.
4. **Enter code on /client-login step 2** — signs in, lands on `/dashboard`.
5. **Invalid code** — generic error, can retry up to 5 times before request fresh.
6. **Rate limit** — request 4 codes in 15 min, fourth shows "Too many requests".
7. **Existing internal team** — sign in at `/login` with password. Still works.

- [ ] **Step 3: No commit — verification only**

---

## Self-review

**Spec coverage:**
- ✅ EmailVerificationCode model — Task 1
- ✅ requestClientCode / verifyClientCode — Task 2
- ✅ NextAuth client-code provider — Task 3
- ✅ /client-login page — Task 4
- ✅ Welcome invite email — Task 5
- ✅ /login "Are you a client?" link — Task 6
- ✅ Admin user-management hide password for CLIENT — Task 7

**Placeholder scan:** all steps contain exact code, paths, commands. No TBD/TODO/implement-later.

**Type consistency:**
- `requestClientCode` return: `{ success: true; expiresInSeconds: number } | { error: string }` — consumed by Task 4 form.
- `verifyClientCode` return: `{ success: true } | { error: string }` — consumed by Task 3 authorize.
- `EmailVerificationCode` row shape matches usages.
