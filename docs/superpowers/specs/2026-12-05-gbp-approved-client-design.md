# GBP through the approved Google Cloud project (short design)

Decided by Jom, 2026-12-05.

## Why

The platform's Google sign-in (`PLATFORM_GOOGLE_CLIENT_*`) lives in a new Cloud project that has no Business Profile API access yet, so every GBP call is refused. The original project behind info@magnetmarketingseo.com (project 254973356176, used before MagnetOS existed) already has Business Profile API access. Access belongs to the project, and every OAuth client inside it shares it.

## What

- **New env:** `PLATFORM_GBP_CLIENT_ID` / `PLATFORM_GBP_CLIENT_SECRET`, an OAuth client created in the approved project, with the platform's two redirect URIs.
- **Every GBP sign-in uses it** when set: an agency's own GBP login, a client's own GBP sign-in link, and their token refreshes (`oauthClientFor("GOOGLE_GBP")`). Unset: the platform client, as before.
  - A GBP grant made on the other client is "reconnect needed" (`googleReconnectNeeded`), so cards ask for a reconnect instead of failing silently.
  - Everything else (Ads, Gmail, Drive, GA, Search Console, agency reporting logins) stays on `PLATFORM_GOOGLE_CLIENT_*`.
- **Platform GBP account:** a second card under Settings → Agencies ("Platform GBP account"), ADMIN only. It signs in through the GBP client with `business.manage` only and is stored as `PlatformConnection` `GOOGLE_GBP`. Jom connects info@magnetmarketingseo.com on it.
  - The grey step for GBP uses this connection when it exists. Otherwise it uses the platform Google account, as before.
- **Not covered:** an agency reporting login is one grant on the platform client for GBP, Ads, GA and Search Console. Its GBP calls keep failing until the platform project gets Business Profile access. Agencies connect their GBP login on its own card for GBP.

## White label

1. **Whose accounts?** The order is unchanged: the client's own login, then the agency's own login, then grey. The grey GBP step now prefers the platform GBP account. A BROKEN login still stops the walk.
2. **Sender:** no email.
3. **Reaches the client?** No new client surface.
   - An account connected on the card shows up as a manager on the Business Profiles it manages, and the business owner can see that address.
   - Jom accepted that info@magnetmarketingseo.com is visible there (2026-12-05).
4. **Tenancy:** team-only settings card and admin routes; no portal code.
5. **Per-agency feature:** none new.
6. **Data:** no magnet DB. Only an OAuth client from a Cloud project; no MagnetOS data or tokens.
7. **Tests:** client choice per service, reconnect-needed for GBP grants on the wrong client, grey GBP step preference, and the card's connect / callback state.
