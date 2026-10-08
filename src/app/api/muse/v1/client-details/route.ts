import { withMuse } from "@/lib/muse/pipeline";
import { readClientDetails } from "@/lib/muse/reads";

export const dynamic = "force-dynamic";

export const GET = withMuse("read", ({ ctx }) => readClientDetails(ctx.projectId));
