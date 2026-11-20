// Fetch a URL that came from untrusted data (a client's site, its JSON-LD, a typed
// logo link) from our server: https only, public addresses only (no localhost,
// private ranges, link-local / cloud metadata, *.internal), redirects followed by
// hand with every hop checked, at most 3.
import { lookup } from "node:dns/promises";
import { isIP } from "node:net";

type FetchFn = (url: string, init?: RequestInit) => Promise<Response>;
const MAX_REDIRECTS = 3;

export function isPublicAddress(ip: string): boolean {
  const v4 = ip.startsWith("::ffff:") ? ip.slice(7) : ip;
  if (isIP(v4) === 4) {
    const [a, b] = v4.split(".").map(Number);
    if (a === 0 || a === 10 || a === 127 || a >= 224) return false;
    if (a === 169 && b === 254) return false;
    if (a === 172 && b >= 16 && b <= 31) return false;
    if (a === 192 && b === 168) return false;
    if (a === 100 && b >= 64 && b <= 127) return false; // carrier-grade NAT
    return true;
  }
  const s = ip.toLowerCase();
  if (s === "::" || s === "::1") return false;
  if (/^f[cd]/.test(s) || /^fe[89ab]/.test(s)) return false; // unique-local, link-local
  return isIP(s) === 6;
}

async function assertPublic(raw: string): Promise<URL> {
  const u = new URL(raw);
  if (u.protocol !== "https:") throw new Error("Only https URLs are fetched");
  const host = u.hostname.replace(/^\[|\]$/g, "").toLowerCase();
  if (host === "localhost" || /\.(localhost|internal|local)$/.test(host)) throw new Error("Internal host");
  const addrs = isIP(host) ? [{ address: host }] : await lookup(host, { all: true });
  if (!addrs.length || !addrs.every((a) => isPublicAddress(a.address))) throw new Error("Not a public address");
  return u;
}

export async function safeFetch(url: string, init: RequestInit = {}, fetchFn: FetchFn = fetch): Promise<Response> {
  let current = url;
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    await assertPublic(current);
    const res = await fetchFn(current, { ...init, redirect: "manual" });
    const location = res.status >= 300 && res.status < 400 ? res.headers.get("location") : null;
    if (!location) return res;
    current = new URL(location, current).toString();
  }
  throw new Error("Too many redirects");
}
