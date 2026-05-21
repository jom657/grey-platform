// Agency-install fan-out: turns one company-scoped token into N
// location-scoped GhlLocation rows.
//
// HighLevel's agency install pattern:
//   1. Agency authorizes MagnetOS → we get a Company-scoped access token
//      (stored as a single GhlLocation row with userType="Company").
//   2. We call GET /oauth/installedLocations to enumerate every
//      sub-account that has the app installed.
//   3. For each, we POST /oauth/locationToken with the company token
//      + companyId + locationId — HighLevel mints a Location-scoped
//      token that we encrypt and upsert as its own GhlLocation row.
//
// Result: from one click, we have working tokens for every sub-account
// under the agency. Idempotent — running it again refreshes any rows
// whose tokens are close to expiring + adds rows for newly-onboarded
// sub-accounts.

import { decryptKey, encryptKey } from "@/lib/agents/security/crypto";
import prisma from "@/lib/prisma";
import { API_BASE } from "./client";
import { refreshAccessToken } from "./oauth";

/** One sub-account as returned by GET /oauth/installedLocations. */
type InstalledLocation = {
  _id: string;
  name?: string;
  /** Some payloads include extra metadata; we tolerate extras. */
  [k: string]: unknown;
};

type InstalledLocationsResponse = {
  locations: InstalledLocation[];
  count?: number;
  installedLocations?: InstalledLocation[]; // alternate field name seen in some responses
};

type LocationTokenResponse = {
  access_token: string;
  refresh_token: string;
  expires_in: number;
  scope: string;
  /** Will be "Location" since we requested a location-scoped token. */
  userType: "Location";
  locationId: string;
  companyId: string;
};

export type FanoutResult = {
  /** Total locations HighLevel reported as installed. */
  totalReported: number;
  /** Rows we successfully created or refreshed. */
  upserted: number;
  /** Per-location failures so admins can retry the failed ones. */
  failures: { locationId: string; reason: string }[];
};

/**
 * Runs the full fan-out using the supplied agency row. Returns a result
 * summary the admin UI can render.
 *
 * Throws when the agency row is missing or has the wrong userType — those
 * are programmer errors at the call site, not user-actionable failures.
 */
export async function fanOutAgencyInstall(
  agencyLocationId: string
): Promise<FanoutResult> {
  const agency = await prisma.ghlLocation.findUnique({
    where: { locationId: agencyLocationId },
  });
  if (!agency) {
    throw new Error(`Agency row not found: ${agencyLocationId}`);
  }
  if (agency.userType !== "Company") {
    throw new Error(
      `Row ${agencyLocationId} is userType="${agency.userType}", expected "Company". ` +
        `Re-install the app at the agency level to get a Company-scoped token.`
    );
  }
  if (!agency.companyId) {
    throw new Error(
      `Agency row ${agencyLocationId} has no companyId — can't enumerate locations.`
    );
  }

  // Refresh the agency token first if it's close to expiry. Cheaper to
  // pay one refresh upfront than to retry mid-fanout.
  const agencyToken = await getFreshAgencyToken(agency.locationId);

  const installed = await listInstalledLocations(
    agencyToken,
    agency.companyId
  );

  const failures: FanoutResult["failures"] = [];
  let upserted = 0;

  // Process sequentially — HighLevel rate-limits aggressive parallel
  // /oauth/locationToken calls. 116 locations × ~300ms each = ~35s of
  // walltime, well inside the Next.js server-action budget.
  for (const loc of installed) {
    try {
      const token = await mintLocationToken({
        agencyAccessToken: agencyToken,
        companyId: agency.companyId,
        locationId: loc._id,
      });
      await upsertLocationRow({
        locationId: loc._id,
        companyId: agency.companyId,
        name: loc.name ?? null,
        token,
      });
      upserted += 1;
    } catch (err) {
      failures.push({
        locationId: loc._id,
        reason: err instanceof Error ? err.message : String(err),
      });
    }
  }

  return {
    totalReported: installed.length,
    upserted,
    failures,
  };
}

/** Decrypts + (if needed) refreshes the agency access token. Mirrors
 *  the `getValidAccessToken` helper in client.ts but specialized for
 *  the fan-out flow where we want one fresh token to drive many calls. */
async function getFreshAgencyToken(agencyLocationId: string): Promise<string> {
  const row = await prisma.ghlLocation.findUniqueOrThrow({
    where: { locationId: agencyLocationId },
  });
  const msToExpiry = row.tokenExpiresAt.getTime() - Date.now();
  if (msToExpiry > 60_000) {
    return decryptKey(row.accessToken);
  }
  const next = await refreshAccessToken(decryptKey(row.refreshToken));
  await prisma.ghlLocation.update({
    where: { locationId: agencyLocationId },
    data: {
      accessToken: encryptKey(next.access_token),
      refreshToken: encryptKey(next.refresh_token),
      tokenExpiresAt: new Date(Date.now() + next.expires_in * 1000),
      scopes: next.scope,
    },
  });
  return next.access_token;
}

