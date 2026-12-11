import { HOUSE_AGENCY_ID } from "@/lib/agencies/constants";
import { dropAgencyGoogleToken, getAgencyGoogleToken } from "@/lib/agencies/google";
import { accessTokenOf, forgetClientLogin, resolveClientLogin } from "@/lib/platform/client-login";
import { ownerOfExternalId } from "@/lib/platform/data-source-ids";
import { assertOutboundAllowed } from "@/lib/platform/outbound";
import { GbpHttpError } from "./errors";
import { parseLocalPost, parseLocation, parseLocationProfile, parseReview } from "./parse";
import { serviceTypesOf, profileLocale, type GbpLocationPatch, type GbpProfileMaskPath } from "./profile-patch";
import type { GbpCategoryInfo, GbpLocalPost, GbpLocation, GbpLocationProfile, GbpReview } from "./types";

const ACCT = "https://mybusinessaccountmanagement.googleapis.com/v1";
const INFO = "https://mybusinessbusinessinformation.googleapis.com/v1";
const VERIFY = "https://mybusinessverifications.googleapis.com/v1";
const V4 = "https://mybusiness.googleapis.com/v4";

const REVIEW_PAGE_CAP = 5;
const REQUEST_TIMEOUT_MS = 30_000;

/** Whose login a call uses: a client's (resolveClientLogin) or, for team-wide listings, an agency's. */
type Who = { clientAccountId: string } | { agencyId: string };
type On = { clientAccountId?: string | null; agencyId?: string | null; location?: string; retried?: boolean };

/**
 * The client whose GBP id (ClientDataSourceId) the location is, from the caller
 * or the URL, so new endpoints are covered without another code path. That
 * client's login is resolved per client (its own → its agency's → grey). An
 * agency listing passes its agency; a location on no client is team work and
 * runs on the house agency (never a server-setting login).
 */
async function whoFor(url: string, on: On): Promise<Who> {
  if (on.clientAccountId) return { clientAccountId: on.clientAccountId };
  if (on.agencyId) return { agencyId: on.agencyId };
  const location = on.location ?? url.match(/locations\/[^/:?]+/)?.[0];
  const owner = location ? await ownerOfExternalId("GOOGLE_GBP", location) : null;
  return owner ? { clientAccountId: owner.clientAccountId } : { agencyId: HOUSE_AGENCY_ID };
}

async function tokenFor(who: Who): Promise<string> {
  if ("clientAccountId" in who) return accessTokenOf(await resolveClientLogin(who.clientAccountId, "GOOGLE_GBP"));
  return getAgencyGoogleToken(who.agencyId, "GOOGLE_GBP");
}

async function forget(who: Who): Promise<void> {
  if ("clientAccountId" in who) await forgetClientLogin(who.clientAccountId, "GOOGLE_GBP");
  else dropAgencyGoogleToken(who.agencyId, "GOOGLE_GBP");
}

async function authed(url: string, init: RequestInit = {}, on: On = {}): Promise<Response> {
  const who = await whoFor(url, on);
  const token = await tokenFor(who);
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), REQUEST_TIMEOUT_MS);
  try {
    const res = await fetch(url, {
      ...init,
      signal: ctrl.signal,
      headers: { ...(init.headers ?? {}), Authorization: `Bearer ${token}` },
    });
    // A cached token can die early. Refreshing notices a revoked grant, which
    // marks the connection broken and stops here.
    if (res.status === 401 && !on.retried) {
      await forget(who);
      return authed(url, init, { ...who, retried: true });
    }
    if (!res.ok) {
      // The full body rides on the error (gbpErrorReason reads Google's reason); the message keeps 200 characters.
      throw new GbpHttpError(init.method ?? "GET", res.status, await res.text());
    }
    return res;
  } finally {
    clearTimeout(timer);
  }
}

// listLocations is the same for every client in a given run and is hit once per
// client during "Sync all". Cache it briefly so a 40-client sync makes one
// account-list fetch instead of 40 (also speeds the overview page's calls).
const LOCATIONS_TTL_MS = 5 * 60_000;
const locationsCache = new Map<string, { at: number; data: GbpLocation[] }>();

/** All locations under the agency account(s). Cached for a few minutes; pass
 *  `force` to bypass the cache after linking changes. */
