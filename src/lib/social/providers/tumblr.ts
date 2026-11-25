// Tumblr: OAuth 2 (tokens last ~42 minutes, refreshed with offline_access).
// The team picks one of the account's blogs. NPF post: the title as a heading,
// the writer's summary, then a link block back to the full post.
import { socialFetch, tokenSetFrom } from "../http";
import type { SocialProvider } from "../types";

const LABEL = "Tumblr";
const API = "https://api.tumblr.com/v2";

type TumblrBlog = { name: string; title?: string; url?: string; uuid?: string; primary?: boolean };

export const tumblrProvider: SocialProvider = {
  id: "tumblr",
  label: LABEL,
  channel: "TUMBLR",
  envPrefix: "TUMBLR",
  targetNoun: "blog",
  scopes: () => ["basic", "write", "offline_access"],
  authUrl: ({ creds, redirectUri, state }) =>
    `https://www.tumblr.com/oauth2/authorize?${new URLSearchParams({
      client_id: creds.clientId,
      response_type: "code",
      scope: tumblrProvider.scopes().join(" "),
      state,
      redirect_uri: redirectUri,
    })}`,
  async exchangeCode({ creds, redirectUri, code }) {
    const { body } = await socialFetch<Record<string, string>>(LABEL, `${API}/oauth2/token`, {
      form: { grant_type: "authorization_code", code, client_id: creds.clientId, client_secret: creds.clientSecret, redirect_uri: redirectUri },
    });
    return tokenSetFrom(body, LABEL);
  },
  async refresh({ creds, refreshToken }) {
    const { body } = await socialFetch<Record<string, string>>(LABEL, `${API}/oauth2/token`, {
      form: { grant_type: "refresh_token", refresh_token: refreshToken, client_id: creds.clientId, client_secret: creds.clientSecret },
    });
    return tokenSetFrom(body, LABEL);
  },
  async account(token) {
    const { body } = await socialFetch<{ response?: { user?: { name: string } } }>(LABEL, `${API}/user/info`, { token });
    const name = body.response?.user?.name;
    if (!name) throw new Error("Tumblr didn't return the account");
    return { id: name, name };
  },
  async targets(token) {
    const { body } = await socialFetch<{ response?: { user?: { blogs?: TumblrBlog[] } } }>(LABEL, `${API}/user/info`, { token });
    const blogs = body.response?.user?.blogs ?? [];
    return [...blogs]
      .sort((a, b) => Number(!!b.primary) - Number(!!a.primary))
      .map((b) => ({ id: b.uuid ?? b.name, name: b.title ? `${b.title} (${b.name})` : b.name, url: b.url ?? `https://${b.name}.tumblr.com/` }));
  },
  async publish(token, target, { text, link, title }) {
    const content: Record<string, unknown>[] = [];
    if (title) content.push({ type: "text", subtype: "heading1", text: title });
    for (const p of text.split(/\n\s*\n/).map((s) => s.trim()).filter(Boolean)) content.push({ type: "text", text: p });
    if (link) content.push({ type: "link", url: link, ...(title ? { title } : {}) });
    const { body } = await socialFetch<{ response?: { id?: string; id_string?: string } }>(
      LABEL,
      `${API}/blog/${encodeURIComponent(target.targetId)}/posts`,
      { token, json: { content, state: "published" }, timeoutMs: 30_000 }
    );
    const id = body.response?.id_string ?? String(body.response?.id ?? "");
    const base = (target.targetUrl ?? "").replace(/\/+$/, "");
    return { externalId: id, url: id && base ? `${base}/post/${id}` : undefined };
  },
};
