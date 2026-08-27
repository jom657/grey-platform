import prisma from "@/lib/prisma";

// ── Activity type constants ────────────────────────────────────────────────
export const ActivityTypes = {
  TASK_CREATED:            "TASK_CREATED",
  TASK_MOVED:              "TASK_MOVED",
  TASK_DELETED:            "TASK_DELETED",
  TASK_TITLE_UPDATED:      "TASK_TITLE_UPDATED",
  TASK_PRIORITY_UPDATED:   "TASK_PRIORITY_UPDATED",
  TASK_DUE_DATE_UPDATED:   "TASK_DUE_DATE_UPDATED",
  TASK_ASSIGNEE_UPDATED:   "TASK_ASSIGNEE_UPDATED",
  TASK_DESCRIPTION_UPDATED:"TASK_DESCRIPTION_UPDATED",
  SUBTASK_ADDED:           "SUBTASK_ADDED",
  SUBTASK_COMPLETED:       "SUBTASK_COMPLETED",
  SUBTASK_UNCOMPLETED:     "SUBTASK_UNCOMPLETED",
  COMMENT_ADDED:           "COMMENT_ADDED",
  ATTACHMENT_UPLOADED:     "ATTACHMENT_UPLOADED",
  ATTACHMENT_DELETED:      "ATTACHMENT_DELETED",
  MEMBER_ADDED:            "MEMBER_ADDED",
  BOARD_CREATED:           "BOARD_CREATED",
  CLIENT_REQUEST_SUBMITTED:"CLIENT_REQUEST_SUBMITTED",
  APPROVAL_BOARD_CREATED:  "APPROVAL_BOARD_CREATED",
  APPROVAL_SUBMITTED:      "APPROVAL_SUBMITTED",
  APPROVAL_DECIDED:        "APPROVAL_DECIDED",
  ONBOARDING_COMPLETED:    "ONBOARDING_COMPLETED",
  SERVICE_ADDED:           "SERVICE_ADDED",
  SERVICE_PROVISIONED:     "SERVICE_PROVISIONED",
} as const;

// ── Fire-and-forget logger ─────────────────────────────────────────────────
export function logActivity(params: {
  projectId: string;
  subprojectId?: string | null;
  taskId?: string | null;
  userId: string;
  type: string;
  metadata?: Record<string, unknown>;
}): void {
  prisma.activityLog
    .create({
      data: {
        projectId:    params.projectId,
        subprojectId: params.subprojectId ?? null,
        taskId:       params.taskId ?? null,
        userId:       params.userId,
        type:         params.type,
        metadata:     params.metadata ? JSON.stringify(params.metadata) : null,
      },
    })
    .catch(() => {
      // Never surfaces — activity logging must not break primary flows
    });
}
