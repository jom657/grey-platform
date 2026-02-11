"use server";

import { hash } from "bcryptjs";
import { signIn } from "@/lib/auth";
import prisma from "@/lib/prisma";
import { AuthError } from "next-auth";
import { Role } from "@prisma/client";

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

  try {
    const existingUser = await prisma.user.findUnique({
      where: { email },
    });

    if (existingUser) {
      return { error: "User already exists" };
    }

    let role: Role = "MEMBER";
    let invitationId: string | null = null;

    // If invitation token provided, verify and get role
    if (invitationToken) {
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

      role = invitation.role;
      invitationId = invitation.id;
    }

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