export async function listLocations(force = false, agencyId: string | null = null): Promise<GbpLocation[]> {
  return listLocationsAs({ agencyId: agencyId ?? HOUSE_AGENCY_ID }, agencyId ?? HOUSE_AGENCY_ID, force);
}

/**
 * Every location this client's resolved login can see (its own, its agency's or
 * the grey account's). Cached per Google user (credentialKey), so clients on one
 * login share one listing. Throws ClientLoginError when it has no usable login.
 */
export async function listClientLocations(clientAccountId: string, force = false): Promise<GbpLocation[]> {
  const login = await resolveClientLogin(clientAccountId, "GOOGLE_GBP");
  return listLocationsAs({ clientAccountId }, `login:${login.credentialKey}`, force);
}

async function listLocationsAs(who: Who, cacheKey: string, force: boolean): Promise<GbpLocation[]> {
  const cached = locationsCache.get(cacheKey);
  if (!force && cached && Date.now() - cached.at < LOCATIONS_TTL_MS) {
    return cached.data;
  }
  const out = await collectLocations(async (url) => (await authed(url, {}, who)).json());
  locationsCache.set(cacheKey, { at: Date.now(), data: out });
  return out;
}

/** Walks the accounts and their locations with any GET-json function (the one listing loop). */
async function collectLocations(getJson: (url: string) => Promise<unknown>): Promise<GbpLocation[]> {
  const acc = (await getJson(`${ACCT}/accounts`)) as { accounts?: { name: string }[] };
  const out: GbpLocation[] = [];
  for (const a of acc.accounts ?? []) {
    const mask = "readMask=name,title,storefrontAddress,metadata,websiteUri";
    let pageToken: string | undefined;
    do {
      const pt = pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : "";
      const loc = (await getJson(`${INFO}/${a.name}/locations?${mask}&pageSize=100${pt}`)) as {
        locations?: { name?: string }[];
        nextPageToken?: string;
      };
      for (const l of loc.locations ?? []) {
        // Business Information returns `locations/{id}`; v4 reviews need the full
        // `accounts/{acct}/locations/{id}` path, so stitch the parent account on.
        const raw = l as Parameters<typeof parseLocation>[0];
        const full = raw.name?.startsWith("accounts/") ? raw.name : `${a.name}/${raw.name}`;
        out.push(parseLocation({ ...raw, name: full }));
      }
      pageToken = loc.nextPageToken;
    } while (pageToken);
  }
  return out;
}

/** Every location one Google access token can see (an agency reporting login: no client or agency row to resolve). Uncached. */
export async function listLocationsForToken(accessToken: string): Promise<GbpLocation[]> {
  return collectLocations(async (url) => {
    const res = await fetch(url, { headers: { Authorization: `Bearer ${accessToken}` }, signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
    if (!res.ok) throw new Error(`Business Profile locations ${res.status}`);
    return res.json();
  });
}

/** Reviews for one location (paginated, capped). */
export async function listReviews(locationName: string): Promise<GbpReview[]> {
  const out: GbpReview[] = [];
  let pageToken: string | undefined;
  for (let i = 0; i < REVIEW_PAGE_CAP; i++) {
    const q = pageToken ? `?pageToken=${encodeURIComponent(pageToken)}` : "";
    const json = (await (await authed(`${V4}/${locationName}/reviews${q}`)).json()) as {
      reviews?: unknown[];
      nextPageToken?: string;
    };
    for (const r of json.reviews ?? []) out.push(parseReview(r as Parameters<typeof parseReview>[0], locationName));
    if (!json.nextPageToken) break;
    pageToken = json.nextPageToken;
  }
  return out;
}

/** Group full location resource names (`accounts/{a}/locations/{l}`) by parent account. */
export function groupByAccount(locationNames: string[]): Map<string, string[]> {
  const out = new Map<string, string[]>();
  for (const n of locationNames) {
    const acct = n.split("/").slice(0, 2).join("/"); // accounts/{id}
    out.set(acct, [...(out.get(acct) ?? []), n]);
  }
  return out;
}

/**
 * Reviews for up to 10 locations per call via v4 batchGetReviews — the efficient
 * poll path. Returns a map keyed by full location resource name. Chunks of 10
 * (Google's per-call cap).
 */
export async function batchGetReviews(
  accountName: string,
  locationNames: string[]
): Promise<Map<string, GbpReview[]>> {
  const out = new Map<string, GbpReview[]>();
  for (let i = 0; i < locationNames.length; i += 10) {
    const chunk = locationNames.slice(i, i + 10);
    const res = await authed(`${V4}/${accountName}/locations:batchGetReviews`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ locationNames: chunk, pageSize: 50, ignoreRatingOnlyReviews: false }),
    }, { location: chunk[0] });
    const json = (await res.json()) as {
      locationReviews?: { name?: string; review?: unknown }[];
    };
    for (const lr of json.locationReviews ?? []) {
      const locName = lr.name ?? "";
      if (!lr.review) continue; // rating-only entries with no review body
      const review = parseReview(lr.review as Parameters<typeof parseReview>[0], locName);
      out.set(locName, [...(out.get(locName) ?? []), review]);
    }
  }
  return out;
}

