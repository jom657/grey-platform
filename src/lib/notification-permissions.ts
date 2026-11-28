import prisma from "@/lib/prisma";
import { Role } from "@prisma/client";

export type NotificationEvent =
  | "MENTIONED"
  | "TASK_ASSIGNED"
  | "PROJECT_ASSIGNED"
  | "TASK_CREATED"
  | "TASK_UPDATED"
  | "PROJECT_UPDATED"
  | "DEADLINE_APPROACHING"
  | "DEADLINE_OVERDUE"
  | "COMMENT_ADDED"
  | "SYSTEM_CHANGE"
  // Approvals: review-requested goes to CLIENT users; decision (approve /
  // changes-requested) goes to the board's creator + assignee, who are
  // pre-resolved by resolveDecisionRecipients — so every team role is allowed
  // here (the recipient list is already exact; no further role filtering).
  | "APPROVAL_REVIEW_REQUESTED"
  | "APPROVAL_DECISION";

type PermissionValue = boolean | "assigneeOnly" | "mentionedOnly" | "clientSafeOnly";

type PermissionMatrix = {
  [K in NotificationEvent]: {
    ADMIN: PermissionValue;
    MANAGER: PermissionValue;
    MEMBER: PermissionValue;
    CLIENT: PermissionValue;
  };
};

/**
 * Central permission matrix that determines who receives what notifications
 */
const PERMISSION_MATRIX: PermissionMatrix = {
  MENTIONED: {
    ADMIN: true,
    MANAGER: true,
    MEMBER: true,
    CLIENT: "clientSafeOnly",
  },
  TASK_ASSIGNED: {
    ADMIN: true,
    MANAGER: true,
    MEMBER: true,
    CLIENT: true,
  },
  PROJECT_ASSIGNED: {
    ADMIN: true,
    MANAGER: true,
    MEMBER: true,
    CLIENT: true,
  },
  TASK_CREATED: {
    ADMIN: true,
    MANAGER: true,
    MEMBER: false,
    CLIENT: false,
  },
  TASK_UPDATED: {
    ADMIN: true,
    MANAGER: true,
    MEMBER: "assigneeOnly",
    CLIENT: false,
  },
  PROJECT_UPDATED: {
    ADMIN: true,
    MANAGER: true,
    MEMBER: false,
    CLIENT: true,
  },
  DEADLINE_APPROACHING: {
    ADMIN: true,
    MANAGER: true,
    MEMBER: "assigneeOnly",
    CLIENT: false,
  },
  DEADLINE_OVERDUE: {
    ADMIN: true,
    MANAGER: true,
    MEMBER: "assigneeOnly",
    CLIENT: false,
  },
  COMMENT_ADDED: {
    ADMIN: false,
    MANAGER: false,
    MEMBER: "mentionedOnly",
    CLIENT: false,
  },
  SYSTEM_CHANGE: {
    ADMIN: true,
    MANAGER: false,
    MEMBER: false,
    CLIENT: false,
  },
  APPROVAL_REVIEW_REQUESTED: {
    ADMIN: false,
    MANAGER: false,
    MEMBER: false,
    CLIENT: true,
  },
  APPROVAL_DECISION: {
    ADMIN: true,
    MANAGER: true,
    MEMBER: true,
    CLIENT: false,
  },
};

export interface NotificationContext {
  isAssignee?: boolean | ((userId: string) => boolean);
  isMentioned?: boolean | ((userId: string) => boolean);
  isClientSafe?: boolean;
}

/**
 * Check if a user with a specific role can receive a notification event
 */
export function canReceiveNotification(
  event: NotificationEvent,
  userRole: Role,
  context?: NotificationContext,
  userId?: string
): boolean {
  // Roles missing from the matrix (AGENCY staff) receive no team notifications.
  const permission = (PERMISSION_MATRIX[event] as Partial<Record<Role, PermissionValue>> | undefined)?.[userRole];

  if (permission === undefined) {
    return false;
  }

  if (typeof permission === "boolean") {
    return permission;
  }

  // Handle conditional permissions
  switch (permission) {
    case "assigneeOnly": {
      if (!context?.isAssignee) return false;
      if (typeof context.isAssignee === "function" && userId) {
        return context.isAssignee(userId);
      }
      return context.isAssignee === true;
    }
    case "mentionedOnly": {
      if (!context?.isMentioned) return false;
      if (typeof context.isMentioned === "function" && userId) {
        return context.isMentioned(userId);
      }
      return context.isMentioned === true;
    }
    case "clientSafeOnly": {
      return context?.isClientSafe === true;
    }
    default:
      return false;
  }
}

/**
 * Filter a list of user IDs based on their roles and the notification event
 */
export async function filterRecipientsByRole(
  event: NotificationEvent,
  userIds: string[],
  context?: NotificationContext
): Promise<string[]> {
  if (userIds.length === 0) {
    return [];
  }

  // Get all users with their roles
  const users = await prisma.user.findMany({
    where: {
      id: { in: userIds },
      isActive: true,
    },
    select: {
      id: true,
      role: true,
    },
  });

  // Filter users based on their role and the permission matrix
  return users
    .filter((user) => canReceiveNotification(event, user.role, context, user.id))
    .map((user) => user.id);
}

/**
 * Get all managers and admins for a specific project
 */
export async function getManagersForProject(
  projectId: string
): Promise<{ id: string; role: Role; name: string | null; email: string }[]> {
  const project = await prisma.project.findUnique({
    where: { id: projectId },
    select: {
      members: {
        where: {
          role: { in: ["ADMIN", "MANAGER"] },
          isActive: true,
        },
        select: {
          id: true,
          role: true,
          name: true,
          email: true,
        },
      },
      owner: {
        select: {
          id: true,
          role: true,
          name: true,
          email: true,
        },
      },
    },
  });

  if (!project) {
    return [];
  }

  // Combine owner with managers/admins, ensuring no duplicates
  const managersMap = new Map<
    string,
    { id: string; role: Role; name: string | null; email: string }
  >();

  // Add owner if they're a manager or admin
  if (project.owner.role === "ADMIN" || project.owner.role === "MANAGER") {
    managersMap.set(project.owner.id, project.owner);
  }

  // Add project members who are managers or admins
  for (const member of project.members) {
    managersMap.set(member.id, member);
  }

  return Array.from(managersMap.values());
}

/**
 * Get all admins in the system
 */
export async function getAdmins(): Promise<
  { id: string; role: Role; name: string | null; email: string }[]
> {
  return prisma.user.findMany({
    where: {
      role: "ADMIN",
      isActive: true,
    },
    select: {
      id: true,
      role: true,
      name: true,
      email: true,
    },
  });
}

/**
 * Check if comment content is safe for clients (doesn't contain [INTERNAL] marker)
 */
export function isContentClientSafe(content: string): boolean {
  return !content.includes("[INTERNAL]");
}
