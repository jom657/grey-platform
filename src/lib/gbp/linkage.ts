import prisma from "@/lib/prisma";
import { ClientLoginError } from "@/lib/platform/client-login";
import { clientExternalIds, externalIdsByClient, type ClientIds } from "@/lib/platform/data-source-ids";
import { listClientLocations, listLocations } from "./api";
import type { GbpLocation } from "./types";

/**
 * GBP linkage. A client's GBP ids in ClientDataSourceId (service GOOGLE_GBP; the
 * client edit form and the backfill write them there) are the single source of
 * truth for "which GBP locations a client owns". Every consumer — the overview
 * funnel, the client rows, review sync — resolves through here so there is
 * exactly one linkage system. The old ClientAccount.gbpLocationIds column is
 * not read.
 */

/** The location-id segment of a resource name (accounts/{a}/locations/{id}). */
function locId(resourceName: string): string {
  const m = resourceName.match(/locations\/([^/]+)/);
  return m ? m[1] : resourceName.trim();
}

/**
 * Does a pasted token identify this location? Tolerant of what an admin might
 * paste: the bare location id, `locations/{id}`, or the full resource name.
 */
export function idMatchesLocation(token: string, loc: GbpLocation): boolean {
  const t = token.trim();
  if (!t) return false;
  if (loc.name === t) return true;
  return locId(loc.name) === locId(t);
}

export type GbpLinkage = {
  /** Every GBP location in the connected Google account. */
  locations: GbpLocation[];
  /** resourceName -> owning clientAccountId (first client wins on conflict). */
  ownerByLocation: Map<string, string>;
  /** clientAccountId -> resource names it owns that exist in the account. */
  locationsByClient: Map<string, string[]>;
  /** resourceName -> the agency whose login found it; null for ours. */
  agencyByLocation: Map<string, string | null>;
};

/**
 * Resolve the full linkage graph from the live GBP locations + every client's
 * GBP ids. One `listLocations()` call; buckets each location once.
 */
export async function resolveGbpLinkage(): Promise<GbpLinkage> {
  const [houseLocations, houseClients, agencies, greyAgencies] = await Promise.all([
    listLocations(),
    externalIdsByClient("GOOGLE_GBP", { agency: { kind: "HOUSE" } }),
    prisma.agency.findMany({
      where: {
        kind: "WHITE_LABEL",
        features: { has: "tool:gbp" },
        connections: { some: { service: "GOOGLE_GBP", status: "CONNECTED" } },
      },
      select: { id: true },
    }),
    // No GBP login of their own → they run on the platform grey account.
    prisma.agency.findMany({
      where: {
        kind: "WHITE_LABEL",
        features: { has: "tool:gbp" },
        connections: { none: { service: "GOOGLE_GBP" } },
      },
      select: { id: true },
    }),
  ]);

  const result: GbpLinkage = {
    locations: [],
    ownerByLocation: new Map(),
    locationsByClient: new Map(),
    agencyByLocation: new Map(),
  };
  // Each login's locations only match that agency's clients.
  addToLinkage(result, null, houseLocations, houseClients);
  for (const { id } of agencies) {
    try {
      const [locations, clients] = await Promise.all([
        listLocations(false, id),
        externalIdsByClient("GOOGLE_GBP", { agencyId: id }),
      ]);
      addToLinkage(result, id, locations, clients);
    } catch (err) {
      console.error(`[gbp] agency ${id} locations failed:`, err instanceof Error ? err.message : "error");
    }
  }
  await addGreyAgencies(result, greyAgencies.map((a) => a.id));
  return result;
}

/**
 * Agencies on the grey account all share one Google account, so it is listed
 * once and each location goes to the agency whose client pasted its id. A
 * location no agency's client claims is left out: it belongs to nobody we know.
 */
async function addGreyAgencies(into: GbpLinkage, agencyIds: string[]): Promise<void> {
  if (agencyIds.length === 0) return;
  let shared: GbpLocation[];
  try {
    shared = await listLocations(false, agencyIds[0]);
  } catch (err) {
    console.error("[gbp] platform account locations failed:", err instanceof Error ? err.message : "error");
    return;
  }
  for (const id of agencyIds) {
    try {
      const clients = await externalIdsByClient("GOOGLE_GBP", { agencyId: id });
      const tokens = clients.flatMap((c) => c.ids);
      const claimed = shared.filter((loc) => tokens.some((t) => idMatchesLocation(t, loc)));
      addToLinkage(into, id, claimed, clients);
    } catch (err) {
      console.error(`[gbp] agency ${id} clients failed:`, err instanceof Error ? err.message : "error");
    }
  }
}

function addToLinkage(
  into: GbpLinkage,
  agencyId: string | null,
  locations: GbpLocation[],
  clients: ClientIds[]
): void {
  for (const loc of locations) {
    if (into.agencyByLocation.has(loc.name)) continue;
    into.locations.push(loc);
    into.agencyByLocation.set(loc.name, agencyId);
  }
  for (const c of clients) {
    const tokens = c.ids;
    if (tokens.length === 0) continue;
    const owned: string[] = [];
    for (const loc of locations) {
      if (tokens.some((t) => idMatchesLocation(t, loc))) {
        if (!into.ownerByLocation.has(loc.name)) into.ownerByLocation.set(loc.name, c.clientAccountId);
        owned.push(loc.name);
      }
    }
    if (owned.length) into.locationsByClient.set(c.clientAccountId, owned);
  }
}

/**
 * The resource names one client owns (matched against the live account). Used
 * by review sync, which needs the full `accounts/{a}/locations/{id}` names.
 */
export async function getClientGbpLocationNames(clientAccountId: string): Promise<string[]> {
  return (await getClientGbpLocations(clientAccountId)).map((l) => l.name);
}

/**
 * The resolved GBP locations (title + address) one client owns. Every GBP path
 * resolves through here: the client's ids from ClientDataSourceId, matched
 * against what its resolved login (resolveClientLogin: its own → its agency's →
 * grey) can see. Without `tool:gbp` or a usable login it gets none, and its
 * reviews, posts and photos simply don't run.
 */
export async function getClientGbpLocations(clientAccountId: string): Promise<GbpLocation[]> {
  const tokens = await clientExternalIds(clientAccountId, "GOOGLE_GBP");
  if (tokens.length === 0) return [];
  let locations: GbpLocation[];
  try {
    locations = await listClientLocations(clientAccountId);
  } catch (err) {
    if (err instanceof ClientLoginError) return [];
    throw err;
  }
  return locations.filter((loc) => tokens.some((t) => idMatchesLocation(t, loc)));
}