/** Create or overwrite the owner reply on a review. */
export async function replyToReview(locationName: string, reviewId: string, comment: string): Promise<void> {
  assertOutboundAllowed("gbp", locationName);
  await authed(`${V4}/${locationName}/reviews/${reviewId}/reply`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ comment }),
  });
}

/** Delete the owner reply on a review. */
export async function deleteReply(locationName: string, reviewId: string): Promise<void> {
  assertOutboundAllowed("gbp", locationName);
  await authed(`${V4}/${locationName}/reviews/${reviewId}/reply`, { method: "DELETE" });
}

/** Create a STANDARD "What's new" local post. Returns the created resource name. */
export async function createLocalPost(
  locationName: string,
  opts: {
    summary: string;
    cta?: { actionType: string; url: string } | null;
    mediaSourceUrl?: string | null;
    /** The client whose location it is (already checked by the caller); else found from the location. */
    clientAccountId?: string | null;
  }
): Promise<string> {
  assertOutboundAllowed("gbp", locationName);
  const body: Record<string, unknown> = { languageCode: "en", summary: opts.summary, topicType: "STANDARD" };
  if (opts.cta) body.callToAction = { actionType: opts.cta.actionType, url: opts.cta.url };
  if (opts.mediaSourceUrl) body.media = [{ mediaFormat: "PHOTO", sourceUrl: opts.mediaSourceUrl }];
  const res = await authed(
    `${V4}/${locationName}/localPosts`,
    { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) },
    { clientAccountId: opts.clientAccountId ?? null },
  );
  return ((await res.json()) as { name?: string }).name ?? "";
}

/** Delete a local post by its full resource name (the localPosts resource path). */
export async function deleteLocalPost(postName: string): Promise<void> {
  assertOutboundAllowed("gbp", postName);
  await authed(`${V4}/${postName}`, { method: "DELETE" });
}

/** Upload a photo to a location's gallery. Google fetches the (public) sourceUrl. */
export async function uploadMedia(locationName: string, sourceUrl: string): Promise<string> {
  assertOutboundAllowed("gbp", locationName);
  const res = await authed(`${V4}/${locationName}/media`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ mediaFormat: "PHOTO", sourceUrl, locationAssociation: { category: "ADDITIONAL" } }),
  });
  return ((await res.json()) as { name?: string }).name ?? "";
}

/** A location's existing photos (for duplicate checks). Max 5 pages of 100. */
export async function listMedia(
  locationName: string,
  clientAccountId?: string
): Promise<{ name: string; googleUrl: string | null; thumbnailUrl: string | null }[]> {
  const out: { name: string; googleUrl: string | null; thumbnailUrl: string | null }[] = [];
  let pageToken: string | undefined;
  for (let page = 0; page < 5; page++) {
    const qs = new URLSearchParams({ pageSize: "100", ...(pageToken ? { pageToken } : {}) });
    const res = await authed(`${V4}/${locationName}/media?${qs}`, {}, { clientAccountId: clientAccountId ?? null });
    const j = (await res.json()) as {
      mediaItems?: { name?: string; googleUrl?: string; thumbnailUrl?: string }[];
      nextPageToken?: string;
    };
    for (const m of j.mediaItems ?? [])
      if (m.name) out.push({ name: m.name, googleUrl: m.googleUrl ?? null, thumbnailUrl: m.thumbnailUrl ?? null });
    pageToken = j.nextPageToken;
    if (!pageToken) break;
  }
  return out;
}

// Live reads for the agency agents. Each takes the client, so the client's own
// resolved login is used (no location-to-owner lookup). Reads never call the outbound guard.

