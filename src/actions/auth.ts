"use server";

import { hash } from "bcryptjs";
import { signIn } from "@/lib/auth";
import prisma from "@/lib/prisma";
import { AuthError } from "next-auth";
import { Role } from "@prisma/client";
import { sendEmail, getAppUrl } from "@/lib/email";
import { emailBrandForUser, emailContextForUser } from "@/lib/email-context";
import { PasswordResetEmail } from "@/lib/email-templates/password-reset";
import { getPlatformBrand } from "@/lib/platform/brand";
import * as React from "react";

export interface AuthState {
  error?: string;
  success?: boolean;
  role?: string;
}

export async function registerUser(
  _prevState: AuthState,
  formData: FormData
): Promise<AuthState> {
  const email = formData.get("email") as string;
  const password = formData.get("password") as string;
  const name = formData.get("name") as string;
  const invitationToken = formData.get("invitationToken") as string | null;

  if (!email || !password || !name) {
    return { error: "All fields are required" };
  }

  if (password.length < 6) {
    return { error: "Password must be at least 6 characters" };
  }

  // Public self-registration is disabled — accounts are provisioned only via
  // an invitation. This is the authoritative gate: even without the UI, the
  // action refuses to create a user unless a valid invitation token is given.
  if (!invitationToken) {
    return { error: "Registration is by invitation only" };
  }

  try {
    const existingUser = await prisma.user.findUnique({
      where: { email },
    });

    if (existingUser) {
      return { error: "User already exists" };
    }

    const invitation = await prisma.invitation.findUnique({
      where: { token: invitationToken },
    });

    if (!invitation) {
      return { error: "Invalid invitation" };
    }

    if (invitation.usedAt) {
      return { error: "This invitation has already been used" };
    }

    if (invitation.expiresAt < new Date()) {
      return { error: "This invitation has expired" };
    }

    if (invitation.email !== email) {
      return { error: "This invitation was sent to a different email address" };
    }

    const role: Role = invitation.role;
    const invitationId: string = invitation.id;

    const hashedPassword = await hash(password, 12);

    const user = await prisma.user.create({
      data: {
        email,
        name,
        password: hashedPassword,
        role,
      },
    });

    // Mark invitation as used
    if (invitationId) {
      await prisma.invitation.update({
        where: { id: invitationId },
        data: { usedAt: new Date() },
      });
    }

    return { success: true };
  } catch (error) {
    console.error("Registration error:", error);
    return { error: "Something went wrong" };
  }
}

const RESET_RATE_LIMIT_WINDOW_MS = 15 * 60 * 1000;
const RESET_RATE_LIMIT_MAX = 3;

export async function requestPasswordReset(
  _prevState: AuthState,
  formData: FormData
): Promise<AuthState> {
  const email = (formData.get("email") as string)?.trim().toLowerCase();

  if (!email) {
    return { error: "Email is required" };
  }

  try {
    // Always return success to avoid user enumeration
    const user = await prisma.user.findUnique({ where: { email } });

    if (user?.isActive) {
      // Per-address rate limit, like sign-in codes (E2 review): at most
      // RESET_RATE_LIMIT_MAX links per address per 15 minutes. Over it, nothing
      // is sent but the answer stays the same, so it reveals nothing.
      const since = new Date(Date.now() - RESET_RATE_LIMIT_WINDOW_MS);
      const recent = await prisma.passwordResetToken.count({ where: { email, createdAt: { gte: since } } });
      if (recent >= RESET_RATE_LIMIT_MAX) {
        console.warn("[auth] password reset rate limit reached, not sending");
        return { success: true };
      }
      // Earlier links stop working (expired now, kept for the count); old rows go.
      await prisma.passwordResetToken.deleteMany({ where: { email, createdAt: { lt: since } } });
      await prisma.passwordResetToken.updateMany({ where: { email, expiresAt: { gt: new Date() } }, data: { expiresAt: new Date() } });

      const expiresAt = new Date(Date.now() + 60 * 60 * 1000); // 1 hour
      const record = await prisma.passwordResetToken.create({
        data: { email, expiresAt },
      });

      const resetUrl = `${getAppUrl()}/reset-password?token=${record.token}`;

      // Team members: team email in the platform's name; a CLIENT user: its
      // project's agency, in that agency's brand (subject included, E2).
      // Asked for by the user: "requested" mail, not held by the 7-day notice.
      const context = await emailContextForUser(user.id, null, "requested");
      const brandName = (await emailBrandForUser(context))?.name ?? getPlatformBrand().name;
      await sendEmail({
        to: email,
        subject: `Reset your ${brandName} password`,
        react: React.createElement(PasswordResetEmail, { resetUrl, expiresInMinutes: 60, brandName }),
        context,
      });
    }

    return { success: true };
  } catch (error) {
    console.error("Password reset request error:", error);
    return { error: "Something went wrong. Please try again." };
  }
}

export async function resetPassword(
  _prevState: AuthState,
  formData: FormData
): Promise<AuthState> {
  const token = formData.get("token") as string;
  const password = formData.get("password") as string;
  const confirmPassword = formData.get("confirmPassword") as string;

  if (!token || !password || !confirmPassword) {
    return { error: "All fields are required" };
  }

  if (password.length < 6) {
    return { error: "Password must be at least 6 characters" };
  }

  if (password !== confirmPassword) {
    return { error: "Passwords do not match" };
  }

  try {
    const record = await prisma.passwordResetToken.findUnique({ where: { token } });

    if (!record) {
      return { error: "Invalid or expired reset link" };
    }

    if (record.expiresAt < new Date()) {
      await prisma.passwordResetToken.delete({ where: { token } });
      return { error: "This reset link has expired. Please request a new one." };
    }

    const hashedPassword = await hash(password, 12);

    await prisma.$transaction([
      prisma.user.update({
        where: { email: record.email },
        data: { password: hashedPassword },
      }),
      prisma.passwordResetToken.delete({ where: { token } }),
    ]);

    return { success: true };
  } catch (error) {
    console.error("Password reset error:", error);
    return { error: "Something went wrong. Please try again." };
  }
}

export async function loginUser(
  _prevState: AuthState,
  formData: FormData
): Promise<AuthState> {
  const email = formData.get("email") as string;
  const password = formData.get("password") as string;

  if (!email || !password) {
    return { error: "All fields are required" };
  }

  try {
    // Get the user's role before signing in
    const user = await prisma.user.findUnique({
      where: { email },
      select: { role: true },
    });

    await signIn("credentials", {
      email,
      password,
      redirect: false,
    });

    return { success: true, role: user?.role };
  } catch (error) {
    if (error instanceof AuthError) {
      switch (error.type) {
        case "CredentialsSignin":
          return { error: "Invalid credentials" };
        default:
          return { error: "Something went wrong" };
      }
    }
    return { error: "Invalid credentials" };
  }
}
