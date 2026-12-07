# Client access page

**Date:** 2026-12-07 · **Status:** draft for Jom's approval · Build list item 1 (Jom, 2026-12-05)

## Why

Ben wants to onboard about 75 businesses at once. Today each client's access is chased by hand: someone emails instructions, waits, then checks Google by hand and links the property. The access page lets a client grant the agency's login access to everything we need from their phone, through their own invites (no passwords shared), and each row turns done by itself once the agency can actually see the account. It is what Leadsie and Agency SEO's "client grants access through their own invites" do, inside the platform and in the agency's name only.

Success: an agency sends 75 links, clients tick through them, and the agency's board shows who is done without anyone opening Google.

## Goals

- One secret link per client, in the agency's name only (logo, name, accent; nothing else).
- Five rows: Business Profile manager, Search Console user, GA4 user, Google Ads manager link, WordPress user.
- Each row: short step-by-step instructions plus the exact email or manager id to invite, with a copy button.
- Each row is verified against the agency's real access and turns done by itself. Where exactly one matching property appears, it is linked to the client (same rules as Add clients).
- Progress on the agency's client board (new Access column) and an Access panel on the client page (team and portal). The agency can copy the link, email it, turn rows off, and make a new link.
- Works on a 375 px phone, in light and dark.

## Non-goals

