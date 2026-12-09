/** One site key: scheme, lowercase host, port, path without trailing slashes. Null when it isn't a URL. */
function siteKey(raw: string): string | null {
  try {
    const u = new URL(raw.trim());
    if (u.protocol !== "https:" && u.protocol !== "http:") return null;
    return `${u.protocol}//${u.hostname.toLowerCase()}:${u.port}${u.pathname.replace(/\/+$/, "")}`;
  } catch {
    return null;
  }
}

/**
 * Whether two WordPress site URLs are the same site (trim, host case and trailing slashes ignored).
 * A saved app password may only ever be sent to the site it was saved for.
 */
export function sameWpSite(a: string, b: string): boolean {
  const ka = siteKey(a);
  return ka !== null && ka === siteKey(b);
}
