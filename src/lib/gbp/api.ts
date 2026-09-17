import { getGbpAccessToken } from "./oauth";
import { parseLocation, parseReview } from "./parse";
import type { GbpLocation, GbpReview } from "./types";

const ACCT = "https://mybusinessaccountmanagement.googleapis.com/v1";
const INFO = "https://mybusinessbusinessinformation.googleapis.com/v1";
const V4 = "https://mybusiness.googleapis.com/v4";

const REVIEW_PAGE_CAP = 5;

async function authed(url: string, init: RequestInit = {}): Promise<Response> {
  const token = await getGbpAccessToken();
  const res = await fetch(url, {
    ...init,
    headers: { ...(init.headers ?? {}), Authorization: `Bearer ${token}` },
  });
  if (!res.ok) {
    throw new Error(`GBP ${init.method ?? "GET"} ${res.status}: ${(await res.text()).slice(0, 200)}`);
  }
  return res;
}

/** All locations under the agency account(s). */
export async function listLocations(): Promise<GbpLocation[]> {
  const acc = (await (await authed(`${ACCT}/accounts`)).json()) as { accounts?: { name: string }[] };
  const out: GbpLocation[] = [];
  for (const a of acc.accounts ?? []) {
    const mask = "readMask=name,title,storefrontAddress";
    const loc = (await (await authed(`${INFO}/${a.name}/locations?${mask}&pageSize=100`)).json()) as {
      locations?: { name?: string }[];
    };
    for (const l of loc.locations ?? []) {
      // Business Information returns `locations/{id}`; v4 reviews need the full
      // `accounts/{acct}/locations/{id}` path, so stitch the parent account on.
      const raw = l as Parameters<typeof parseLocation>[0];
      const full = raw.name?.startsWith("accounts/") ? raw.name : `${a.name}/${raw.name}`;
      out.push(parseLocation({ ...raw, name: full }));
    }
  }
  return out;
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

/** Create or overwrite the owner reply on a review. */
export async function replyToReview(locationName: string, reviewId: string, comment: string): Promise<void> {
  await authed(`${V4}/${locationName}/reviews/${reviewId}/reply`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ comment }),
  });
}

/** Delete the owner reply on a review. */
export async function deleteReply(locationName: string, reviewId: string): Promise<void> {
  await authed(`${V4}/${locationName}/reviews/${reviewId}/reply`, { method: "DELETE" });
}
