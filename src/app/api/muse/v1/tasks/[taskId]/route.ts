import { withMuse } from "@/lib/muse/pipeline";
import { getTask } from "@/lib/muse/reads";

export const dynamic = "force-dynamic";

export const GET = withMuse<{ taskId: string }>("read", ({ ctx, params }) => getTask(ctx.projectId, params.taskId));
