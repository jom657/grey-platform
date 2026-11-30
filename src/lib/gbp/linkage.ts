import prisma from "@/lib/prisma";
import { AgencyConnectionError } from "@/lib/agencies/connections";
import { PlatformConnectionError } from "@/lib/platform/connections";
import { listLocations } from "./api";
import type { GbpLocation } from "./types";

/**
 * Field-driven GBP linkage. The `ClientAccount.gbpLocationIds` column (a
 * comma-separated list the admin fills on the Clients page) is the single
 * source of truth for "which GBP locations a client owns". Every consumer —
 * the overview funnel, the client rows, review sync — resolves through here so
 * there is exactly one linkage system.
 */

/** Split a comma-separated id field into unique, trimmed tokens. */
export function parseGbpIds(raw: string | null | undefined): string[] {
  if (!raw) return [];
  return [...new Set(raw.split(",").map((s) => s.trim()).filter(Boolean))];
}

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
 * pasted id field. One `listLocations()` call; buckets each location once.
 */
export async function resolveGbpLinkage(): Promise<GbpLinkage> {
  const [houseLocations, houseClients, agencies, greyAgencies] = await Promise.all([
    listLocations(),
    prisma.clientAccount.findMany({
      where: { gbpLocationIds: { not: null }, agency: { kind: "HOUSE" } },
      select: { id: true, gbpLocationIds: true },
    }),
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
        prisma.clientAccount.findMany({
          where: { gbpLocationIds: { not: null }, agencyId: id },
          select: { id: true, gbpLocationIds: true },
        }),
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
      const clients = await prisma.clientAccount.findMany({
        where: { gbpLocationIds: { not: null }, agencyId: id },
        select: { id: true, gbpLocationIds: true },
      });
      const tokens = clients.flatMap((c) => parseGbpIds(c.gbpLocationIds));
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
  clients: { id: string; gbpLocationIds: string | null }[]
): void {
  for (const loc of locations) {
    if (into.agencyByLocation.has(loc.name)) continue;
    into.locations.push(loc);
    into.agencyByLocation.set(loc.name, agencyId);
  }
  for (const c of clients) {
    const tokens = parseGbpIds(c.gbpLocationIds);
    if (tokens.length === 0) continue;
    const owned: string[] = [];
    for (const loc of locations) {
      if (tokens.some((t) => idMatchesLocation(t, loc))) {
        if (!into.ownerByLocation.has(loc.name)) into.ownerByLocation.set(loc.name, c.id);
        owned.push(loc.name);
      }
    }
    if (owned.length) into.locationsByClient.set(c.id, owned);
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
 * resolves through here, so a white-label client without the feature or a working
 * agency login gets none, and its reviews, posts and photos simply don't run.
 */
export async function getClientGbpLocations(clientAccountId: string): Promise<GbpLocation[]> {
  const client = await prisma.clientAccount.findUnique({
    where: { id: clientAccountId },
    select: { gbpLocationIds: true, agency: { select: { id: true, kind: true, features: true } } },
  });
  const whiteLabel = client?.agency?.kind === "WHITE_LABEL" ? client.agency : null;
  if (whiteLabel && !whiteLabel.features.includes("tool:gbp")) return [];
  const tokens = parseGbpIds(client?.gbpLocationIds);
  if (tokens.length === 0) return [];
  let locations: GbpLocation[];
  if (whiteLabel) {
    try {
      locations = await listLocations(false, whiteLabel.id);
    } catch (err) {
      if (err instanceof AgencyConnectionError || err instanceof PlatformConnectionError) return [];
      throw err;
    }
  } else {
    locations = await listLocations();
  }
  return locations.filter((loc) => tokens.some((t) => idMatchesLocation(t, loc)));
}