const PROFILE_MASK =
  "name,title,categories,phoneNumbers,websiteUri,storefrontAddress,serviceArea,regularHours,specialHours,profile,openInfo,metadata,labels,serviceItems,languageCode";

export async function getLocationProfile(clientAccountId: string, locationId: string): Promise<GbpLocationProfile> {
  const res = await authed(`${INFO}/locations/${locationId}?readMask=${PROFILE_MASK}`, {}, { clientAccountId });
  return parseLocationProfile((await res.json()) as Parameters<typeof parseLocationProfile>[0]);
}

const CATEGORY_BATCH_MAX = 10;

/** Categories with the service types they allow (FULL view), in the order asked. Unknown ids are missing from the result. A read. */
export async function getCategories(
  clientAccountId: string,
  categoryIds: string[],
  regionCode: string,
  languageCode: string,
): Promise<GbpCategoryInfo[]> {
  if (categoryIds.length === 0) return [];
  if (categoryIds.length > CATEGORY_BATCH_MAX) throw new Error(`getCategories: at most ${CATEGORY_BATCH_MAX} category ids`);
  const q = [
    ...categoryIds.map((id) => `names=${encodeURIComponent(id)}`),
    "view=FULL",
    `regionCode=${encodeURIComponent(regionCode)}`,
    `languageCode=${encodeURIComponent(languageCode)}`,
  ].join("&");
  const res = await authed(`${INFO}/categories:batchGet?${q}`, {}, { clientAccountId });
  const j = (await res.json()) as {
    categories?: { name?: string; displayName?: string; serviceTypes?: { serviceTypeId?: string; displayName?: string }[] }[];
  };
  const byId = new Map<string, GbpCategoryInfo>();
  for (const c of j.categories ?? []) {
    if (!c.name) continue;
    byId.set(c.name, {
      id: c.name,
      name: String(c.displayName ?? ""),
      serviceTypes: (c.serviceTypes ?? [])
        .filter((t) => t.serviceTypeId)
        .map((t) => ({ serviceTypeId: String(t.serviceTypeId), name: String(t.displayName ?? "") })),
    });
  }
  return categoryIds.map((id) => byId.get(id)).filter((c): c is GbpCategoryInfo => !!c);
}

/**
 * The service types the given categories allow (one getCategories read, at most 10 ids), with a name per
 * service type id. Region and language fall back to US / en. No ids, no call. Shared by gbp_read and the
 * profile update proposal (preflight R9). A read.
 */
export async function categoryServiceTypes(
  clientAccountId: string,
  categoryIds: string[],
  regionCode: string | null,
  languageCode: string | null,
): Promise<ReturnType<typeof serviceTypesOf>> {
  if (categoryIds.length === 0) return serviceTypesOf([]);
  const locale = profileLocale({ regionCode, languageCode });
  return serviceTypesOf(
    await getCategories(clientAccountId, categoryIds.slice(0, CATEGORY_BATCH_MAX), locale.regionCode, locale.languageCode),
  );
}

/** Google categories whose display name matches the search (up to 10, BASIC view). A read. */
export async function findCategories(
  clientAccountId: string,
  displayName: string,
  regionCode: string,
  languageCode: string,
): Promise<{ id: string; name: string }[]> {
  const q = [
    `filter=${encodeURIComponent(`displayName=${displayName}`)}`,
    `regionCode=${encodeURIComponent(regionCode)}`,
    `languageCode=${encodeURIComponent(languageCode)}`,
    "view=BASIC",
    "pageSize=10",
  ].join("&");
  const res = await authed(`${INFO}/categories?${q}`, {}, { clientAccountId });
  const j = (await res.json()) as { categories?: { name?: string; displayName?: string }[] };
  return (j.categories ?? []).filter((c) => c.name).map((c) => ({ id: String(c.name), name: String(c.displayName ?? "") }));
}

/**
 * Changes a location's profile content (Business Information `locations.patch`). `locationName` is the
 * full `accounts/{a}/locations/{id}` name, the same target posts and replies use, so one allowlist entry
 * covers every Business Profile write. Runs on the client's own resolved login. A refusal throws
 * GbpHttpError with Google's full body.
 */
