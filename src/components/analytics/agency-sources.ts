import type { SourceId } from "./source-registry";

/**
 * Sources the agency portal never shows. None: agencies are partners and see everything about
 * their own clients (Jom, 2026-12-05). What they never see is how other agencies are run.
 * The live LSA panel stays team-only (it reads any customer id), see SourceSectionRenderer.
 */
export const AGENCY_HIDDEN_SOURCES: ReadonlySet<SourceId> = new Set<SourceId>([]);
