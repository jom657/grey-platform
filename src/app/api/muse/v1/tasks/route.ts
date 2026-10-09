import { withMuse } from "@/lib/muse/pipeline";
import { listTasks, parseListTasksQuery } from "@/lib/muse/reads";

export const dynamic = "force-dynamic";

export const GET = withMuse("read", ({ ctx, req }) => listTasks(ctx.projectId, parseListTasksQuery(new URL(req.url))));
