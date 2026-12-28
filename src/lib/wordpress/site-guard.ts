// The one guard for a website address somebody typed (an agency, a client, the team) before our
// server calls it: public hosts on ports 80/443 only, checked again on the resolved addresses before
// every request and every redirect hop. Use `fetchWpApi` for a site's WordPress API (with or without
// its login) and `fetchPublicPage` for any other page; never plain `fetch` on a typed address.
//
// Known limit: the name is resolved once for the check and again by fetch, so a name server that
// changes its answer in between could still point a plain http page inside. Over https the inside
// host would also need a valid certificate for that name.
import { lookup } from "node:dns/promises";
import { isIP } from "node:net";

/** Refusals in plain words: they are shown to agency users as they are. */
export const NOT_PUBLIC_SITE = "That address can't be used. Enter the website's public address, like https://example.com";
export const SITE_NOT_FOUND = "We couldn't find that website. Check the address and try again.";
export const SITE_REDIRECTS = "That website sends visitors to a different address. Enter the address it opens at.";

/** The address was refused, or led somewhere it may not go. The message is one of the texts above. */
export class SiteAddressError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SiteAddressError";
  }
}

const LOOKUP_MS = 5_000;

/** Names that never point at the public internet. */
function privateName(host: string): boolean {
  return host === "localhost" || /\.(localhost|local|internal|home|lan|intranet|corp)$/.test(host) || (!host.includes(".") && !isIP(host));
}

function v4Private(ip: string): boolean {
  const [a, b, c] = ip.split(".").map(Number);
  return (
    a === 0 || a === 10 || a === 127 ||
    (a === 100 && b >= 64 && b <= 127) || // CGNAT 100.64/10
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    (a === 192 && b === 0 && c === 0) || // IETF protocol assignments 192.0.0/24
    (a === 198 && (b === 18 || b === 19)) || // benchmarking 198.18/15
    a >= 224 // multicast and reserved
  );
}

/** An IPv6 address (already valid per isIP) as its 8 16-bit groups; a dotted IPv4 tail is folded in. */
function v6Groups(ip: string): number[] | null {
  let s = ip;
  const dotted = s.match(/^(.*:)(\d+\.\d+\.\d+\.\d+)$/);
  if (dotted) {
    if (isIP(dotted[2]) !== 4) return null;
    const [a, b, c, d] = dotted[2].split(".").map(Number);
    s = `${dotted[1]}${((a << 8) | b).toString(16)}:${((c << 8) | d).toString(16)}`;
  }
  const halves = s.split("::");
  if (halves.length > 2) return null;
  const head = halves[0] ? halves[0].split(":") : [];
  const tail = halves.length === 2 && halves[1] ? halves[1].split(":") : [];
  const fill = halves.length === 2 ? 8 - head.length - tail.length : 0;
  if (fill < 0) return null;
  const groups = [...head, ...Array<string>(fill).fill("0"), ...tail].map((h) => parseInt(h, 16));
  if (groups.length !== 8 || groups.some((n) => Number.isNaN(n) || n < 0 || n > 0xffff)) return null;
  return groups;
}

/**
 * Loopback, private, link-local, CGNAT, benchmarking, ULA, site-local, multicast; IPv4-mapped
 * (::ffff:0:0/96, ::ffff:0:0:0/96) forms of those; and every IPv4-compatible (::/96), NAT64
 * (64:ff9b::/96, 64:ff9b:1::/48) and 6to4 (2002::/16) address, which can tunnel to inside hosts.
 */
export function privateIp(raw: string): boolean {
  const ip = raw.toLowerCase().replace(/^\[|\]$/g, "").split("%")[0];
  if (isIP(ip) === 4) return v4Private(ip);
  if (isIP(ip) !== 6) return true; // not an address: refuse
  const g = v6Groups(ip);
  if (!g) return true;
  const zero = (from: number, to: number) => g.slice(from, to).every((n) => n === 0);
  const embedded = () => `${g[6] >> 8}.${g[6] & 255}.${g[7] >> 8}.${g[7] & 255}`;
  if (zero(0, 6)) return true; // ::, ::1 and IPv4-compatible ::a.b.c.d / ::7f00:1
  if (zero(0, 5) && g[5] === 0xffff) return v4Private(embedded()); // ::ffff:a.b.c.d
  if (zero(0, 4) && g[4] === 0xffff && g[5] === 0) return v4Private(embedded()); // ::ffff:0:a.b.c.d
  if (g[0] === 0x64 && g[1] === 0xff9b) return true; // NAT64
  if (g[0] === 0x2002) return true; // 6to4
  return (
    (g[0] & 0xfe00) === 0xfc00 || // fc00::/7 ULA
    (g[0] & 0xffc0) === 0xfe80 || // fe80::/10 link-local
    (g[0] & 0xffc0) === 0xfec0 || // fec0::/10 site-local
    (g[0] & 0xff00) === 0xff00 // ff00::/8 multicast
  );
}

/** `example.com/wp-admin/` → `https://example.com`: https, no `/wp-admin` or `/wp-login.php` onward, no trailing `/`. */
export function normalizeWpUrl(raw: string): string | null {
  let s = (raw ?? "").trim();
  if (!s || /\s/.test(s)) return null;
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(s)) s = `https://${s}`;
  let u: URL;
  try {
    u = new URL(s);
  } catch {
    return null;
  }
  if (u.protocol !== "https:" && u.protocol !== "http:") return null;
  if (u.username || u.password || (u.port && u.port !== "80" && u.port !== "443")) return null;
  const host = u.hostname.toLowerCase().replace(/\.+$/, ""); // `localhost.` is localhost
  if (!host || host.startsWith("[") || privateName(host) || (isIP(host) && privateIp(host))) return null;
  const path = u.pathname.split(/\/wp-admin(?:\/|$)|\/wp-login\.php/)[0].replace(/\/+$/, "");
  return `https://${host}${path}`;
}

