# Social OAuth connections: LinkedIn, Pinterest, X, WordPress.com, Blogger, Tumblr

**Date:** 2026-11-25 · **Status:** built on `staging` (not deployed), awaiting each platform's developer app

## Why

Bryce is applying for API access on LinkedIn (including company pages), Pinterest, X, WordPress.com, Blogger and Tumblr with MagnetOS as the app. The platforms want a redirect URL and, for review, a working demo of connect + post. Until now LinkedIn, X and Pinterest were Manual channels (copy, post by hand, Mark as posted), and the three blog platforms didn't exist.

## Goals / non-goals

- Goals: per-client connect (Blog settings → Other accounts), publish the blog's channel text through the existing Approve / Post now / auto-publish path, placements and CSV pick them up, white-label clients refused.
- Non-goals: video to these networks, analytics, Telegra.ph / Dev.to / Hashnode (API-key platforms, later), Medium (closed to new tokens), Threads / TikTok / Meta (GHL or the Meta connector covers them).

## Approaches considered

1. **One generic connection + provider registry (chosen).** One `SocialConnection` table (client × provider), one pair of routes `/api/integrations/[provider]/connect` and `/oauth/callback`, one `SocialProvider` interface per network, one blog `ChannelConnector` factory. Adding a network = one provider file.
2. One model + route set per network, copying `MetaConnection`. Six near-identical copies; rejected.
3. Vendor an open-source scheduler (Postiz, Postbase: AGPL-3.0; OpenPost: Go; TryPost: PHP). License or stack mismatch, and our connector interface already exists; rejected.

## Design

- **Model** `SocialConnection` (migration `20261125000000_social_oauth_connections`): provider, account id/name, target id/name/url (LinkedIn member or organization URN, Pinterest board, blog), AES-encrypted access + refresh tokens, `expiresAt`, `lastError`. The same migration adds `WORDPRESS_COM`, `BLOGGER`, `TUMBLR` to `SocialChannel`.
- **Connect:** `GET /api/integrations/<provider>/connect?clientAccountId=` (team only) → provider consent → `GET /api/integrations/<provider>/oauth/callback`. State is the purpose-bound HMAC state (`social:<provider>`), bound to client + user. X uses PKCE; the verifier rides in a 10-minute httpOnly cookie scoped to the callback path. One target → saved; several → the row shows a picker. Static routes (meta, youtube, crm, google) keep precedence.
- **Redirect URLs to register:** `https://magnetos.io/api/integrations/{linkedin|pinterest|x|wordpresscom|blogger|tumblr}/oauth/callback`.
- **Tokens:** `freshAccessToken` refreshes 5 minutes before expiry and saves (rotated refresh tokens too). A 401 / `invalid_grant` marks the row "Reconnect <provider>".
- **Publishing:** `socialOAuthConnector(channel)` in `src/lib/blog/channels/social-oauth.ts`.
  - LinkedIn: `POST /rest/posts` (`LinkedIn-Version` = `LINKEDIN_API_VERSION`, default 202609), article card when the post is live, else the featured image via the Images API, else text. Text escaped for "little text". Company pages need `LINKEDIN_COMPANY_PAGES=1` (Community Management API approval); without it only the member profile is offered.
  - Pinterest: a Pin on the picked board with the featured image (required) and the post link. `PINTEREST_API_BASE` switches to the sandbox for trial apps.
  - X: text + link (fits 280, links count 23).
  - WordPress.com / Blogger / Tumblr ("syndication channels"): the writer drafts a 150–300 word standalone summary (context `hint`), MagnetOS posts it with the post title and "Read the full article" linking back.
- **UI:** Blog settings → Other accounts (`SocialConnectRows`), toast on return (`SocialConnectToast`). The post panel's Post now works for every channel the client had connected when the post was written (Manual rows keep Copy).

## White label

1. **Whose accounts?** These are Magnet's developer apps. A white-label client can't connect (connect + callback redirect with `white_label`), `isConnected` is false and `publish` throws, so its channel texts stay Manual drafts. If an agency wants this, it needs its own apps on `AgencyConnection` (not built).
2. **Reaches the client?** Nothing is sent to the client; posts go to accounts the team connected.
3. **Per-agency feature?** No new key; it lives under `tool:content` / the blog automation.
4. **Data:** no magnet DB reads or writes.
5. **Team view:** unchanged (Tools → Content follows the agency switcher).
6. **Agents:** no new MCP tools.
7. **Tests:** `src/lib/social/__tests__/social.test.ts` has the house-client post and the white-label refusal (nothing sent).

## Left for later

- Agency-owned apps for white-label clients.
- Images for X (media upload v2) and Tumblr.
- Telegra.ph / Dev.to / Hashnode API-key channels.
