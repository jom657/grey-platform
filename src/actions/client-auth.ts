"use server";

import bcrypt from "bcryptjs";
import { z } from "zod";
import prisma from "@/lib/prisma";
import { sendEmail } from "@/lib/email";
import { ClientCodeEmail } from "@/lib/email-templates";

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
  return Math.floor(Math.random() * 1_000_000)
    .toString()
    .padStart(6, "0");
}

export async function requestClientCode(
  email: string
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
    if (isAgencyUser) {
      // Agency mail goes out from the grey sender only (CLAUDE.md grey-label
      // rule 2), which isn't built yet (Task 7): never Magnet's Gmail. Local
      // dev logs the code so agency sign-in can be tested.
      if (process.env.NODE_ENV === "development") {
        console.info(`[client-auth] dev only: sign-in code for ${normalized}: ${code}`);
      } else {
        console.warn("[client-auth] agency sign-in code not sent: grey sender not connected");
      }
      return { success: true, expiresInSeconds: Math.floor(CODE_TTL_MS / 1000) };
    }
    try {
      await sendEmail({
        to: normalized,
        subject: "Your sign-in code",
        react: ClientCodeEmail({
          code,
          expiresInMinutes: Math.floor(CODE_TTL_MS / 60_000),
        }),
      });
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
