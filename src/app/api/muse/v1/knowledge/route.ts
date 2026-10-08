import { withMuse } from "@/lib/muse/pipeline";
import { readKnowledge } from "@/lib/muse/reads";

export const dynamic = "force-dynamic";

export const GET = withMuse("read", ({ ctx }) => readKnowledge(ctx.projectId));
