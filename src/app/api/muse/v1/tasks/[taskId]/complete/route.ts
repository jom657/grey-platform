import { withMuse } from "@/lib/muse/pipeline";
import { parseMuseBody } from "@/lib/muse/http";
import { completeBodySchema } from "@/lib/muse/schemas";
import { completeTask } from "@/lib/muse/writes";

export const dynamic = "force-dynamic";

export const POST = withMuse<{ taskId: string }>("write", ({ ctx, params, body }) =>
  completeTask(ctx.projectId, params.taskId, parseMuseBody(completeBodySchema, body))
);