- No OAuth on this page ("sign in with Google"): that's the existing per-client sign-in link, and it shows Google's consent screen with the platform name.
- No Meta, HighLevel, CallRail, LSA-specific or website-hosting rows (later, if asked).
- No background re-check job: checks run when someone opens or taps (schedulers are off before switch-over anyway).
- No bulk "send 75 links" button in this build (the board's Access column plus copy/email per client is enough to start; easy follow-up).

## Anti-goals (a failure even if it works)

- The client sees "Magnet", "MagnetOS", "Reporting CEO", the platform name, `reporting.ceo` in page text, or `info@team.marketing`.
- The page shows the platform's shared (grey) Google account or the grey Ads manager as the address to invite.
- A token, or a guessed client id, shows or changes another client's or another agency's rows.
- Anything is sent (email, Ads link request, GBP invitation accept, WordPress write) while `OUTBOUND_MODE=off`.

## Decisions (Jom, 2026-12-07)

1. **No own login → the row waits.** When the agency has no own login for a row, the client sees "Your agency is still setting this up" (no address) and the agency's panel says which login to connect. The grey account is never shown on this page.
2. **WordPress = Application Password.** The client adds a WordPress user for the agency's email, creates an Application Password for that user (revocable, not their own password), and pastes the site URL, username and app password. We check it automatically; on success it also fills the client's blog WordPress settings.
3. **Approach A** (below): a new per-client access link and page.
4. **Ads: both, manager first.** Own Ads manager connected → manager-link request the client accepts; otherwise the client invites the agency's reporting email as an Ads user.

## Approaches

- **A. New per-client access link and page (chosen).** New `/access/[token]` route, token like report links, per-row state table, checks on demand. Per-client, so it can verify and track progress.
- **B. Add the rows to the intake form (`/start/[agencyToken]`).** Ruled out: one link per agency for new businesses; it doesn't know which client is looking, so it can't verify or track.
- **C. Reuse per-client Google sign-in links (OAuth).** Ruled out: shows the platform's name on Google's consent screen, and Jom chose invites.

## The design

### Which address each row shows ("grant-to login")

One function, `accessTargets(agencyId)` in `src/lib/client-access/targets.ts`, decides each row's login. Only the agency's **own** logins count (decision 1):

| Row | Login (first that is CONNECTED) | Shown to client | Verified with |
|---|---|---|---|
| Business Profile | oldest CONNECTED `AgencyGoogleLogin` (reporting login) | its email, "as a Manager" | the same login |
| Search Console | oldest CONNECTED reporting login | its email, "as a Restricted user" (Full also fine) | the same login |
| GA4 | oldest CONNECTED reporting login | its email, "Viewer" | the same login |
| Google Ads, **manager mode** | `AgencyConnection` GOOGLE_ADS with a `managerCustomerId` | the client types their customer id; we send the link request; client accepts it | link status from the same manager |
| Google Ads, **email mode** (no own Ads manager) | oldest CONNECTED reporting login | its email, "Read only" (Standard/Admin also fine) | the same login (`listAccessibleCustomers`) |
| WordPress | the agency's notification address: `Agency.replyToEmail` | that email, "role Editor" (Administrator also fine) | the pasted app password |

- Why not the agency's `AgencyConnection` GOOGLE_GBP for Business Profile: that grant stores no email (its scope has no `openid email`; `src/app/api/integrations/google/oauth/callback/route.ts`), so there's no address to show. The reporting login covers GBP, GA, GSC and Ads in one grant (`REPORTING_SCOPES`). *(Claude's call.)*
- Ads (Jom, 2026-12-07: "both, manager first"): manager mode when the agency has its own Ads manager connected, otherwise email mode. The client sees one of the two, never both.
- A BROKEN own login does not fall back: the row waits and the agency panel says "reconnect".
- Login steps reuse `resolveLogin` pinned to the AGENCY step (`agencyLoginId` for a reporting login; `pinned: "AGENCY"` for the Ads manager), then `resolvedLoginFrom(walked, service)` to get the `ResolvedLogin` the listers take, exactly as `src/lib/agency-workspace/lister.ts` does. Token refresh and BROKEN marking are unchanged. No new resolver.
- Feature keys *(Claude's call)*: GSC and GA rows need `tool:analytics`. GBP is offered with `tool:gbp` **or** `tool:analytics`, Ads with `tool:lsa` **or** `tool:analytics` (both feed analytics; onboarding is analytics first). WordPress needs the blog or photos automation (builder: confirm the exact keys in `src/lib/agencies/features.ts`). A row whose feature is off isn't shown to the client.
- No `replyToEmail` → the WordPress row waits like any other.

### Data

New models (migration on `platform_*` only):

```prisma
// Secret per-client access link (token stored hashed). One live link per client.
model ClientAccessLink {
  id              String        @id @default(cuid())
  clientAccountId String
  clientAccount   ClientAccount @relation(fields: [clientAccountId], references: [id], onDelete: Cascade)
  agencyId        String
  tokenHash       String        @unique
  tokenEnc        String        @db.Text // encrypted token, so the agency can copy the link again
  createdById     String
  createdAt       DateTime      @default(now())
  revokedAt       DateTime?
  lastOpenedAt    DateTime?
  @@index([clientAccountId])
}

// One row per (client, item): GBP | GSC | GA | ADS | WORDPRESS.
model ClientAccessItem {
  id              String        @id @default(cuid())
  clientAccountId String
  clientAccount   ClientAccount @relation(fields: [clientAccountId], references: [id], onDelete: Cascade)
  item            String
  state           String        @default("WAITING") // WAITING | DONE | NEEDS_PICK | INVITE_PENDING | PROBLEM | SKIPPED | OFF
  detail          String?       // short plain reason shown to the agency (never a token or password)
  adsCustomerId   String?       // ADS: the id the client typed
  doneAt          DateTime?
  checkedAt       DateTime?
  skippedByClient Boolean       @default(false)
  updatedAt       DateTime      @updatedAt
  @@unique([clientAccountId, item])
}
```

- `ClientAccessLink` is `PLATFORM_ONLY_MODELS` (like `ClientReportLink`; callers authorize the agency first). `ClientAccessItem` is in `TENANT_MODELS` via `clientAccount` (like `ClientReportNote`), so portal code reads it through `tenantDb(agencyId)`.
- Tokens: `issueAccessLink` in `src/lib/client-access/links.ts`, same pattern as `src/lib/reports/links.ts` (32 random bytes base64url, sha256 stored, shown once). Issuing a new link revokes the client's open one in the same transaction. No expiry (revocable); a client that is ARCHIVED or whose link is revoked gets the neutral "This link is no longer active."
- **Showing the link again:** report links are shown once. For the access link the agency needs to copy it again later, so the token is also stored encrypted (`tokenEnc`, `encryptKey` from `src/lib/agents/security/crypto.ts`) and decrypted only in the agency-side "Copy link" / "Email link" actions. Never returned by the board or any list.
- WordPress credentials go to `BlogAutomationConfig` (`wpSiteUrl`, `wpUsername`, `wpAppPasswordEnc` via the existing config writer in `src/lib/blog/config.ts`, creating the config row if missing), never to `ClientAccessItem`.

### Verification (`src/lib/client-access/verify.ts`)

`checkAccess(clientAccountId, { items?, now })` runs each row's check with that row's grant-to login and writes state. Reads only, except the two marked writes, which go through `assertOutboundAllowed`. Throttle: a row isn't re-checked within 60 s of `checkedAt` (manual "Refresh" from the agency bypasses it, still ≤ 1 per 10 s). Calls per login go through `createLimiter` (`src/lib/platform/limit.ts`). One row failing never fails the others.

Common rule for GBP, GSC, GA ("match"):
1. List what the grant-to login sees (`gbpLocations`, `gscSites`, `gaProperties(login, true)` from `src/lib/platform/visible-properties.ts`).
2. If the client already has an active id for that service and it is in the list → **DONE**.
3. Else take the visible properties that match the client by domain (`normalizeDomain` / `domainsOverlap` from `src/lib/agency-workspace/match.ts`, against `ClientAccount.website`) or, for GBP only, by normalised business name. Drop ids owned by any other client (`anyOwnerOfExternalId`).
   - exactly one → link it with `addClientDataSourceId` → **DONE**. Pinning *(Claude's call)*: pinning is per client per service (`ClientDataSource.agencyLoginId` / `pinned`). If the client has no other active id for that service, pin the data source to this login (`agencyLoginId`, as `create-and-link.ts:105` does). If it already has active ids on a different login, don't re-pin and don't link: the row becomes **NEEDS_PICK** with detail "Already linked through another login", so existing ids never move;
   - more than one → **NEEDS_PICK** (agency picks on the existing Data sources card, which then makes the row DONE on the next check);
   - none → **WAITING**.
4. A login error → **PROBLEM** with a plain reason for the agency ("Search Console login needs reconnecting"); the client sees "We're checking this" (never the error).

Per row:
- **GBP.** Business Profile invites must be **accepted** by the invitee. Before step 1, list the grant-to login's pending invitations (Account Management API `accounts.invitations.list` on each account the login has). An invitation whose target matches the client (name or website, same match rule) is accepted with `accounts.invitations.accept`, an outbound write under `assertOutboundAllowed("gbp", …)`. When `OUTBOUND_MODE` refuses it, the row becomes **INVITE_PENDING** ("Invite received: accept it in Business Profile" for the agency; "Received, your agency will confirm it" for the client). After a successful accept, step 1 runs.
- **Search Console.** `gscSites` already drops `siteUnverifiedUser`; Restricted and Full count. Domain properties (`sc-domain:`) match by domain.
- **GA4.** `gaProperties(login, true)` gives each property's web stream URL for the domain match.
- **Ads, email mode.** Same "match" rule with `adsCustomers(login)` on the reporting login (no manager id → `listAccessibleCustomers`). Ads accounts have no website, so the match is: the client's existing active Ads id is visible → DONE; else, if the client typed their customer id on the page (optional field in this mode), that id visible → link it → DONE; else WAITING. No name match for Ads.
- **Ads, manager mode.** The client types their 10-digit customer id (help text: top right of Google Ads). Saving it:
  1. validates it, refuses an id owned by another client (`assertIdFree` logic in `src/lib/platform/ads-link.ts`);
  2. sends a `customerClientLinks:mutate` invitation **from the agency's own manager** (agency token, `login-customer-id` = its manager id), under `assertOutboundAllowed("ads", id)`. Refused → the row stays **WAITING** with detail "Link request not sent yet" and the client sees "We'll send the request shortly; check back later." (before switch-over that is every agency);
  3. on success records the id on the client (`addClientDataSourceId` + `setAdsLinkStatus`, pinned AGENCY), exactly as `sendAdsLinkRequest` does today.
  The check reads the link status from the same manager (`customer_client_link`), stores it with `setAdsLinkStatus`, and is **DONE** when `ACTIVE`. Generalise `ads-link.ts` so send and read take a login (grey or agency) instead of duplicating the GAQL, and export the id-free check; the grey path keeps working unchanged for the team's Data sources card. Known gap, out of scope: the analytics fetch and LSA only wait for ACTIVE on GREY logins, so an agency-manager id that is still PENDING is fetched and fails harmlessly until accepted; the background status refresh stays grey-only.
- **WordPress.** The client pastes site URL, username and app password. `GET {site}/wp-json/wp/v2/users/me?context=edit` with Basic auth (a GET, so no outbound guard). **DONE** when it answers 200 and `roles` includes `editor` or `administrator`; then the credentials are saved to `BlogAutomationConfig` and, when the photos automation is on for the agency, to `PhotoAutomationConfig` too (each keeps its own copy today; `src/lib/blog/config.ts:42-56`). *(Claude's call.)* 401 → client sees "That password didn't work"; wrong role → "Give this user the Editor role"; site not reachable or REST disabled → "We couldn't reach your site's WordPress" and the row is **PROBLEM** for the agency. URL is normalised (https added, trailing slash and `/wp-admin` stripped). A DONE WordPress row can't be overwritten from the page (the agency can reset the row).

Who triggers a check:
- The client page load checks rows that aren't DONE/SKIPPED/OFF (throttled), and each row has "I've done this, check now".
- The agency's client page Access panel loads states and has **Refresh**.
- The board reads stored states only (no Google calls).

### The client's page (`/access/[token]`)

- Public, no login. Added to the client surfaces (`src/lib/platform/client-surface.ts`, public paths in `client-routes.ts`, proxy `no-store` + `X-Robots-Tag: noindex` like `/r/`), so the root layout renders the neutral brand; header shows only the agency's logo or initial and name (`brandForAgency`), agency accent only.
- Rate limited per IP and per token (reuse `src/lib/intake/rate-limit.ts`).
- Layout (phone first):

```
[logo] Acme Marketing
Give Acme Marketing access
Joe's Plumbing · 2 of 5 done
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
✓ Google Business Profile        Done
○ Search Console                 ▾
   1. Open Search Console → Settings → Users and permissions
   2. Add user:  reports@acme.com  [Copy]
   3. Permission: Restricted
   [I've done this, check now]   I don't use this
○ Google Analytics (GA4)         ▸
○ Google Ads                     ▸   (customer id field + Send)
○ WordPress website              ▸   (site URL, username, app password + Check)
```

- Rows open one at a time; done rows collapse with a check. A waiting row (decision 1) reads "Your agency is still setting this up. We'll show the steps here." "I don't use this" sets SKIPPED (client can undo).
- One "not used" flag *(Claude's call)*: for the four Google rows, SKIPPED (client) and OFF (agency) also add the service to `ClientAccount.unusedServices` (and undo removes it), the field that already drives the board's `not_used` cells and setup state (`board.ts`). A service already in `unusedServices` starts as OFF. WordPress has no such service and keeps its state only on the row. When every offered row is DONE or SKIPPED: "All set. Thank you!"
- Instruction text lives in one module (`src/lib/client-access/steps.ts`), adapted from `src/lib/intake/access-steps.ts`, with a link to Google's own page for each service. Text must work for non-technical owners.
- Server actions for this page take the token, never a client id, and resolve it first (`resolveAccessLink`). They are the only writes a client can make: skip/unskip, Ads id, WordPress credentials, "check now". They live in `src/actions/client-access-public.ts` and don't use `auth()`.

### The agency side

- **Board.** `getAgencyBoard` adds `access: { done: number; offered: number; state: "none" | "partial" | "done" | "no_link" }` per row from stored `ClientAccessItem`s (through `tenantDb`), shown by `ClientBoard` as an "Access" column (`2/5`, pill style like `StatusPill`). Clicking it opens the client page Access panel.
- **Client page Access panel** (`ClientAccessPanel`, `src/components/agency-workspace/`), on the team client page and the portal client page:
  - each row with its state, detail and the address it shows; a row waiting on a login links to where to connect it;
  - buttons: **Copy link**, **Email link** (to `contactEmail`, plus `ccEmails`), **New link** (revokes the old one), **Refresh**, per-row **Turn off / on** and **Reset** (clears WordPress or Ads id from the row so the client can redo it; doesn't delete linked data sources).
  - Team actions in `src/actions/client-access.ts`: active ADMIN/MANAGER (`teamMayConnectReportingLogin`, as report links), client must belong to the agency. Portal actions: `portalAuth()` for reads, `requirePortalWrite()` for writes, ownership through `tenantDb(agencyId)` first.
- **Email link.** `sendEmail({ context: { clientAccountId, kind: "requested" }, … })`: a team member clicked it, so the 7-day notice doesn't hold it, but it still needs a sender (`pickSender`) and obeys `OUTBOUND_MODE` and `findBlockedRecipients`. Template in the agency's name ("Acme Marketing needs a few accesses to start on your account"), no platform name. Result shown in the panel (sent / not set up / refused by safe mode).
- The setup checklist (`setup-steps.ts`) gains no new step in this build; Needs you lists "Accept the Business Profile invite for X" for INVITE_PENDING and "Pick the property for X" for NEEDS_PICK.

## White label

1. **Whose accounts?** Only the agency's own logins (`AgencyConnection`, reporting `AgencyGoogleLogin`), walked with the existing resolver pinned to AGENCY. Jom's decision 1 deliberately stops before the grey account: the page never shows it and the row waits. A BROKEN own login waits too (no fallback).
2. **Sender:** "Email link" uses `sendEmail` → `pickSender` with the client as context; agency's Gmail else grey in the agency's name with Reply-To; NONE → not sent, shown to the agency.
3. **Reaches the client?** Yes: the page and the email, both in the agency's name. The email is `kind: "requested"` (clicked by a team member). `OUTBOUND_MODE=off` refuses the email, the Ads link request and GBP invitation accepts. The page and email contain no platform or Magnet name (test).
4. **Roles and tenancy:** the page is token-only; its actions resolve the token to one client and touch only that client's rows. Portal reads go through `tenantDb`; `ClientAccessItem` in `TENANT_MODELS`, `ClientAccessLink` in `PLATFORM_ONLY_MODELS`. An agency can't read or act on another agency's client by id.
5. **Per-agency feature:** rows follow the existing service features (`tool:gbp`, `tool:lsa`, `tool:analytics`, blog/photos automation). The page itself is on for every agency (no new key): it only collects grants.
6. **Data:** properties linked here go into `ClientDataSourceId` through `addClientDataSourceId`; analytics stays in `analytics_*`. Nothing touches the magnet DB.
7. **Agents and intake:** not involved; the client must already exist with an `agencyId`.
8. **Tests:** two agencies; a cross-agency refusal (agency B's portal and team actions can't read or act on agency A's client access; a token resolves only its own client; a revoked token and an archived client give "no longer active"); an `OUTBOUND_MODE=off` refusal for the email, the Ads link request and the GBP accept; one verification test per row with Google and WordPress mocked (done, needs pick, waiting, login problem); a no-platform-brand test for `/access/` like `src/app/r/__tests__/no-platform-brand.test.ts`.

## Left to the builder

- Exact Business Profile Account Management API calls for invitations (list per account, match target, accept); if the invitee's account list is needed, reuse `src/lib/gbp/api.ts` helpers.
- Feature key names for the WordPress row.
- Component structure and copy polish within the layout above; `docs/ui-patterns.md` applies; semantic tokens only.
- Whether "Refresh" runs in the action or via a route; keep total Google calls per check bounded.

## Calls Claude made (check while reading)

- Grant-to login order per row (table above): the reporting login for GBP, GSC, GA and Ads email mode (the GBP connection has no email to show); `replyToEmail` as the WordPress user's email.
- GBP and Ads rows also offered on `tool:analytics` alone.
- Auto-link never re-pins a service that already has ids on another login.
- "I don't use this" / Turn off write `unusedServices`, so the board's Setup and Access agree.
- WordPress credentials also go to Photos when that automation is on.
- Auto-link when exactly one property matches; otherwise the agency picks.
- "I don't use this" on the client page plus agency Turn off per row.
- GBP invitations auto-accepted by the agency's login (refused while safe mode is off → INVITE_PENDING).
- Token stored encrypted too, so the agency can copy the link again (report links can't).
- No expiry, no background job, no bulk send in this build.
