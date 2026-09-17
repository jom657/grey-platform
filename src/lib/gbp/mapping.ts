import prisma from "@/lib/prisma";
import type { GbpLocation } from "./types";

/** Normalize a business/location name for fuzzy comparison. */
function norm(s: string): string {
  return s
    .toLowerCase()
    .replace(/\b(llc|inc|co|company|services?|the)\b/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

export type ClientLite = { id: string; businessName: string };
export type Suggestion = { locationName: string; clientAccountId: string; confidence: number };

/**
 * Suggest a client for each location by normalized-name containment. Only
 * returns a suggestion when exactly one client matches confidently — same
 * conservative stance as the analytics auto-resolver.
 */
export function suggestLocationMatches(
  locations: Pick<GbpLocation, "name" | "title">[],
  clients: ClientLite[]
): Suggestion[] {
  const out: Suggestion[] = [];
  for (const loc of locations) {
    const lt = norm(loc.title ?? "");
    if (!lt) continue;
    const hits = clients.filter((c) => {
      const cn = norm(c.businessName);
      return cn.length > 2 && (lt.includes(cn) || cn.includes(lt));
    });
    if (hits.length === 1) out.push({ locationName: loc.name, clientAccountId: hits[0].id, confidence: 0.8 });
  }
  return out;
}

export async function listGbpLinks() {
  return prisma.gbpLocationLink.findMany({ orderBy: { title: "asc" } });
}

export async function linkGbpLocation(
  locationName: string,
  clientAccountId: string,
  title: string | null,
  address: string | null
) {
  return prisma.gbpLocationLink.upsert({
    where: { locationName },
    create: { locationName, clientAccountId, title, address },
    update: { clientAccountId, title, address },
  });
}

export async function unlinkGbpLocation(locationName: string) {
  await prisma.gbpLocationLink.deleteMany({ where: { locationName } });
}
