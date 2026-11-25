// LinkedIn: posts as the signed-in member, or as a company page they administer
// (Community Management API: needs LinkedIn's approval, so it's behind
// LINKEDIN_COMPANY_PAGES=1; without it only the member's own profile is offered).
// Posts API: POST /rest/posts with a monthly LinkedIn-Version.
import { socialFetch, tokenSetFrom } from "../http";
import type { SocialProvider } from "../types";

const LABEL = "LinkedIn";
const API = "https://api.linkedin.com";
const version = () => process.env.LINKEDIN_API_VERSION || "202609";
const companyPages = () => process.env.LINKEDIN_COMPANY_PAGES === "1";

const restHeaders = () => ({ "LinkedIn-Version": version(), "X-Restli-Protocol-Version": "2.0.0" });

/**
 * LinkedIn "little text": these characters are markup and must be escaped or
 * the post is cut off / rejected. Hashtags then show as plain "#word".
 */
export function escapeLittleText(s: string): string {
  return s.replace(/[\\|{}@[\]()<>#*_~]/g, (c) => `\\${c}`);
}

async function uploadImage(token: string, owner: string, imageUrl: string): Promise<string | null> {
  const img = await fetch(imageUrl, { signal: AbortSignal.timeout(30_000) });
  if (!img.ok) return null;
  const bytes = Buffer.from(await img.arrayBuffer());
  const { body } = await socialFetch<{ value?: { uploadUrl?: string; image?: string } }>(LABEL, `${API}/rest/images?action=initializeUpload`, {
    token,
    headers: restHeaders(),
    json: { initializeUploadRequest: { owner } },
  });
  if (!body.value?.uploadUrl || !body.value.image) return null;
  const put = await fetch(body.value.uploadUrl, {
    method: "PUT",
    headers: { Authorization: `Bearer ${token}` },
    body: bytes,
    signal: AbortSignal.timeout(60_000),
  });
  return put.ok ? body.value.image : null;
}

export const linkedinProvider: SocialProvider = {
  id: "linkedin",
  label: LABEL,
  channel: "LINKEDIN",
  envPrefix: "LINKEDIN",
  targetNoun: "page",
  scopes: () => ["openid", "profile", "w_member_social", ...(companyPages() ? ["r_organization_social", "w_organization_social", "rw_organization_admin"] : [])],
  authUrl: ({ creds, redirectUri, state }) =>
    `https://www.linkedin.com/oauth/v2/authorization?${new URLSearchParams({
      response_type: "code",
      client_id: creds.clientId,
      redirect_uri: redirectUri,
      state,
      scope: linkedinProvider.scopes().join(" "),
    })}`,
  async exchangeCode({ creds, redirectUri, code }) {
    const { body } = await socialFetch<Record<string, string>>(LABEL, "https://www.linkedin.com/oauth/v2/accessToken", {
      form: { grant_type: "authorization_code", code, redirect_uri: redirectUri, client_id: creds.clientId, client_secret: creds.clientSecret },
    });
    return tokenSetFrom(body, LABEL);
  },
  async refresh({ creds, refreshToken }) {
    const { body } = await socialFetch<Record<string, string>>(LABEL, "https://www.linkedin.com/oauth/v2/accessToken", {
      form: { grant_type: "refresh_token", refresh_token: refreshToken, client_id: creds.clientId, client_secret: creds.clientSecret },
    });
    return tokenSetFrom(body, LABEL);
  },
  async account(token) {
    const { body } = await socialFetch<{ sub: string; name?: string }>(LABEL, `${API}/v2/userinfo`, { token });
    return { id: `urn:li:person:${body.sub}`, name: body.name ?? "LinkedIn member" };
  },
  async targets(token, account) {
    const me = { id: account.id, name: `${account.name} (personal profile)`, url: null };
    if (!companyPages()) return [me];
    const { body } = await socialFetch<{ elements?: { organization?: string }[] }>(
      LABEL,
      `${API}/rest/organizationAcls?q=roleAssignee&role=ADMINISTRATOR&state=APPROVED&count=100`,
      { token, headers: restHeaders() }
    );
    const orgs = await Promise.all(
      (body.elements ?? [])
        .map((e) => e.organization)
        .filter((u): u is string => !!u)
        .map(async (urn) => {
          const id = urn.split(":").pop()!;
          const o = await socialFetch<{ localizedName?: string; vanityName?: string }>(LABEL, `${API}/rest/organizations/${id}`, {
            token,
            headers: restHeaders(),
          })
            .then((r) => r.body)
            .catch(() => ({}) as { localizedName?: string; vanityName?: string });
          return { id: urn, name: o.localizedName ?? urn, url: o.vanityName ? `https://www.linkedin.com/company/${o.vanityName}` : null };
        })
    );
    // Company pages first: that's what client posts are for.
    return [...orgs, me];
  },
  async publish(token, target, { text, link, imageUrl, title }) {
    const author = target.targetId;
    const commentary = escapeLittleText(text);
    let content: Record<string, unknown> | undefined;
    if (link) content = { article: { source: link, title: title || link } };
    else if (imageUrl) {
      const image = await uploadImage(token, author, imageUrl).catch(() => null);
      if (image) content = { media: { id: image, ...(title ? { altText: title.slice(0, 120) } : {}) } };
    }
    const { headers } = await socialFetch<unknown>(LABEL, `${API}/rest/posts`, {
      token,
      headers: restHeaders(),
      json: {
        author,
        commentary,
        visibility: "PUBLIC",
        distribution: { feedDistribution: "MAIN_FEED", targetEntities: [], thirdPartyDistributionChannels: [] },
        lifecycleState: "PUBLISHED",
        isReshareDisabledByAuthor: false,
        ...(content ? { content } : {}),
      },
      timeoutMs: 30_000,
    });
    const id = headers.get("x-restli-id") ?? headers.get("x-linkedin-id") ?? "";
    return { externalId: id, url: id ? `https://www.linkedin.com/feed/update/${id}/` : undefined };
  },
};
