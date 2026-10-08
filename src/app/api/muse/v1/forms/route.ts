import { withMuse } from "@/lib/muse/pipeline";
import { readForms } from "@/lib/muse/reads";

export const dynamic = "force-dynamic";

export const GET = withMuse("read", ({ ctx }) => readForms(ctx.projectId));
