// X: OAuth 2.0 with PKCE, a text post (the link at the end makes the card).
// Pay-per-use API: every post costs credit, so it only goes out on a team click
// or the client's auto-publish, like the other channels.
import { socialFetch, tokenSetFrom } from "../http";
import type { SocialProvider } from "../types";

const LABEL = "X";
const API = "https://api.x.com";
/** X counts every link as 23 characters (t.co). */
const LINK_LENGTH = 23;
const MAX = 280;

/** The drafted text plus the post link, trimmed so the whole thing fits in 280. */
export function composeXText(text: string, link: string | null): string {
  const t = text.trim();
  if (!link) return t.length > MAX ? `${t.slice(0, MAX - 1).trimEnd()}…` : t;
  if (t.includes(link)) return t;
  const room = MAX - LINK_LENGTH - 1;
  const body = t.length > room ? `${t.slice(0, room - 1).trimEnd()}…` : t;
  return `${body}\n${link}`;
}

export const xProvider: SocialProvider = {
  id: "x",
  label: LABEL,
  channel: "X",
  envPrefix: "X",
  usesPkce: true,
  targetNoun: "account",
  scopes: () => ["tweet.read", "tweet.write", "users.read", "offline.access"],
  authUrl: ({ creds, redirectUri, state, codeChallenge }) =>
    `https://x.com/i/oauth2/authorize?${new URLSearchParams({
      response_type: "code",
      client_id: creds.clientId,
      redirect_uri: redirectUri,
      scope: xProvider.scopes().join(" "),
      state,
      code_challenge: codeChallenge ?? "",
      code_challenge_method: "S256",
    })}`,
  async exchangeCode({ creds, redirectUri, code, codeVerifier }) {
    const { body } = await socialFetch<Record<string, string>>(LABEL, `${API}/2/oauth2/token`, {
      basic: { user: creds.clientId, pass: creds.clientSecret },
      form: { grant_type: "authorization_code", code, redirect_uri: redirectUri, code_verifier: codeVerifier ?? "", client_id: creds.clientId },
    });
    return tokenSetFrom(body, LABEL);
  },
  async refresh({ creds, refreshToken }) {
    const { body } = await socialFetch<Record<string, string>>(LABEL, `${API}/2/oauth2/token`, {
      basic: { user: creds.clientId, pass: creds.clientSecret },
      form: { grant_type: "refresh_token", refresh_token: refreshToken, client_id: creds.clientId },
    });
    return tokenSetFrom(body, LABEL);
  },
  async account(token) {
    const { body } = await socialFetch<{ data?: { id: string; username: string } }>(LABEL, `${API}/2/users/me`, { token });
    if (!body.data) throw new Error("X didn't return the account");
    return { id: body.data.id, name: `@${body.data.username}` };
  },
  async targets(_token, account) {
    return [{ id: account.id, name: account.name, url: `https://x.com/${account.name.replace(/^@/, "")}` }];
  },
  async publish(token, target, { text, link }) {
    const { body } = await socialFetch<{ data?: { id: string } }>(LABEL, `${API}/2/tweets`, {
      token,
      json: { text: composeXText(text, link) },
    });
    const id = body.data?.id ?? "";
    const handle = (target.targetUrl ?? "").split("/").pop() || "i/web";
    return { externalId: id, url: id ? `https://x.com/${handle === "i/web" ? "i/web" : handle}/status/${id}` : undefined };
  },
};
