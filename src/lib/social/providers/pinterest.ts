// Pinterest: a Pin on the board the team picks, with the post's featured image
// and a link to the live post. Trial-access apps may only write to the sandbox:
// set PINTEREST_API_BASE=https://api-sandbox.pinterest.com until Standard access.
import { socialFetch, tokenSetFrom } from "../http";
import type { SocialProvider } from "../types";

const LABEL = "Pinterest";
const api = () => (process.env.PINTEREST_API_BASE || "https://api.pinterest.com").replace(/\/+$/, "");

export const pinterestProvider: SocialProvider = {
  id: "pinterest",
  label: LABEL,
  channel: "PINTEREST",
  envPrefix: "PINTEREST",
  targetNoun: "board",
  scopes: () => ["boards:read", "pins:read", "pins:write", "user_accounts:read"],
  authUrl: ({ creds, redirectUri, state }) =>
    `https://www.pinterest.com/oauth/?${new URLSearchParams({
      client_id: creds.clientId,
      redirect_uri: redirectUri,
      response_type: "code",
      scope: pinterestProvider.scopes().join(","),
      state,
    })}`,
  async exchangeCode({ creds, redirectUri, code }) {
    const { body } = await socialFetch<Record<string, string>>(LABEL, `${api()}/v5/oauth/token`, {
      basic: { user: creds.clientId, pass: creds.clientSecret },
      form: { grant_type: "authorization_code", code, redirect_uri: redirectUri },
    });
    return tokenSetFrom(body, LABEL);
  },
  async refresh({ creds, refreshToken }) {
    const { body } = await socialFetch<Record<string, string>>(LABEL, `${api()}/v5/oauth/token`, {
      basic: { user: creds.clientId, pass: creds.clientSecret },
      form: { grant_type: "refresh_token", refresh_token: refreshToken },
    });
    return tokenSetFrom(body, LABEL);
  },
  async account(token) {
    const { body } = await socialFetch<{ username?: string; id?: string }>(LABEL, `${api()}/v5/user_account`, { token });
    return { id: body.id ?? body.username ?? "", name: body.username ?? "Pinterest account" };
  },
  async targets(token, account) {
    const { body } = await socialFetch<{ items?: { id: string; name: string }[] }>(LABEL, `${api()}/v5/boards?page_size=100`, { token });
    return (body.items ?? []).map((b) => ({ id: b.id, name: b.name, url: `https://www.pinterest.com/${account.name}/` }));
  },
  async publish(token, target, { text, link, imageUrl, title }) {
    if (!imageUrl) throw new Error("Pinterest needs a featured image on the post");
    const { body } = await socialFetch<{ id: string }>(LABEL, `${api()}/v5/pins`, {
      token,
      json: {
        board_id: target.targetId,
        title: (title ?? "").slice(0, 100) || undefined,
        description: text.slice(0, 500),
        ...(link ? { link } : {}),
        media_source: { source_type: "image_url", url: imageUrl },
      },
      timeoutMs: 30_000,
    });
    return { externalId: body.id, url: `https://www.pinterest.com/pin/${body.id}/` };
  },
};
