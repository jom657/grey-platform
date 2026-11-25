// Blogger (Google): its own OAuth client (GOOGLE_BLOGGER_CLIENT_ID/SECRET, same
// Google Cloud project is fine) with the `blogger` scope. The team picks one of
// the signed-in account's blogs. The post is the writer's summary + a link back.
import { socialFetch, syndicationHtml, tokenSetFrom } from "../http";
import type { SocialProvider } from "../types";

const LABEL = "Blogger";
const API = "https://www.googleapis.com/blogger/v3";

export const bloggerProvider: SocialProvider = {
  id: "blogger",
  label: LABEL,
  channel: "BLOGGER",
  envPrefix: "GOOGLE_BLOGGER",
  targetNoun: "blog",
  scopes: () => ["https://www.googleapis.com/auth/blogger"],
  authUrl: ({ creds, redirectUri, state }) =>
    `https://accounts.google.com/o/oauth2/v2/auth?${new URLSearchParams({
      client_id: creds.clientId,
      redirect_uri: redirectUri,
      response_type: "code",
      scope: bloggerProvider.scopes().join(" "),
      access_type: "offline",
      prompt: "consent",
      include_granted_scopes: "true",
      state,
    })}`,
  async exchangeCode({ creds, redirectUri, code }) {
    const { body } = await socialFetch<Record<string, string>>(LABEL, "https://oauth2.googleapis.com/token", {
      form: { code, client_id: creds.clientId, client_secret: creds.clientSecret, redirect_uri: redirectUri, grant_type: "authorization_code" },
    });
    return tokenSetFrom(body, LABEL);
  },
  async refresh({ creds, refreshToken }) {
    const { body } = await socialFetch<Record<string, string>>(LABEL, "https://oauth2.googleapis.com/token", {
      form: { refresh_token: refreshToken, client_id: creds.clientId, client_secret: creds.clientSecret, grant_type: "refresh_token" },
    });
    return tokenSetFrom(body, LABEL);
  },
  async account(token) {
    const { body } = await socialFetch<{ id: string; displayName?: string }>(LABEL, `${API}/users/self`, { token });
    return { id: body.id, name: body.displayName ?? "Blogger user" };
  },
  async targets(token) {
    const { body } = await socialFetch<{ items?: { id: string; name: string; url: string }[] }>(LABEL, `${API}/users/self/blogs`, { token });
    return (body.items ?? []).map((b) => ({ id: b.id, name: b.name, url: b.url }));
  },
  async publish(token, target, { text, link, title }) {
    const { body } = await socialFetch<{ id: string; url?: string }>(LABEL, `${API}/blogs/${target.targetId}/posts/`, {
      token,
      json: { kind: "blogger#post", title: title || text.slice(0, 70), content: syndicationHtml(text, link, title) },
      timeoutMs: 30_000,
    });
    return { externalId: body.id, url: body.url };
  },
};
