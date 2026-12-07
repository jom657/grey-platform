// What a client's resolved Google login can see, for the data sources card's
// picker (parity spec §6.1 "Data sources card"): GBP locations, Ads customers,
// GA4 properties and Search Console sites. Every call runs on the login the
// resolver picks for this client and service (pin, client → agency → grey);
// there is no other login here. Reads only, so OUTBOUND_MODE doesn't apply.
// Ids come back normalized the way ClientDataSourceId stores them.
import { listClientLocations, listLocationsForToken } from "@/lib/gbp/api";
import { GADS_API_VERSION, adsErrorMessage } from "@/lib/lsa/ads-api";
import { accessTokenOf, resolveClientLogin, type GoogleService, type LoginKind, type ResolvedLogin } from "./client-login";
import { normalizeExternalId } from "./data-source-ids";

export type VisibleProperty = { id: string; label: string };
export type VisibleProperties = { kind: LoginKind; items: VisibleProperty[] };

const ADS = `https://googleads.googleapis.com/${GADS_API_VERSION}`;
const GA_ADMIN = "https://analyticsadmin.googleapis.com/v1beta/accountSummaries";
const GSC_SITES = "https://www.googleapis.com/webmasters/v3/sites";

async function getJson<T>(url: string, init: RequestInit, label: string): Promise<T> {
  const res = await fetch(url, init);
  if (!res.ok) {
    const body = await res.text();
    throw new Error(label.startsWith("Google Ads") ? adsErrorMessage(label, res.status, body) : googleApiErrorText(label, res.status, body));
  }
  return (await res.json()) as T;
}

/** "<label> 403: <Google's own message>", so the card says why (an API off, a scope not granted). */
export function googleApiErrorText(label: string, status: number, body: string): string {
  let message = "";
  try {
    message = String((JSON.parse(body) as { error?: { message?: unknown } }).error?.message ?? "");
  } catch {
    // Not JSON: the status alone.
  }
  message = message.replace(/\s+/g, " ").trim();
  if (message.length > 200) message = `${message.slice(0, 199)}…`;
  return message ? `${label} ${status}: ${message}` : `${label} ${status}`;
}

const bearer = (login: ResolvedLogin) => ({ Authorization: `Bearer ${accessTokenOf(login)}` });

export async function adsCustomers(login: ResolvedLogin): Promise<VisibleProperty[]> {
  const headers: Record<string, string> = {
    ...bearer(login),
    ...(login.developerToken ? { "developer-token": login.developerToken } : {}),
    "Content-Type": "application/json",
  };
  if (login.managerCustomerId) {
    // A manager login (agency's own or grey): the accounts under it.
    headers["login-customer-id"] = login.managerCustomerId;
    const query =
      "SELECT customer_client.id, customer_client.descriptive_name, customer_client.manager FROM customer_client WHERE customer_client.manager = false";
    const json = await getJson<{ results?: { customerClient?: { id?: string; descriptiveName?: string } }[] }>(
      `${ADS}/customers/${login.managerCustomerId}/googleAds:search`,
      { method: "POST", headers, body: JSON.stringify({ query }) },
      "Google Ads accounts",
    );
    return (json.results ?? [])
      .map((r) => r.customerClient)
      .filter((c): c is { id: string; descriptiveName?: string } => !!c?.id)
      .map((c) => ({ id: normalizeExternalId("GOOGLE_ADS", String(c.id)), label: c.descriptiveName || String(c.id) }));
  }
  // The client's own login: the accounts that Google user can open.
  const json = await getJson<{ resourceNames?: string[] }>(
    `${ADS}/customers:listAccessibleCustomers`,
    { headers },
    "Google Ads accounts",
  );
  return (json.resourceNames ?? []).map((r) => {
    const id = normalizeExternalId("GOOGLE_ADS", r);
    return { id, label: id };
  });
}

