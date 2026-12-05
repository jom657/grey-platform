import type { SourceId } from "./source-registry";

/** Sources the agency portal never shows: live or paid-on-demand panels, HighLevel, team-only presence. */
export const AGENCY_HIDDEN_SOURCES: ReadonlySet<SourceId> = new Set<SourceId>([
  "bing",
  "ghl",
  "local",
  "siteHealth",
  "llmVisibility",
  "rankTracker",
  "backlinks",
]);
