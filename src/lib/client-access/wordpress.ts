// The WordPress access row (spec "Verification" → WordPress): the client pastes site URL,
// username and app password; we check them with `GET users/me` (a read, no outbound guard)
// and save them to the blog (and photo) settings. The URL comes from a public page, so the
// server only ever calls public hosts on ports 80/443 (SSRF guard, lib/wordpress/site-guard.ts,
// checked again on the resolved addresses before every request). The password is never logged or put on the row.
import prisma from "@/lib/prisma";
import { agencyHasFeature } from "@/lib/agencies/features";
import { encryptKey } from "@/lib/agents/security/crypto";
import { buildBlogConfigPatch, getOrCreateBlogConfig } from "@/lib/blog/config";
import { assertPublicHost, normalizeWpUrl, sameSite } from "@/lib/wordpress/site-guard";
import { loadAccessItems } from "./items";
import type { AccessState } from "./types";

const WP_PASSWORD = "That password didn't work";
const WP_ROLE = "Give this user the Editor role";
const WP_UNREACHABLE = "We couldn't reach your site's WordPress";
const WP_HEADER_STRIPPED = "Your site's host blocked the sign-in check. We've let your agency know.";
// Agency detail: WordPress answered 401 `rest_not_logged_in`, i.e. it never saw the Basic auth header.
export const WP_HEADER_STRIPPED_DETAIL = "Your client's host strips the login header (Authorization); ask the host to pass it through";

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