/** DNS with a time limit: a lookup that hangs is a refusal (the caller answers "couldn't reach"). */
async function lookupWithin(host: string): Promise<{ address: string }[]> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error("dns timeout")), LOOKUP_MS);
  });
  try {
    return await Promise.race([lookup(host, { all: true }), timeout]);
  } finally {
    clearTimeout(timer);
  }
}

/** Every address the name resolves to must be public (refuses a public name pointing inside). */
export async function assertPublicHost(siteUrl: string): Promise<void> {
  const host = new URL(siteUrl).hostname.replace(/^\[|\]$/g, "");
  let addrs: { address: string }[];
  try {
    addrs = isIP(host) ? [{ address: host }] : await lookupWithin(host);
  } catch {
    throw new SiteAddressError(SITE_NOT_FOUND);
  }
  if (!addrs.length || addrs.some((a) => privateIp(a.address))) throw new SiteAddressError(NOT_PUBLIC_SITE);
}

/** The same host name, with or without `www.` */
export const sameSite = (a: string, b: string) => a.replace(/^www\./, "") === b.replace(/^www\./, "");

/** A typed address our server may call: http(s), a public name or address, port 80/443, no login in it. */
async function checkedUrl(raw: string): Promise<URL> {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    throw new SiteAddressError(NOT_PUBLIC_SITE);
  }
  if (!normalizeWpUrl(u.href)) throw new SiteAddressError(NOT_PUBLIC_SITE);
  await assertPublicHost(u.href);
  return u;
}

/** On save: refuses an inside address, or a name that resolves to one. A site that isn't up yet is fine. */
export async function assertNotPrivateSite(url: string): Promise<void> {
  try {
    await checkedUrl(url);
  } catch (e) {
    if (e instanceof SiteAddressError && e.message === SITE_NOT_FOUND) return;
    throw e;
  }
}

const isRedirect = (res: Response) => res.status >= 300 && res.status < 400;

/** Where a redirect points, or null when it doesn't say. */
function locationOf(res: Response, from: URL): URL | null {
  const location = res.headers.get("location");
  try {
    return location ? new URL(location, from) : null;
  } catch {
    return null;
  }
}

type WpInit = Omit<RequestInit, "headers" | "redirect"> & { headers?: Record<string, string> };

/**
 * One call to a site's WordPress API: `${siteUrl}${apiPath}`. At most one redirect, and only within the
 * same site (http to https, with or without www), so a login never reaches another host; with a login
 * every request is https. A write is sent on only when the site's other name has the very same API
 * address (the host turned it away before WordPress saw it); after any other redirect it is not sent
 * again, because it may have been handled.
 */
export async function fetchWpApi(siteUrl: string, apiPath: string, init: WpInit = {}): Promise<Response> {
  const login = Object.keys(init.headers ?? {}).some((h) => h.toLowerCase() === "authorization");
  const write = !["GET", "HEAD"].includes((init.method ?? "GET").toUpperCase());
  const url = `${siteUrl.replace(/\/+$/, "")}${apiPath}`;
  const from = await checkedUrl(url);
  if (login && from.protocol !== "https:") throw new SiteAddressError(NOT_PUBLIC_SITE);
  const res = await fetch(url, { ...init, redirect: "manual" });
  if (!isRedirect(res)) return res;

  const next = locationOf(res, from);
  if (next && login) next.protocol = "https:";
  if (!next || next.href === from.href || !sameSite(next.hostname, from.hostname)) throw new SiteAddressError(SITE_REDIRECTS);
  const sameAddress = res.status !== 303 && next.pathname === from.pathname && next.search === from.search;
  if (write && !sameAddress) throw new SiteAddressError(SITE_REDIRECTS);
  await checkedUrl(next.href);
  const second = await fetch(next.href, { ...init, redirect: "manual" });
  if (isRedirect(second)) throw new SiteAddressError(SITE_REDIRECTS);
  return second;
}

type FetchFn = (url: string, init?: RequestInit) => Promise<Response>;

/**
 * Reads a public web page (or stylesheet, image): redirects are followed by hand, every hop checked,
 * across public hosts. A login header is dropped when the host changes. `httpsOnly` refuses http.
 */
export async function fetchPublicPage(
  url: string,
  init: RequestInit = {},
  opts: { maxRedirects?: number; httpsOnly?: boolean; fetchFn?: FetchFn } = {}
): Promise<Response> {
  const { maxRedirects = 5, httpsOnly = false, fetchFn = fetch } = opts;
  let current = url;
  let headers = init.headers;
  for (let hop = 0; hop <= maxRedirects; hop++) {
    const from = await checkedUrl(current);
    if (httpsOnly && from.protocol !== "https:") throw new SiteAddressError(NOT_PUBLIC_SITE);
    const res = await fetchFn(current, { ...init, headers, redirect: "manual" });
    const next = isRedirect(res) ? locationOf(res, from) : null;
    if (!next) return res;
    if (next.host !== from.host && headers) {
      const kept = new Headers(headers);
      kept.delete("authorization");
      kept.delete("cookie");
      headers = kept;
    }
    current = next.href;
  }
  throw new SiteAddressError(SITE_REDIRECTS);
}
