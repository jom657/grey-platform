"use server";

import bcrypt from "bcryptjs";
import { z } from "zod";
import prisma from "@/lib/prisma";
import { sendEmail, TEAM_EMAIL } from "@/lib/email";
import { emailBrandForUser, emailContextForUser } from "@/lib/email-context";
import { ClientCodeEmail } from "@/lib/email-templates";
import { withEmailBrand } from "@/lib/email-templates/base-layout";
import { verifyBrandToken } from "@/lib/platform/brand-link";
import { agencyIdForContext } from "@/lib/platform/sender";

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const CODE_RE = /^\d{6}$/;
const CODE_TTL_MS = 10 * 60 * 1000;
const MAX_ATTEMPTS = 5;
const RATE_LIMIT_WINDOW_MS = 15 * 60 * 1000;
const RATE_LIMIT_MAX = 3;

/**
 * Shown on the sign-in page when a client's agency has no email sender yet
 * (pickSender NONE), so the code can't be sent. Only when the page was reached
 * through that address's own signed welcome link (`brandToken`, bound to the
 * address and the client's agency): anyone else gets the generic answer, so
 * this can't be used to check whether an address is a client (E2 review).
 */
const SIGN_IN_NOT_SET_UP = "Your sign-in email isn't set up yet, contact your agency.";

const requestSchema = z.object({ email: z.string().regex(EMAIL_RE) });
const verifySchema = z.object({
  email: z.string().regex(EMAIL_RE),
  code: z.string().regex(CODE_RE),
});

function generateCode(): string {
  return Math.floor(Math.random() * 1_000_000)
    .toString()
    .padStart(6, "0");
}

export async function requestClientCode(
  email: string,
  brandToken?: string | null,
): Promise<{ success: true; expiresInSeconds: number } | { error: string }> {
  const parsed = requestSchema.safeParse({ email });
  if (!parsed.success) return { error: "Invalid email address." };
  const normalized = parsed.data.email.toLowerCase();

  // Rate limit by email (per 15 minutes).
  const since = new Date(Date.now() - RATE_LIMIT_WINDOW_MS);
  const recentCount = await prisma.emailVerificationCode.count({
    where: { email: normalized, createdAt: { gte: since } },
  });
  if (recentCount >= RATE_LIMIT_MAX) {
    return { error: "Too many requests. Try again in a few minutes." };
  }

  // Generic success — only actually send when the email belongs to an
  // active CLIENT or agency user. This is the email-enumeration guard.
  const user = await prisma.user.findUnique({
    where: { email: normalized },
    select: { id: true, role: true, isActive: true, agencyId: true },
  });
  const isClient = user?.role === "CLIENT" && user.isActive;
  const isAgencyUser = user?.role === "AGENCY" && user.isActive && !!user.agencyId;

  if (isClient || isAgencyUser) {
    const code = generateCode();
    const codeHash = await bcrypt.hash(code, 10);
    await prisma.emailVerificationCode.create({
      data: {
        email: normalized,
        codeHash,
        expiresAt: new Date(Date.now() + CODE_TTL_MS),
      },
    });
    // Local dev logs agency codes (outbound mail is off there) so agency
    // sign-in can be tested. Never outside development.
    if (isAgencyUser && process.env.NODE_ENV === "development") {
      console.info(`[client-auth] dev only: sign-in code for ${normalized}: ${code}`);
    }
    try {
      // Agency staff get team email (the grey account, never an agency's
      // Gmail); a client's code goes as, and in the brand of, the agency of its
      // oldest portal project (Task E1/E2). The client asked for it, so it is
      // "requested" mail: the 7-day notice doesn't hold it, but it still needs a
      // sender and OUTBOUND_MODE still applies.
      const context = isAgencyUser ? TEAM_EMAIL : await emailContextForUser(user!.id, null, "requested");
      const result = await sendEmail({
        to: normalized,
        subject: "Your sign-in code",
        react: withEmailBrand(
          ClientCodeEmail({
            code,
            expiresInMinutes: Math.floor(CODE_TTL_MS / 60_000),
          }),
          await emailBrandForUser(context),
        ),
        context,
      });
      if (!result.success) console.warn("[client-auth] sign-in code not sent:", result.error);
      if (!result.success && result.noSender && isClient && context !== TEAM_EMAIL) {
        // Only for the owner of this address, proven by its signed welcome link
        // for this same agency; otherwise the generic answer below.
        const signedFor = verifyBrandToken(brandToken, normalized);
        if (signedFor && signedFor === (await agencyIdForContext(context))) return { error: SIGN_IN_NOT_SET_UP };
      }
    } catch (err) {
      // Don't leak failures to the caller — generic success regardless.
      console.error("[client-auth] failed to send code email:", err);
    }
  }

  return { success: true, expiresInSeconds: Math.floor(CODE_TTL_MS / 1000) };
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

  // Increment attempts FIRST so an aborted compare still spends an attempt.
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
