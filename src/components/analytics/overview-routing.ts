// Which source the analytics page shows. Source tabs exist only for one client: without a client
// the page is the all-clients Overview (Jom, 2026-12-05: "Drop them").
import type { SourceId } from "./source-registry";
import { AGENCY_HIDDEN_SOURCES } from "./agency-sources";

export function resolveSource(requested: SourceId, opts: { clientId: string | null; agency: boolean }): SourceId {
  if (opts.clientId == null) return "overview";
  if (opts.agency && AGENCY_HIDDEN_SOURCES.has(requested)) return "overview";
  return requested;
}

export function showTabs(clientId: string | null): boolean {
  return clientId != null;
}