export async function updateLocationProfile(
  locationName: string,
  patch: GbpLocationPatch,
  updateMask: GbpProfileMaskPath[],
  on: { clientAccountId: string; validateOnly?: boolean },
): Promise<void> {
  assertOutboundAllowed("gbp", locationName);
  if (updateMask.length === 0) throw new Error("updateLocationProfile: empty update mask");
  const id = locationName.split("/locations/")[1];
  if (!id) throw new Error(`updateLocationProfile: not a location name: ${locationName}`);
  const q = `updateMask=${updateMask.join(",")}${on.validateOnly ? "&validateOnly=true" : ""}`;
  await authed(
    `${INFO}/locations/${id}?${q}`,
    { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(patch) },
    { clientAccountId: on.clientAccountId },
  );
}

const splitMask = (m: unknown) =>
  typeof m === "string"
    ? m
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean)
    : [];

/** Which of the fields Google holds for review (`pendingMask`) or shows differently (`diffMask`). A read. */
export async function getLocationGoogleUpdated(
  clientAccountId: string,
  locationId: string,
  readMask: GbpProfileMaskPath[],
): Promise<{ pendingMask: string[]; diffMask: string[]; hasGoogleUpdated: boolean }> {
  const res = await authed(`${INFO}/locations/${locationId}:getGoogleUpdated?readMask=${readMask.join(",")}`, {}, { clientAccountId });
  const j = (await res.json()) as { pendingMask?: string; diffMask?: string; hasGoogleUpdated?: boolean };
  return { pendingMask: splitMask(j.pendingMask), diffMask: splitMask(j.diffMask), hasGoogleUpdated: j.hasGoogleUpdated === true };
}

/** Whether the login still has the say over the profile, and whether Google wants it verified. A read. */
export async function getVoiceOfMerchantState(
  clientAccountId: string,
  locationId: string,
): Promise<{ hasVoiceOfMerchant: boolean; verifyPending: boolean }> {
  const res = await authed(`${VERIFY}/locations/${locationId}/VoiceOfMerchantState`, {}, { clientAccountId });
  const j = (await res.json()) as { hasVoiceOfMerchant?: boolean; verify?: unknown };
  return { hasVoiceOfMerchant: j.hasVoiceOfMerchant === true, verifyPending: j.verify != null };
}

export async function getLocationAttributes(
  clientAccountId: string,
  locationId: string,
): Promise<{ name: string; values: unknown[] }[]> {
  const res = await authed(`${INFO}/locations/${locationId}/attributes`, {}, { clientAccountId });
  const j = (await res.json()) as { attributes?: { name?: string; values?: unknown[] }[] };
  return (j.attributes ?? []).map((a) => ({ name: String(a.name ?? ""), values: a.values ?? [] }));
}

/** The `accounts/{a}/locations/{id}` name of a location the client's login can see; null when it can't. */
export async function fullLocationName(clientAccountId: string, locationId: string): Promise<string | null> {
  const all = await listClientLocations(clientAccountId);
  return all.find((l) => l.name.endsWith(`/locations/${locationId}`))?.name ?? null;
}

/** The latest reviews (one page, newest first) with the location's average and total. */
export async function listRecentReviews(
  clientAccountId: string,
  locationName: string,
  limit: number,
): Promise<{ reviews: GbpReview[]; averageRating: number | null; totalReviewCount: number | null }> {
  const qs = new URLSearchParams({ pageSize: String(Math.min(Math.max(limit, 1), 50)), orderBy: "updateTime desc" });
  const res = await authed(`${V4}/${locationName}/reviews?${qs}`, {}, { clientAccountId });
  const j = (await res.json()) as {
    reviews?: unknown[];
    averageRating?: number;
    totalReviewCount?: number;
  };
  return {
    reviews: (j.reviews ?? []).map((r) => parseReview(r as Parameters<typeof parseReview>[0], locationName)),
    averageRating: typeof j.averageRating === "number" ? j.averageRating : null,
    totalReviewCount: typeof j.totalReviewCount === "number" ? j.totalReviewCount : null,
  };
}

/** The latest local posts (one page). */
export async function listLocalPosts(clientAccountId: string, locationName: string, limit: number): Promise<GbpLocalPost[]> {
  const qs = new URLSearchParams({ pageSize: String(Math.min(Math.max(limit, 1), 20)) });
  const res = await authed(`${V4}/${locationName}/localPosts?${qs}`, {}, { clientAccountId });
  const j = (await res.json()) as { localPosts?: unknown[] };
  return (j.localPosts ?? []).map((p) => parseLocalPost(p as Parameters<typeof parseLocalPost>[0]));
}
