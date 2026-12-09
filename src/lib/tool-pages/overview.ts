// The team's cross-agency tool overview (spec §6.5): one row per agency that has the tool's feature
// on, with the same counts the portal page shows (each tool's own `*Counts` reader, one grouped
// query per count), problems first, then most to review, then name. Agencies with the tool off fold
// into a number. The switcher scope (display only) limits it to one agency. Team pages only: this
// reads every agency through the unscoped client and must never be imported by portal code.
import prisma from "@/lib/prisma";
import type { AgencyScope } from "@/lib/dashboard/pulse";
import { RUN_NOW_TOOL_FEATURE } from "@/lib/agencies/constants";
import { gbpCounts } from "./gbp";
import { lsaCounts } from "./lsa";
import { contentCounts } from "./content";
import { seoFixesCounts } from "./seo-fixes";
import { mapGridsCounts } from "./map-grids";
import type { ToolCounts, ToolKey } from "./types";

export { isOverviewTool } from "./types";

export type OverviewRow = ToolCounts & { name: string };
export type ToolOverviewData = { rows: OverviewRow[]; off: number };

const READERS: Record<ToolKey, (agencyIds: string[] | "all") => Promise<ToolCounts[]>> = {
  gbp: gbpCounts,
  lsa: lsaCounts,
  content: contentCounts,
  "seo-fixes": seoFixesCounts,
  "map-grids": mapGridsCounts,
};

export function sortOverviewRows(rows: OverviewRow[]): OverviewRow[] {
  return [...rows].sort(
    (a, b) =>
      Number(b.problem > 0) - Number(a.problem > 0) ||
      b.review - a.review ||
      a.name.localeCompare(b.name),
  );
}

export async function loadToolOverview(tool: ToolKey, scope: AgencyScope): Promise<ToolOverviewData> {
  const feature = RUN_NOW_TOOL_FEATURE[tool];
  const agencies = await prisma.agency.findMany({
    where: scope ? { id: scope } : {},
    select: { id: true, name: true, features: true },
  });
  const on = agencies.filter((a) => a.features.includes(feature));
  const off = agencies.length - on.length;
  if (on.length === 0) return { rows: [], off };

  const names = new Map(on.map((a) => [a.id, a.name]));
  const counts = await READERS[tool](scope ? [scope] : "all");
  const rows = counts.flatMap((c) => {
    const name = names.get(c.agencyId);
    return name === undefined ? [] : [{ ...c, name }];
  });
  return { rows: sortOverviewRows(rows), off };
}