/**
 * Calls GET /oauth/installedLocations and paginates through every page
 * until the agency's full install list is collected.
 *
 * HighLevel silently caps per-page results at 100 regardless of what
 * `limit` we pass — large agencies (the only ones who'd need this)
 * always trip the pagination requirement. We use `skip` to advance and
 * stop as soon as a page returns fewer rows than the cap.
 *
 * Requires `appId` as a query param — HighLevel uses this to scope the
 * lookup to a specific marketplace app. The appId is the prefix of the
 * OAuth client_id, before the dash (format: `<appId>-<random>`).
 */
async function listInstalledLocations(
  accessToken: string,
  companyId: string
): Promise<InstalledLocation[]> {
  const appId = getAppIdFromClientId();
  const PAGE_SIZE = 100;
  // Safety cap — at 100/page this covers 10,000 sub-accounts. Anything
  // larger probably indicates a paging bug or unbounded agency we'd
  // want to flag in logs rather than churn forever.
  const MAX_PAGES = 100;

  const all: InstalledLocation[] = [];

  for (let page = 0; page < MAX_PAGES; page += 1) {
    const url = new URL(`${API_BASE}/oauth/installedLocations`);
    url.searchParams.set("appId", appId);
    url.searchParams.set("companyId", companyId);
    url.searchParams.set("limit", String(PAGE_SIZE));
    url.searchParams.set("skip", String(page * PAGE_SIZE));
    url.searchParams.set("isInstalled", "true");

    const res = await fetch(url, {
      headers: {
        Authorization: `Bearer ${accessToken}`,
        Version: "2021-07-28",
        Accept: "application/json",
      },
    });
    if (!res.ok) {
      const text = await res.text().catch(() => "");
      throw new Error(
        `installedLocations ${res.status}: ${text || res.statusText}`
      );
    }

    const json = (await res.json()) as InstalledLocationsResponse;
    const batch = json.locations ?? json.installedLocations ?? [];
    all.push(...batch);

    // Last page detection: fewer rows than the cap means we're done.
    // Also bail early if HighLevel returns 0 — defensive against a
    // shape where `count` is set but the array is empty.
    if (batch.length < PAGE_SIZE) break;
  }

  return all;
}

/**
 * Extracts the marketplace appId from GHL_CLIENT_ID.
 *
 * HighLevel OAuth client IDs follow the format `<appId>-<keySuffix>`:
 *   6a0f1d70912d8527340056c0-mpfn43q1
 *   └────────appId─────────┘└─suffix─┘
 *
 * The same appId identifies our marketplace listing across every
 * endpoint that filters by app (installedLocations, locationToken,
 * etc.). Throws when GHL_CLIENT_ID is unset or doesn't match the
 * expected shape — both are config errors we want surfaced loudly.
 */
function getAppIdFromClientId(): string {
  const clientId = process.env.GHL_CLIENT_ID;
  if (!clientId) {
    throw new Error("GHL_CLIENT_ID is not set");
  }
  const dashIdx = clientId.indexOf("-");
  if (dashIdx <= 0) {
    throw new Error(
      `GHL_CLIENT_ID has unexpected format (expected <appId>-<suffix>): ${clientId.slice(0, 8)}…`
    );
  }
  return clientId.slice(0, dashIdx);
}

/**
 * Mints a sub-account-scoped token using POST /oauth/locationToken.
 * The endpoint expects form-encoded body and returns a standard token
 * response shape — same fields as the install token exchange.
 */
async function mintLocationToken(args: {
  agencyAccessToken: string;
  companyId: string;
  locationId: string;
}): Promise<LocationTokenResponse> {
  const form = new URLSearchParams({
    companyId: args.companyId,
    locationId: args.locationId,
  });

  const res = await fetch(`${API_BASE}/oauth/locationToken`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${args.agencyAccessToken}`,
      Version: "2021-07-28",
      Accept: "application/json",
      "Content-Type": "application/x-www-form-urlencoded",
    },
    body: form.toString(),
  });
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    throw new Error(
      `locationToken ${res.status}: ${text || res.statusText}`
    );
  }
  return (await res.json()) as LocationTokenResponse;
}

/** Upsert helper — keeps existing project/client linkages intact when
 *  re-running fanout (Prisma's upsert won't touch FK columns on the
 *  Project/Client side, only updates ours). */
async function upsertLocationRow(args: {
  locationId: string;
  companyId: string;
  name: string | null;
  token: LocationTokenResponse;
}): Promise<void> {
  const tokenExpiresAt = new Date(Date.now() + args.token.expires_in * 1000);
  await prisma.ghlLocation.upsert({
    where: { locationId: args.locationId },
    create: {
      locationId: args.locationId,
      companyId: args.companyId,
      name: args.name,
      accessToken: encryptKey(args.token.access_token),
      refreshToken: encryptKey(args.token.refresh_token),
      tokenExpiresAt,
      scopes: args.token.scope,
      userType: "Location",
    },
    update: {
      // Refresh tokens + scope on every fanout, but leave the name alone
      // if HighLevel didn't return one this time — preserves any name we
      // fetched earlier via the install callback.
      accessToken: encryptKey(args.token.access_token),
      refreshToken: encryptKey(args.token.refresh_token),
      tokenExpiresAt,
      scopes: args.token.scope,
      userType: "Location",
      companyId: args.companyId,
      ...(args.name ? { name: args.name } : {}),
    },
  });
}
