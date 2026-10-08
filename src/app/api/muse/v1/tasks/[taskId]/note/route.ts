import { withMuse } from "@/lib/muse/pipeline";
import { parseMuseBody } from "@/lib/muse/http";
import { noteBodySchema } from "@/lib/muse/schemas";
import { addNote } from "@/lib/muse/writes";

export const dynamic = "force-dynamic";

export const POST = withMuse<{ taskId: string }>("write", ({ ctx, params, body }) =>
  addNote(ctx.projectId, params.taskId, parseMuseBody(noteBodySchema, body))
);
