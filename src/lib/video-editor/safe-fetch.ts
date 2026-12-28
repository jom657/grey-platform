// Fetch a URL that came from untrusted data (a client's site, its JSON-LD, a typed
// logo link) from our server: https only, public addresses only, redirects followed by
// hand with every hop checked, at most 3. The address rules are the shared guard's
// (src/lib/wordpress/site-guard.ts).
import { fetchPublicPage, privateIp } from "@/lib/wordpress/site-guard";

type FetchFn = (url: string, init?: RequestInit) => Promise<Response>;

export const isPublicAddress = (ip: string): boolean => !privateIp(ip);

export async function safeFetch(url: string, init: RequestInit = {}, fetchFn: FetchFn = fetch): Promise<Response> {
  return fetchPublicPage(url, init, { maxRedirects: 3, httpsOnly: true, fetchFn });
}
