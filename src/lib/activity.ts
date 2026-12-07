import prisma from "@/lib/prisma";

import { ActivityTypes } from "@/lib/activity-types";

export { ActivityTypes };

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
