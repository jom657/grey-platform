"use server";

import { Role } from "@prisma/client";
import { revalidatePath } from "next/cache";
import { auth } from "@/lib/auth";
import prisma from "@/lib/prisma";
import { sendEmail, getAppUrl, TEAM_EMAIL } from "@/lib/email";
import { UserInvitationEmail } from "@/lib/email-templates";
import { getPlatformBrand } from "@/lib/platform/brand";
import { OutboundBlockedError } from "@/lib/platform/outbound";
import { groupProjectsByAgency, sendClientWelcomeEmail } from "@/lib/onboarding/client-invite-email";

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

// Sends one team invitation email (CLIENT users get no invitation). Returns null
// when it went out, else the reason: sendEmail reports most failures in its
// result and throws only when safe mode refuses the address.
async function emailTeamInvitation(
  invitation: { email: string; name?: string | null; role: Role; token: string },
  inviterName: string | null,
  subject: string
): Promise<string | null> {
  try {
    const result = await sendEmail({
      to: invitation.email,
      subject,
      react: UserInvitationEmail({
        recipientName: invitation.name || undefined,
        recipientEmail: invitation.email,
        inviterName: inviterName || "An administrator",
        role: invitation.role,
        acceptUrl: `${getAppUrl()}/register?token=${invitation.token}`,
        expiresInDays: INVITATION_EXPIRY_DAYS,
      }),
      context: TEAM_EMAIL,
    });
    return result.success ? null : `Invitation not sent: ${result.error || "the email failed"}`;
  } catch (error) {
    console.error("Failed to email invitation:", error);
    return error instanceof OutboundBlockedError
      ? "Invitation not sent: email sending is off for this address (safe mode)"
      : "Invitation not sent: the email failed";
  }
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

    const emailError = await emailTeamInvitation(
      { email: data.email, name: data.name, role: data.role, token: invitation.token },
      currentUser.name,
      `You've been invited to join ${getPlatformBrand().name}`
    );
    if (emailError) {
      // Nobody got the link: remove the invitation, or the pending check above
      // refuses a retry until it expires.
      try {
        await prisma.invitation.delete({ where: { id: invitation.id } });
      } catch (error) {
        console.error("Failed to remove unsent invitation:", error);
        return { success: false, error: `${emailError}. Cancel it under Pending Invitations before trying again` };
      }
      return { success: false, error: emailError };
    }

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

// One-step client onboarding: create (or reuse) a CLIENT account, link it to the
// selected projects, and send a single welcome email with the portal sign-in link.
// ADMIN only. Decoupled from addProjectClient so the welcome email fires exactly
// once and lists every linked project.
export async function inviteClient(data: {
  email: string;
  name?: string;
  projectIds: string[];
}): Promise<SendInvitationResult> {
  const session = await auth();
  if (!session?.user?.id) {
    return { success: false, error: "Not authenticated" };
  }

  const currentUser = await prisma.user.findUnique({
    where: { id: session.user.id },
    select: { role: true },
  });
  if (!currentUser || currentUser.role !== "ADMIN") {
    return { success: false, error: "Only admins can invite clients" };
  }

  const email = data.email.trim().toLowerCase();
  if (!email) {
    return { success: false, error: "Email is required" };
  }
  if (!data.projectIds || data.projectIds.length === 0) {
    return { success: false, error: "Select at least one project to link" };
  }

  // Resolve target projects up front so we can both validate the ids and build
  // the email label from real names.
  const projects = await prisma.project.findMany({
    where: { id: { in: data.projectIds } },
    select: { id: true, name: true, agencyId: true },
    orderBy: [{ name: "asc" }, { id: "asc" }],
  });
  if (projects.length === 0) {
    return { success: false, error: "No matching projects found" };
  }

  try {
    // Resolve the user: create a fresh CLIENT, reuse an existing CLIENT, or
    // reject an existing non-CLIENT account.
    const existing = await prisma.user.findUnique({
      where: { email },
      select: { id: true, role: true, isActive: true },
    });

    let userId: string;
    if (!existing) {
      const created = await prisma.user.create({
        data: {
          email,
          name: data.name?.trim() || null,
          password: null,
          role: "CLIENT",
          isActive: true,
        },
        select: { id: true },
      });
      userId = created.id;
    } else if (existing.role === "CLIENT") {
      userId = existing.id;
      if (!existing.isActive) {
        await prisma.user.update({
          where: { id: existing.id },
          data: { isActive: true },
        });
      }
    } else {
      return {
        success: false,
        error: "A non-client account already uses this email",
      };
    }

    // Link the client to every selected project in one pass.
    await Promise.all(
      projects.map((p) =>
        prisma.project.update({
          where: { id: p.id },
          data: { clientUsers: { connect: { id: userId } } },
        })
      )
    );

    // One welcome email per agency (E2): each lists that agency's projects and
    // goes in that agency's name, so projects of two agencies never share a
    // sender or a brand.
    const client = await prisma.user.findUnique({
      where: { id: userId },
      select: { email: true, name: true },
    });
    if (client?.email) {
      for (const group of groupProjectsByAgency(projects)) {
        try {
          await sendClientWelcomeEmail({
            email: client.email,
            name: client.name,
            projectNames: group.map((p) => p.name),
            // A team member clicked invite: "requested" mail (not held by the notice).
            context: { projectId: group[0].id, kind: "requested" },
          });
        } catch (err) {
          // Don't fail the invite if the email bounces — the account + links are
          // already committed and the admin can re-send.
          console.error("[inviteClient] welcome email failed:", err);
        }
      }
    }

    revalidatePath("/admin/users");
    for (const p of projects) {
      revalidatePath(`/projects/${p.id}`);
    }
    revalidatePath("/projects");

    return { success: true };
  } catch (error) {
    console.error("Failed to invite client:", error);
    return { success: false, error: "Failed to invite client" };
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

    const emailError = await emailTeamInvitation(
      invitation,
      currentUser.name,
      `Reminder: You've been invited to join ${getPlatformBrand().name}`
    );
    if (emailError) {
      return { success: false, error: emailError };
    }

    // Extend expiration
    const expiresAt = new Date();
    expiresAt.setDate(expiresAt.getDate() + INVITATION_EXPIRY_DAYS);

    await prisma.invitation.update({
      where: { id: invitationId },
      data: { expiresAt },
    });

    return { success: true };
  } catch (error) {
    console.error("Failed to resend invitation:", error);
    return { success: false, error: "Failed to resend invitation" };
  }
}
