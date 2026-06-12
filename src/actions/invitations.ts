"use server";

import { Role } from "@prisma/client";
import { revalidatePath } from "next/cache";
import { auth } from "@/lib/auth";
import prisma from "@/lib/prisma";
import { sendEmail, getAppUrl } from "@/lib/email";
import { UserInvitationEmail } from "@/lib/email-templates";

const INVITATION_EXPIRY_DAYS = 7;

interface SendInvitationResult {
  success: boolean;
  error?: string;
}

interface VerifyInvitationResult {
  valid: boolean;
  invitation?: {
    id: string;
    email: string;
    name: string | null;
    role: Role;
    expiresAt: Date;
    creatorName: string | null;
  };
  error?: string;
}

export async function sendInvitation(data: {
  email: string;
  name?: string;
  role: Role;
}): Promise<SendInvitationResult> {
  const session = await auth();

  if (!session?.user?.id) {
    return { success: false, error: "Not authenticated" };
  }

  // Check if user is admin
  const currentUser = await prisma.user.findUnique({
    where: { id: session.user.id },
    select: { role: true, name: true },
  });

  if (!currentUser || currentUser.role !== "ADMIN") {
    return { success: false, error: "Only admins can send invitations" };
  }

  // Check if user already exists
  const existingUser = await prisma.user.findUnique({
    where: { email: data.email },
  });

  if (existingUser) {
    return { success: false, error: "A user with this email already exists" };
  }

  // CLIENT users authenticate via magic-link — there's no accept/register
  // step. Create the account immediately so admins can link it to a project
  // right away instead of waiting for the client to act on an email. The
  // welcome email still fires on first project link (see addProjectClient).
  if (data.role === "CLIENT") {
    try {
      await prisma.user.create({
        data: {
          email: data.email,
          name: data.name || null,
          password: null,
          role: "CLIENT",
          isActive: true,
        },
      });
      revalidatePath("/admin/users");
      return { success: true };
    } catch (error) {
      console.error("Failed to create client user:", error);
      return { success: false, error: "Failed to create client" };
    }
  }

  // Check for pending invitation
  const existingInvitation = await prisma.invitation.findFirst({
    where: {
      email: data.email,
      usedAt: null,
      expiresAt: { gt: new Date() },
    },
  });

  if (existingInvitation) {
    return { success: false, error: "An invitation has already been sent to this email" };
  }

  try {
    // Create invitation
    const expiresAt = new Date();
    expiresAt.setDate(expiresAt.getDate() + INVITATION_EXPIRY_DAYS);

    const invitation = await prisma.invitation.create({
      data: {
        email: data.email,
        name: data.name || null,
        role: data.role,
        expiresAt,
        createdBy: session.user.id,
      },
    });

    // Send invitation email
    const acceptUrl = `${getAppUrl()}/register?token=${invitation.token}`;

    await sendEmail({
      to: data.email,
      subject: `You've been invited to join MagnetOS`,
      react: UserInvitationEmail({
        recipientName: data.name,
        recipientEmail: data.email,
        inviterName: currentUser.name || "An administrator",
        role: data.role,
        acceptUrl,
        expiresInDays: INVITATION_EXPIRY_DAYS,
      }),
    });

    return { success: true };
  } catch (error) {
    console.error("Failed to send invitation:", error);
    return { success: false, error: "Failed to send invitation" };
  }
}

export async function verifyInvitation(token: string): Promise<VerifyInvitationResult> {
  if (!token) {
    return { valid: false, error: "No invitation token provided" };
  }

  try {
    const invitation = await prisma.invitation.findUnique({
      where: { token },
      include: {
        creator: {
          select: { name: true },
        },
      },
    });

    if (!invitation) {
      return { valid: false, error: "Invalid invitation" };
    }

    if (invitation.usedAt) {
      return { valid: false, error: "This invitation has already been used" };
    }

    if (invitation.expiresAt < new Date()) {
      return { valid: false, error: "This invitation has expired" };
    }

    // Check if user already exists with this email
    const existingUser = await prisma.user.findUnique({
      where: { email: invitation.email },
    });

    if (existingUser) {
      return { valid: false, error: "An account with this email already exists" };
    }

    return {
      valid: true,
      invitation: {
        id: invitation.id,
        email: invitation.email,
        name: invitation.name,
        role: invitation.role,
        expiresAt: invitation.expiresAt,
        creatorName: invitation.creator.name,
      },
    };
  } catch (error) {
    console.error("Failed to verify invitation:", error);
    return { valid: false, error: "Failed to verify invitation" };
  }
}