export async function gaProperties(login: ResolvedLogin, withWebsites = false, limit: <T>(fn: () => Promise<T>) => Promise<T> = (fn) => fn()): Promise<(VisibleProperty & { website?: string | null })[]> {
  type Page = {
    accountSummaries?: { displayName?: string; propertySummaries?: { property?: string; displayName?: string }[] }[];
    nextPageToken?: string;
  };
  const out: (VisibleProperty & { website?: string | null })[] = [];
  let pageToken: string | undefined;
  do {
    const pt = pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : "";
    const page = await limit(() => getJson<Page>(`${GA_ADMIN}?pageSize=200${pt}`, { headers: bearer(login) }, "Google Analytics properties"));
    for (const a of page.accountSummaries ?? []) {
      for (const p of a.propertySummaries ?? []) {
        if (!p.property) continue;
        const id = normalizeExternalId("GOOGLE_GA", p.property);
        out.push({ id, label: [a.displayName, p.displayName].filter(Boolean).join(" · ") || id });
      }
    }
    pageToken = page.nextPageToken;
  } while (pageToken);
  if (withWebsites) {
    // The web stream's default URI, one call per property; a failed call leaves the website unknown.
    await Promise.all(
      out.map(async (p) => {
        try {
          const json = await limit(() =>
            getJson<{ dataStreams?: { type?: string; webStreamData?: { defaultUri?: string } }[] }>(
              `https://analyticsadmin.googleapis.com/v1beta/properties/${p.id}/dataStreams`,
              { headers: bearer(login) },
              "Google Analytics streams",
            ),
          );
          p.website = json.dataStreams?.find((d) => d.webStreamData?.defaultUri)?.webStreamData?.defaultUri ?? null;
        } catch {
          p.website = null;
        }
      }),
    );
  }
  return out;
}

export async function gscSites(login: ResolvedLogin): Promise<VisibleProperty[]> {
  const json = await getJson<{ siteEntry?: { siteUrl?: string; permissionLevel?: string }[] }>(
    GSC_SITES,
    { headers: bearer(login) },
    "Search Console sites",
  );
  return (json.siteEntry ?? [])
    .filter((s) => s.siteUrl && s.permissionLevel !== "siteUnverifiedUser")
    .map((s) => ({ id: normalizeExternalId("GOOGLE_GSC", s.siteUrl!), label: s.siteUrl! }));
}

export type GbpLocationRow = VisibleProperty & { website: string | null; title: string };

/** Every Business Profile location this login can see, with each listing's website. */
export async function gbpLocations(login: ResolvedLogin): Promise<GbpLocationRow[]> {
  const locations = await listLocationsForToken(accessTokenOf(login));
  return locations.map((l) => ({
    id: normalizeExternalId("GOOGLE_GBP", l.name),
    label: l.address ? `${l.title} · ${l.address}` : l.title,
    website: l.websiteUri ?? null,
    title: l.title,
  }));
}

/**
 * Everything the client's resolved login can see for this service. Throws
 * ClientLoginError (not_connected / broken / feature_off) when it has none.
 */
export async function listVisibleProperties(clientAccountId: string, service: GoogleService): Promise<VisibleProperties> {
  const login = await resolveClientLogin(clientAccountId, service);
  let items: VisibleProperty[];
  if (service === "GOOGLE_GBP") {
    // Same resolved login, cached per Google user.
    const locations = await listClientLocations(clientAccountId);
    items = locations.map((l) => ({
      id: normalizeExternalId("GOOGLE_GBP", l.name),
      label: l.address ? `${l.title} · ${l.address}` : l.title,
    }));
  } else if (service === "GOOGLE_ADS") {
    items = await adsCustomers(login);
  } else if (service === "GOOGLE_GA") {
    items = await gaProperties(login);
  } else {
    items = await gscSites(login);
  }
  const seen = new Set<string>();
  return {
    kind: login.kind,
    items: items.filter((i) => i.id && !seen.has(i.id) && seen.add(i.id)),
  };
}
