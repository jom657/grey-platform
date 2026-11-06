import prisma from "@/lib/prisma";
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
};

/**
 * Resolve the full linkage graph from the live GBP locations + every client's
 * pasted id field. One `listLocations()` call; buckets each location once.
 */
export async function resolveGbpLinkage(): Promise<GbpLinkage> {
  const [locations, clients] = await Promise.all([
    listLocations(),
    prisma.clientAccount.findMany({
      // White-label clients stay out until GBP can use the agency's own login.
      where: { gbpLocationIds: { not: null }, agency: { kind: "HOUSE" } },
      select: { id: true, gbpLocationIds: true },
    }),
  ]);

  const ownerByLocation = new Map<string, string>();
  const locationsByClient = new Map<string, string[]>();

  for (const c of clients) {
    const tokens = parseGbpIds(c.gbpLocationIds);
    if (tokens.length === 0) continue;
    const owned: string[] = [];
    for (const loc of locations) {
      if (tokens.some((t) => idMatchesLocation(t, loc))) {
        if (!ownerByLocation.has(loc.name)) ownerByLocation.set(loc.name, c.id);
        owned.push(loc.name);
      }
    }
    if (owned.length) locationsByClient.set(c.id, owned);
  }

  return { locations, ownerByLocation, locationsByClient };
}

/**
 * The resource names one client owns (matched against the live account). Used
 * by review sync, which needs the full `accounts/{a}/locations/{id}` names.
 */
export async function getClientGbpLocationNames(clientAccountId: string): Promise<string[]> {
  return (await getClientGbpLocations(clientAccountId)).map((l) => l.name);
}

/**
 * The resolved GBP locations (title + address) one client owns. White-label
 * clients get none: every GBP path resolves through here, so reviews, posts and
 * photos stop until GBP can use the agency's own login, not ours.
 */
export async function getClientGbpLocations(clientAccountId: string): Promise<GbpLocation[]> {
  const client = await prisma.clientAccount.findUnique({
    where: { id: clientAccountId },
    select: { gbpLocationIds: true, agency: { select: { kind: true } } },
  });
  if (client?.agency?.kind === "WHITE_LABEL") return [];
  const tokens = parseGbpIds(client?.gbpLocationIds);
  if (tokens.length === 0) return [];
  const locations = await listLocations();
  return locations.filter((loc) => tokens.some((t) => idMatchesLocation(t, loc)));
}