export async function useInvitation(token: string, userId: string): Promise<{ success: boolean; error?: string }> {
  try {
    await prisma.invitation.update({
      where: { token },
      data: { usedAt: new Date() },
    });

    return { success: true };
  } catch (error) {
    console.error("Failed to mark invitation as used:", error);
    return { success: false, error: "Failed to process invitation" };
  }
}

export async function getPendingInvitations(): Promise<{
  invitations: Array<{
    id: string;
    email: string;
    name: string | null;
    role: Role;
    expiresAt: Date;
    createdAt: Date;
  }>;
  error?: string;
}> {
  const session = await auth();

  if (!session?.user?.id) {
    return { invitations: [], error: "Not authenticated" };
  }

  const currentUser = await prisma.user.findUnique({
    where: { id: session.user.id },
    select: { role: true },
  });

  if (!currentUser || currentUser.role !== "ADMIN") {
    return { invitations: [], error: "Only admins can view invitations" };
  }

  try {
    const invitations = await prisma.invitation.findMany({
      where: {
        usedAt: null,
        expiresAt: { gt: new Date() },
      },
      orderBy: { createdAt: "desc" },
      select: {
        id: true,
        email: true,
        name: true,
        role: true,
        expiresAt: true,
        createdAt: true,
      },
    });

    return { invitations };
  } catch (error) {
    console.error("Failed to fetch invitations:", error);
    return { invitations: [], error: "Failed to fetch invitations" };
  }
}

export async function revokeInvitation(invitationId: string): Promise<{ success: boolean; error?: string }> {
  const session = await auth();

  if (!session?.user?.id) {
    return { success: false, error: "Not authenticated" };
  }

  const currentUser = await prisma.user.findUnique({
    where: { id: session.user.id },
    select: { role: true },
  });

  if (!currentUser || currentUser.role !== "ADMIN") {
    return { success: false, error: "Only admins can revoke invitations" };
  }

  try {
    await prisma.invitation.delete({
      where: { id: invitationId },
    });

    return { success: true };
  } catch (error) {
    console.error("Failed to revoke invitation:", error);
    return { success: false, error: "Failed to revoke invitation" };
  }
}

export async function resendInvitation(invitationId: string): Promise<{ success: boolean; error?: string }> {
  const session = await auth();

  if (!session?.user?.id) {
    return { success: false, error: "Not authenticated" };
  }

  const currentUser = await prisma.user.findUnique({
    where: { id: session.user.id },
    select: { role: true, name: true },
  });

  if (!currentUser || currentUser.role !== "ADMIN") {
    return { success: false, error: "Only admins can resend invitations" };
  }

  try {
    const invitation = await prisma.invitation.findUnique({
      where: { id: invitationId },
    });

    if (!invitation) {
      return { success: false, error: "Invitation not found" };
    }

    if (invitation.usedAt) {
      return { success: false, error: "This invitation has already been used" };
    }

    // Extend expiration
    const expiresAt = new Date();
    expiresAt.setDate(expiresAt.getDate() + INVITATION_EXPIRY_DAYS);

    await prisma.invitation.update({
      where: { id: invitationId },
      data: { expiresAt },
    });

    // Resend email
    const acceptUrl = `${getAppUrl()}/register?token=${invitation.token}`;

    await sendEmail({
      to: invitation.email,
      subject: `Reminder: You've been invited to join MagnetOS`,
      react: UserInvitationEmail({
        recipientName: invitation.name || undefined,
        recipientEmail: invitation.email,
        inviterName: currentUser.name || "An administrator",
        role: invitation.role,
        acceptUrl,
        expiresInDays: INVITATION_EXPIRY_DAYS,
      }),
    });

    return { success: true };
  } catch (error) {
    console.error("Failed to resend invitation:", error);
    return { success: false, error: "Failed to resend invitation" };
  }
}
