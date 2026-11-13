import { normalizeBusinessName } from "./normalize";
import type { BridgeGridReport } from "./types";

export type MatchClient = { id: string; name: string; placeIds: string[] };
export type GridSuggestion = { clientAccountId: string; reason: "place_id" | "name" };

/**
 * Which client an SEO Utils grid report probably belongs to: its Google place id
 * against the client's GBP locations, else the business name before the report
 * name's first comma. Only a single, unambiguous match is suggested; the team
 * still confirms it on Tools → SEO Utils.
 */
export function suggestGridLink(report: BridgeGridReport, clients: MatchClient[]): GridSuggestion | null {
  if (report.placeId) {
    const byPlace = clients.filter((c) => c.placeIds.includes(report.placeId!));
    if (byPlace.length === 1) return { clientAccountId: byPlace[0].id, reason: "place_id" };
    if (byPlace.length > 1) return null;
  }
  const name = normalizeBusinessName(report.name.split(",")[0]);
  if (!name) return null;
  const byName = clients.filter((c) => normalizeBusinessName(c.name) === name);
  return byName.length === 1 ? { clientAccountId: byName[0].id, reason: "name" } : null;
}
