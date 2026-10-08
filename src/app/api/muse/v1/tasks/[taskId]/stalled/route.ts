import { withMuse } from "@/lib/muse/pipeline";
import { parseMuseBody } from "@/lib/muse/http";
import { stalledBodySchema } from "@/lib/muse/schemas";
import { markStalled } from "@/lib/muse/writes";

export const dynamic = "force-dynamic";

export const POST = withMuse<{ taskId: string }>("write", ({ ctx, params, body }) =>
  markStalled(ctx.projectId, params.taskId, parseMuseBody(stalledBodySchema, body))
);
