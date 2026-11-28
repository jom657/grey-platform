import prisma from "@/lib/prisma";
import { getAgencyBrand } from "@/lib/platform/agency-brand";
import { sanitizeHouseName } from "@/lib/platform/report-text";

// Reads the portal reports need from platform-only models (MonthlyHighlight,
// Agency). Call only after the client was found through tenantDb.

const SECTION_ORDER = ["website", "search", "keywords", "gbp"] as const;
const SECTION_LABEL: Record<(typeof SECTION_ORDER)[number], string> = {
  website: "Website",
  search: "Search",
  keywords: "Keywords",
  gbp: "Google Business Profile",
};

export interface ReportHighlight {
  month: string;
  sections: { key: string; label: string; text: string }[];
}

export async function agencyBrandName(agencyId: string): Promise<string> {
  return (await getAgencyBrand(agencyId)).name;
}

/** The newest three APPROVED monthly highlights (team edits win over the draft). */
export async function approvedHighlights(magnetClientId: number, brandName: string): Promise<ReportHighlight[]> {
  const rows = await prisma.monthlyHighlight.findMany({
    where: { magnetClientId, status: "APPROVED" },
    orderBy: { month: "desc" },
    take: 3,
    select: { month: true, paragraphs: true, edited: true },
  });
  return rows
    .map((r) => {
      const draft = (r.paragraphs ?? {}) as Record<string, unknown>;
      const edits = (r.edited ?? {}) as Record<string, unknown>;
      const sections = SECTION_ORDER.flatMap((key) => {
        const raw = typeof edits[key] === "string" ? edits[key] : draft[key];
        const text = typeof raw === "string" ? raw.trim() : "";
        return text ? [{ key, label: SECTION_LABEL[key], text: sanitizeHouseName(text, brandName) }] : [];
      });
      return { month: r.month, sections };
    })
    .filter((h) => h.sections.length > 0);
}
