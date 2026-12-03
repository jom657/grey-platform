// Facebook Login for a client's Page + linked Instagram account. The team signs
// in with a Facebook account that has a role on the client's Page; the code
// becomes a long-lived user token, and each Page's token derived from it does
// not expire (until a password change, a lost Page role or app removal).
import { graphFetch, graphVersion } from "@/lib/meta/graph";
import { metaErrorFrom } from "@/lib/meta/errors";

export const META_SCOPES = [
  "pages_show_list",
  "pages_read_engagement",
  "pages_manage_posts",
  "business_management",
  "instagram_basic",
  "instagram_content_publish",
];

/** OAuth state purpose for an agency's own Facebook login (agency page Meta card). */
export const AGENCY_META_PURPOSE = "agency-meta";

export type MetaPage = {
  id: string;
  name: string;
  picture: string | null;
  accessToken: string;
  igUserId: string | null;
  igUsername: string | null;
};

function appCreds() {
  const id = process.env.PLATFORM_META_APP_ID;
  const secret = process.env.PLATFORM_META_APP_SECRET;
  if (!id || !secret) throw Object.assign(new Error("Facebook isn't set up yet"), { code: "NOT_CONFIGURED" });
  return { id, secret };
}

export function metaRedirectUri(): string {
  return `${(process.env.NEXT_PUBLIC_APP_URL ?? "").replace(/\/+$/, "")}/api/integrations/meta/oauth/callback`;
}

export function buildMetaAuthUrl(state: string): string {
  const qs = new URLSearchParams({
    client_id: appCreds().id,
    redirect_uri: metaRedirectUri(),
    state,
    scope: META_SCOPES.join(","),
    response_type: "code",
  });
  return `https://www.facebook.com/${graphVersion()}/dialog/oauth?${qs}`;
}

async function tokenCall(params: Record<string, string>): Promise<string> {
  const { id, secret } = appCreds();
  const qs = new URLSearchParams({ client_id: id, client_secret: secret, ...params });
  const res = await fetch(`https://graph.facebook.com/${graphVersion()}/oauth/access_token?${qs}`, {
    signal: AbortSignal.timeout(15_000),
  });
  const body = (await res.json().catch(() => ({}))) as { access_token?: string; error?: unknown };
  if (!res.ok || body.error || !body.access_token) throw metaErrorFrom(res.status, body);
  return body.access_token;
}

/** Login code → short-lived user token → long-lived (60-day) user token. */
export async function exchangeCodeForUserToken(code: string): Promise<string> {
  const short = await tokenCall({ redirect_uri: metaRedirectUri(), code });
  return tokenCall({ grant_type: "fb_exchange_token", fb_exchange_token: short });
}

type AccountsResponse = {
  data?: {
    id: string;
    name?: string;
    access_token?: string;
    picture?: { data?: { url?: string } };
    instagram_business_account?: { id?: string; username?: string };
  }[];
};

/** Pages the signed-in account manages, with their Page tokens and linked Instagram accounts. */
export async function listPages(userToken: string): Promise<MetaPage[]> {
  const body = await graphFetch<AccountsResponse>("/me/accounts", {
    token: userToken,
    params: { fields: "id,name,access_token,picture{url},instagram_business_account{id,username}", limit: "100" },
  });
  return (body.data ?? [])
    .filter((p) => p.access_token)
    .map((p) => ({
      id: p.id,
      name: p.name ?? p.id,
      picture: p.picture?.data?.url ?? null,
      accessToken: p.access_token!,
      igUserId: p.instagram_business_account?.id ?? null,
      igUsername: p.instagram_business_account?.username ?? null,
    }));
}
