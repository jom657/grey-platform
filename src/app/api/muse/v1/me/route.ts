import { withMuse } from "@/lib/muse/pipeline";
import { readMe } from "@/lib/muse/reads";

export const dynamic = "force-dynamic";

export const GET = withMuse("read", ({ ctx }) => readMe(ctx.projectId));
