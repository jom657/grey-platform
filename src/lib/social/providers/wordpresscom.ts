// WordPress.com (not self-hosted WordPress, which the blog already publishes to
// with an application password). The user picks one blog on WordPress.com's own
// consent screen; the token is for that blog only and doesn't expire.
// The post is the writer's summary + "Read the full article" linking back.
import { socialFetch, syndicationHtml, tokenSetFrom } from "../http";
import type { SocialProvider } from "../types";

const LABEL = "WordPress.com";
const API = "https://public-api.wordpress.com";

export const wordpressComProvider: SocialProvider = {
  id: "wordpresscom",
  label: LABEL,
  channel: "WORDPRESS_COM",
  envPrefix: "WPCOM",
  targetNoun: "blog",
  scopes: () => [],
  authUrl: ({ creds, redirectUri, state }) =>
    `${API}/oauth2/authorize?${new URLSearchParams({ client_id: creds.clientId, redirect_uri: redirectUri, response_type: "code", state })}`,
  async exchangeCode({ creds, redirectUri, code }) {
    const { body } = await socialFetch<Record<string, string>>(LABEL, `${API}/oauth2/token`, {
      form: { client_id: creds.clientId, client_secret: creds.clientSecret, redirect_uri: redirectUri, code, grant_type: "authorization_code" },
    });
    const t = tokenSetFrom(body, LABEL);
    return { ...t, expiresIn: null, extra: { blogId: String(body.blog_id ?? ""), blogUrl: String(body.blog_url ?? "") } };
  },
  async account(token) {
    const { body } = await socialFetch<{ ID?: number; display_name?: string; username?: string }>(LABEL, `${API}/rest/v1.1/me`, { token });
    return { id: String(body.ID ?? ""), name: body.display_name || body.username || "WordPress.com user" };
  },
  async targets(token, _account, tokens) {
    const blogId = tokens.extra?.blogId;
    if (!blogId) return [];
    const { body } = await socialFetch<{ ID?: number; name?: string; URL?: string }>(LABEL, `${API}/rest/v1.1/sites/${blogId}`, { token }).catch(() => ({
      body: { ID: Number(blogId), name: tokens.extra?.blogUrl, URL: tokens.extra?.blogUrl },
    }));
    return [{ id: String(body.ID ?? blogId), name: body.name || body.URL || blogId, url: body.URL ?? tokens.extra?.blogUrl ?? null }];
  },
  async publish(token, target, { text, link, title }) {
    const { body } = await socialFetch<{ ID: number; URL?: string }>(LABEL, `${API}/rest/v1.1/sites/${target.targetId}/posts/new`, {
      token,
      json: { title: title || text.slice(0, 70), content: syndicationHtml(text, link, title), status: "publish" },
      timeoutMs: 30_000,
    });
    return { externalId: String(body.ID), url: body.URL };
  },
};
