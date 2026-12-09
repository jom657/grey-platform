// The calls the fix panel makes, so the same panel serves Tools → SEO Fixes (the team actions below)
// and the agency portal's SEO Fixes page (src/components/tool-pages/seo-fixes). Same pattern as
// BlogPostActions in src/components/tools/content/content-actions.ts.
import type { SeoSkipReason } from "@prisma/client";
import { getSeoFix, markSeoFixDone, regenerateSeoFix, reopenSeoFix, skipSeoFix, type FixDetail } from "@/actions/seo-fixes";

type Result = { ok: boolean; message: string };

/** Where the panel runs: "team" shows team-only parts (Regenerate, the refresh downloads). */
export type SeoFixHost = "team" | "portal";

export type SeoFixActions = {
  load: (id: string) => Promise<FixDetail | null>;
  markDone: (id: string) => Promise<Result>;
  skip: (id: string, reason: SeoSkipReason, note?: string) => Promise<Result>;
  reopen: (id: string) => Promise<Result>;
  /** Redraft an open fix (team only). */
  regenerate?: (id: string, note?: string) => Promise<Result>;
};

export const teamSeoFixActions: SeoFixActions = {
  load: getSeoFix,
  markDone: markSeoFixDone,
  skip: skipSeoFix,
  reopen: reopenSeoFix,
  regenerate: regenerateSeoFix,
};
