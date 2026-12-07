// The WordPress access row (spec "Verification" → WordPress): the client pastes site URL,
// username and app password; we check them with `GET users/me` (a read, no outbound guard)
// and save them to the blog (and photo) settings. The URL comes from a public page, so the
// server only ever calls public hosts on ports 80/443 (SSRF guard, checked again on the
// resolved addresses before every request). The password is never logged or put on the row.
import { lookup } from "node:dns/promises";
import { isIP } from "node:net";
import prisma from "@/lib/prisma";
import { agencyHasFeature } from "@/lib/agencies/features";
import { encryptKey } from "@/lib/agents/security/crypto";
import { buildBlogConfigPatch, getOrCreateBlogConfig } from "@/lib/blog/config";
import { loadAccessItems } from "./items";
import type { AccessState } from "./types";

const WP_PASSWORD = "That password didn't work";
const WP_ROLE = "Give this user the Editor role";
const WP_UNREACHABLE = "We couldn't reach your site's WordPress";
const WP_HEADER_STRIPPED = "Your site's host blocked the sign-in check. We've let your agency know.";
// Agency detail: WordPress answered 401 `rest_not_logged_in`, i.e. it never saw the Basic auth header.
export const WP_HEADER_STRIPPED_DETAIL = "Your client's host strips the login header (Authorization); ask the host to pass it through";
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
async function assertPublicHost(siteUrl: string): Promise<void> {
  const host = new URL(siteUrl).hostname;
  const addrs = isIP(host) ? [{ address: host }] : await lookupWithin(host);
  if (!addrs.length || addrs.some((a) => privateIp(a.address))) throw new Error("private address");
}

const sameSite = (a: string, b: string) => a.replace(/^www\./, "") === b.replace(/^www\./, "");

/**
 * `GET users/me` with Basic auth. Redirects aren't followed blindly (they would drop or leak
 * the credentials): one hop to the same site (http→https, www or not) is retried there.
 */
async function wpMe(siteUrl: string, authorization: string): Promise<{ res: Response; siteUrl: string }> {
  const get = async (site: string) => {
    await assertPublicHost(site);
    return fetch(`${site}/wp-json/wp/v2/users/me?context=edit`, {
      headers: { Authorization: authorization, Accept: "application/json" },
      redirect: "manual",
      signal: AbortSignal.timeout(15_000),
    });
  };
  const res = await get(siteUrl);
  if (res.status < 300 || res.status >= 400) return { res, siteUrl };
  const location = res.headers.get("location") ?? "";
  const next = location ? new URL(location, siteUrl) : null;
  const nextSite = next ? normalizeWpUrl(`${next.origin}${next.pathname.split("/wp-json")[0]}`) : null;
  if (!nextSite || nextSite === siteUrl || !sameSite(new URL(nextSite).host, new URL(siteUrl).host)) throw new Error("redirect");
  return { res: await get(nextSite), siteUrl: nextSite };
}

/** Blog settings always; Photo settings too when the agency has the photos tool or automation. */
export async function saveWordPressCreds(
  clientAccountId: string,
  creds: { siteUrl: string; username: string; appPassword: string },
): Promise<void> {
  await getOrCreateBlogConfig(clientAccountId);
  await prisma.blogAutomationConfig.update({
    where: { clientAccountId },
    data: buildBlogConfigPatch({ wpSiteUrl: creds.siteUrl, wpUsername: creds.username, wpAppPassword: creds.appPassword }),
  });
  const client = await prisma.clientAccount.findUnique({
    where: { id: clientAccountId },
    select: { agency: { select: { kind: true, features: true } } },
  });
  const agency = client?.agency;
  if (agency && (agencyHasFeature(agency, "tool:photos") || agency.features.some((f) => f.startsWith("automation:photo")))) {
    const data = { wpSiteUrl: creds.siteUrl, wpUsername: creds.username.trim(), wpAppPasswordEnc: encryptKey(creds.appPassword.trim()) };
    await prisma.photoAutomationConfig.upsert({ where: { clientAccountId }, create: { clientAccountId, ...data }, update: data });
  }
}

/** The client's WordPress app password, checked with `GET users/me` (a read). Never logged or stored on the row. */
export async function submitWordPress(
  clientAccountId: string,
  input: { siteUrl: string; username: string; appPassword: string },
): Promise<{ ok: true } | { ok: false; error: string }> {
  const client = await prisma.clientAccount.findUnique({ where: { id: clientAccountId }, select: { agencyId: true } });
  if (!client) return { ok: false, error: "Not found" };
  const view = (await loadAccessItems(client.agencyId, clientAccountId)).find((v) => v.item === "WORDPRESS");
  if (!view || view.state === "OFF") return { ok: false, error: "Not available" };
  if (view.state === "DONE") return { ok: false, error: "This is already set up. Ask your agency if it needs to change." };

  let siteUrl = normalizeWpUrl(input.siteUrl);
  if (!siteUrl) return { ok: false, error: "Enter your website address, like example.com" };
  const username = (input.username ?? "").trim();
  const appPassword = (input.appPassword ?? "").trim();
  if (!username || !appPassword) return { ok: false, error: "Enter your WordPress username and app password" };

  const now = new Date();
  const mark = (state: AccessState, detail: string | null) =>
    prisma.clientAccessItem.updateMany({
      // Submitting un-skips a row the client had skipped; DONE and the agency's OFF stay.
      where: { clientAccountId, item: "WORDPRESS", state: { notIn: ["DONE", "OFF"] } },
      data: { state, detail, checkedAt: now, doneAt: state === "DONE" ? now : null, skippedByClient: false },
    });

  let res: Response;
  try {
    ({ res, siteUrl } = await wpMe(siteUrl, `Basic ${Buffer.from(`${username}:${appPassword}`).toString("base64")}`));
  } catch {
    await mark("PROBLEM", "WordPress site not reachable");
    return { ok: false, error: WP_UNREACHABLE };
  }
  if (res.status === 401) {
    // `rest_not_logged_in` = WordPress saw no login at all: the host dropped the Authorization header.
    let code = "";
    try {
      code = String(((await res.json()) as { code?: unknown })?.code ?? "");
    } catch {
      code = "";
    }
    if (code === "rest_not_logged_in") {
      await mark("PROBLEM", WP_HEADER_STRIPPED_DETAIL);
      return { ok: false, error: WP_HEADER_STRIPPED };
    }
    await mark("WAITING", "WordPress password didn't work");
    return { ok: false, error: WP_PASSWORD };
  }
  let roles: string[] = [];
  try {
    if (!res.ok) throw new Error(String(res.status));
    const body = (await res.json()) as { roles?: unknown };
    roles = Array.isArray(body.roles) ? body.roles.map(String) : [];
  } catch {
    await mark("PROBLEM", `WordPress REST API not available (${res.status})`);
    return { ok: false, error: WP_UNREACHABLE };
  }
  if (!roles.includes("editor") && !roles.includes("administrator")) {
    await mark("WAITING", "WordPress user isn't an Editor");
    return { ok: false, error: WP_ROLE };
  }
  await saveWordPressCreds(clientAccountId, { siteUrl, username, appPassword });
  await mark("DONE", null);
  return { ok: true };
}
