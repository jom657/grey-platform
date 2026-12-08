// The set-up form's Business Profile picker for the team: the client's linked locations, with
// place ids when Google answers (the picker still works without them).
import prisma from "@/lib/prisma";
import { getClientGbpLocations } from "@/lib/gbp/linkage";

export type GbpPick = { name: string; title: string; address: string | null; placeId: string | null };

export async function teamGbpPicks(clientAccountId: string): Promise<GbpPick[]> {
  const links = await prisma.gbpLocationLink.findMany({
    where: { clientAccountId },
    select: { locationName: true, title: true, address: true },
    orderBy: { createdAt: "asc" },
  });
  const placeIds = new Map<string, string | null>();
  if (links.length) {
    try {
      for (const loc of await getClientGbpLocations(clientAccountId)) placeIds.set(loc.name, loc.placeId ?? null);
    } catch {
      // The picker still works without place ids.
    }
  }
  return links.map((l) => ({
    name: l.locationName,
    title: l.title ?? l.locationName,
    address: l.address,
    placeId: placeIds.get(l.locationName) ?? null,
  }));
}
