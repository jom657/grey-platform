# Agency workspace, one-pass client onboarding, client report page, Agency SEO look

Date: 2026-12-04. Owner: Jom. Status: draft for approval.
Mockups: `.superpowers/brainstorm/36759-1796371271/content/direction-v1.html` (approved by Jom 2026-12-04: "Looks good, continue").

## 1. Why

- **Agency SEO is us** (Jom, 2026-12-04). The app is reporting.ceo, and its look and its reports should follow agencyseo.ai. Today it still looks like MagnetOS (Geist/Plus Jakarta, blue/cyan primary). The operator console (2026-12-03) fixed the structure and left the visual rebrand for later. This is that round.
- **Partner agencies already have many clients and need them onboarded now.** The first batch is 57 clients across 9 agencies (the "Agency Designs" sheet), loaded by `scripts/import-client-batch.ts`. Linking each client's GBP, Search Console and GA4 by hand through the client edit sheet is too slow.
- **New operating model (Jom, 2026-12-04).** The agency and our team set up and link everything. End clients only **view** reports and updates, like the report cards on agencyseo.ai. This is unlike MagnetOS, where clients managed tasks and automations.

## 2. Goals, non-goals, anti-goals

**Goals**
1. **Agency SEO look, app-wide.**
   - Outfit type and the Agency SEO red (`#F40300` → `#A80000`) for actions and alerts only.
   - A near-black menu and white cards on a light-grey canvas, plus a matching dark mode.
   - It applies to the team console, the agency portal and sign-in pages.
2. **Agency Clients view** (mockup screen 1). One screen per agency, used by the agency in its portal and by our team in agency workspace mode:
   - a setup meter;
   - **Needs you** (exact problems with a fix button);
   - a client table with GBP / Search Console / GA4 / Ads status, 30-day search clicks and the next report date.
3. **Add clients** (mockup screen 2): connect a Google login, see every business it can see, matched to existing clients or proposed as new, then tick and **Create and link**. **Add one client** for singles.
4. **Client report page** (mockup screen 3). A view-only page per client, reached by a secret link, in the **agency's** brand (logo and accent colour). It shows:
   - a before→after hero number;
   - KPI tiles with ▲/▼;
   - top searches;
   - the agency's monthly update notes;
   - rankings, geo-grid and AI visibility cards **when that data exists**.
5. **Reporting day per client**, so "Next report" and "reports due" are real.

**Non-goals (this round)**
- Changing look for client-facing pages to our red. Client-facing pages are agency-branded or neutral (§5.4).
- Generating or sending monthly reports (a separate piece; Bryce priority). This round only stores the reporting day and shows the dates.
- New rank-tracking, geo-grid or AI-visibility data pipelines. Their report cards render only from data the platform already has, and are hidden when there is none.
- Agency approval screens (blogs, GBP posts). That's a later piece.
- Per-agency custom domains (`reports.<agency>.com`). The report link lives on `app.reporting.ceo` for now; see §7.
- A spreadsheet-import UI (Jom, 2026-12-03). Sheets keep coming through chat and the import script.
- Removing old screens. Analytics → Clients and its edit sheet, and the project onboarding wizard stay reachable (hide-only approach).
- HighLevel and CallRail (Jom, 2026-12-03).

**Anti-goals**
- Anything a client sees showing Agency SEO, Reporting CEO, Magnet or `info@team.marketing`.
- A report card showing a made-up or zero number when the data is missing. Missing shows "—" with the reason, as `PortalKpiStrip` already does.
- Auto-linking a property to the wrong client. A doubtful match must be left unticked and marked **Not sure**.
- Onboarding that needs one Google sign-in per client.

## 3. Constraints

- `CLAUDE.md` grey-label rules apply; the White label section is §8.
- Portal code reads only through `tenantDb(agencyId)`. Writes check `requirePortalWrite()`, so Preview as agency stays read-only.
- Team pages use `auth()` / `requireAdminOrManager()`.
- Data-source ids keep their invariant: `ClientDataSourceId @@unique([service, externalId])`, one owner per id, written through `addClientDataSourceId` / `syncClientDataSourceIds` (`src/lib/platform/data-source-ids.ts`). There must be no second write path.
- **One login resolver** (`resolveClientLogin`, order pin → client → agency → grey). Any change for extra logins extends it; it is never copied.
- Fonts load from `src/app/fonts/` via `next/font/local`, never `next/font/google`. Outfit is SIL OFL, and its licence goes in `src/app/fonts/licenses/`.
- Semantic tokens only (`bg-card`, `text-foreground`, ...). Light and dark both work. `<main className="app-canvas">` stays the only scroll container.
- Reads of Google properties are reads, so `OUTBOUND_MODE` doesn't block them. Nothing here sends.
- Single Railway instance, as today.

## 4. Approaches considered

**Onboarding**
1. **Connect once, tick from a list** (chosen by Jom). A login lists everything it can see, and the platform matches by website and proposes. This is fastest at 20–75 clients per agency and works for future agencies without a sheet.
2. **Add one at a time with suggestions.** Kept as the **Add one client** path inside approach 1, not as the main path.
3. **Intake link to each client.** It waits on clients. It stays only for clients the agency can't reach (existing `/start/[token]`).

**Where the agency screens live**
1. **One set of screens, two hosts** (my call). The Clients view and Add clients are shared components fed by lib functions that read through `tenantDb(agencyId)`. They're mounted in the portal (agency staff) and in the team console's agency page (team in workspace mode, with full write). This gives one implementation and matches "the agency and our company both manage".
2. **Team-only screens, portal unchanged.** Rejected: agencies need to work in their own portal.
3. **Let preview write.** Rejected: the operator console decided preview stays read-only.

**Extra Google logins inside one agency** (MorningDove's GBP for two clients sits under other Gmails)
1. **More than one Google login per agency** (my call). A new platform-only model holds the agency's **reporting logins**, as many as it needs.
   - Each login is **one grant with the four read scopes**: `business.manage`, `adwords`, `analytics.readonly` and `webmasters.readonly`. These are the scopes the client-login flow (`CLIENT_SCOPES`) already requests on the same OAuth app, so Google verification needs nothing new.
   - A client's data source can name one of these logins (`agencyLoginId`). **Naming a login works like a pin to that exact login**: the resolver uses it and nothing else, and if it's broken, it fails.
   - Data sources that name no login resolve **exactly as today**: pin → client → agency per-service `AgencyConnection` → grey. Existing clients don't move.
   - The existing per-service `AgencyConnection` rows (GBP, Ads, Gmail, Drive) stay as they are. No migration, no re-connect.
   - Limitation: one login per (client, service). A client whose two GBP locations sit under different logins links the second one through a client login. That's rare.
2. **Copy the extra login's token into a per-client `ClientConnection` for each client it serves.** No schema change, but one revoked token silently breaks N rows that look independent. Rejected.
3. **Ask the agency to share everything to its main Gmail first.** It works today with no code, but it's slow and depends on the agency. It stays the documented workaround until approach 1 ships.

## 5. Design

### 5.1 The look (tokens)

| Token | Light | Dark | Use |
|---|---|---|---|
| ink | `#141416` | `#141416` | menu rail, report headers on dark |
| canvas | `#F2F2F4` | `#0F0F11` | page background |
| card | `#FFFFFF` | `#1A1A1E` | cards, tables |
| line | `#E3E3E8` | `#2C2C33` | borders, rules |
| primary (red) | `#F40300` → `#A80000` gradient on buttons | same | primary action, active-nav marker, counts that need action |
| good / warn / bad | `#2F8A3E` / `#B86E00` / `#F40300` with soft fills | darker fills | status pills, ▲▼ trends |
| chart greens | `#3E6E12`, `#6FA22C`, `#B6D36B`, `#E3EDC4` | same | ranking bars (from the agencyseo.ai report) |
| rank colours | ≤3 `#2F8A3E`, ≤7 `#7CB342`, ≤10 `#E6B800`, ≤15 `#F08A24`, else `#D93025` | same | geo-grid dots |

- **Type:** Outfit (300–800) for everything, with tabular numerals for figures. Headings are 600–700 with slight negative tracking. There is no all-caps label style.
- **Shape:**
  - 16 px radius for cards;
  - 10 px for inputs and step boxes;
  - pill (999 px) for buttons and status;
  - no shadow on cards except the red button glow.
- **Where:**
  - map these into the existing `globals.css` semantic variables (`--primary`, `--card`, `--border`, `--sidebar*`, ...) and remove the `.dark .app-canvas` cyan override;
  - replace the font variables in `src/app/layout.tsx`.
  - Existing pages restyle through tokens. Pages are not rewritten one by one this round.
  - `docs/ui-patterns.md` §0 is updated to describe the new look.
- **Client report exception:** the report page uses the **agency's accent colour** (new `Agency.accentColor`, hex, nullable) in place of the red. With none set it uses a neutral slate (`#334155`), never the Agency SEO red, because the red is our brand.

### 5.2 Agency Clients view

Hosts:
- portal home `/portal`, replacing today's Clients list;
- the team agency page `/admin/agencies/[agencyId]`, as a **Clients** section above the existing sections.

```
Clients                                   [Search]  (Add clients)
┌ Setup ────────────────────┐ ┌ Needs you ─────────────────────────┐
│ ███████████░░░  meter      │ │ <client>: <problem, plain words>  Fix│
│ 16 fully · 4 partly · 3 none│ │ ...  (max 5, "and N more")          │
└────────────────────────────┘ └─────────────────────────────────────┘
[All n] [Needs setup n] [Report due n]
Client | Business Profile | Search Console | GA4 | Ads | Search clicks 30d | Next report
```

- **Status per service cell:**
  - Linked: an active `ClientDataSourceId` and a usable login.
  - Not linked: no id.
  - Connect login: the id is set but the resolver can't get a login for it.
  - Pick site: the match was "not sure", or the id was released.
  - Not used: the service is in `unusedServices`.
  - Ads defaults to Not used until an id exists.
- **Fully linked** means GBP, Search Console and GA4 are all Linked, or marked Not used. This matches the onboarding matrix's required set minus website/Drive, which aren't data sources. The onboarding matrix keeps its fuller definition. Any difference is shown, not hidden.
- **Needs you** is drawn from the same status computation, plus "reports due in 7 days". Each item links to the fixing action:
  - the client's data-sources card (existing `DataSourcesCard`, restyled);
  - Connect login;
  - Add clients filtered to that client.
- **Search clicks 30 d** comes from the analytics store through the existing portal analytics reader (`getPortalAnalyticsHome` headlines). It shows "Waiting for data" when there is none.
- **Next report:** the next date on or after today with day = `reportDay`, clamped to the month's last day. It's blank when `reportDay` is null.
- Clicking a row opens the client page (portal `/portal/clients/[id]`, team equivalent), with a **Report link** panel (§5.4).
- **Performance:** one set-based query per screen (clients + data-source ids + connections for the agency). No per-client loops. It must work at 75 clients and stay under about 1 s.

### 5.3 Add clients

Route: `/portal/add-clients`, plus the team equivalent under the agency page.

**Step 1, Google logins.** It lists the agency's Google logins (main + extra) with what each can see (counts per service), plus **Connect another Google login**.
- That button runs the agency Google OAuth flow (same callback, `src/lib/agencies/google-oauth.ts`) with the four read scopes and stores the result as an `AgencyGoogleLogin` (approach 1 above).
- The agency's existing per-service GBP/Ads connections are listed too and are used for matching their own service.
- The grey account is listed too, as "Shared account". It can see only properties clients have shared with `info@team.marketing`.
- Because the grey account sees properties from **every** agency's clients:
  - **agency users** see a grey property only when its normalized domain equals the website of one of **their own** clients;
  - but never when a client of **another** agency already owns that data source, or when **any** client of another agency has the same normalized domain. There is no first-come: whichever client was created first, the grey property is hidden from every agency involved and refused on the server. Foreign clients count in any status (ACTIVE or ARCHIVED), so archiving a client doesn't free its domain. Otherwise any agency could pull another agency's unlinked shared properties across by adding a client with that website (final review I1);
  - "the same domain" includes subdomains in both directions (`domainsOverlap`: `acme.com` overlaps `order.acme.com` and `shop.acme.com`, never `notacme.com`); the agency's own side stays an exact match, so this never widens what an agency sees;
  - a grey property with **no domain** (an Ads account, or a GBP or GA4 without a website) may join a match row only when that row's domain passed this rule: the row holds a grey property on that domain. It never joins a row matched by name only, and never a row made only of the agency's own reporting-login properties; otherwise it is dropped;
  - this is one rule (`greyVisibleToAgency` in `src/lib/agency-workspace/match.ts`), used for the list and again when `createAndLink` re-validates the picks on the server. The agency's own reporting logins and per-service connections are never filtered by it. A real dispute (the business moved agency) is resolved by the team, which sees everything;
  - **the team** sees all of them (my call, cross-agency safety).
- Linking through the grey account sets no `agencyLoginId`. The client resolves to grey as today.

**Step 2, Check the matches.** For every login, it lists all GBP locations, Search Console sites, GA4 properties and Ads customers.
- This is a new agency-level lister. It reuses the per-service fetchers inside `visible-properties.ts` (export them; don't copy them).
- Results are grouped into **businesses** by normalized website domain:
  - lower-case, strip scheme, `www.`, path and trailing slash;
  - `sc-domain:x` becomes `x`;
  - GA4 uses its web data stream's default URI (Admin API `dataStreams`);
  - GBP uses the location's `websiteUri`;
  - Ads has no website and joins by name only.
- Each business is matched to an existing client of this agency:
  - **Website and name:** the client's normalized website equals the domain. Ticked.
  - **Website:** the domain matches but the names differ. Ticked.
  - **Name only:** the normalized business name equals or contains the other. Unticked, marked **Not sure**.
  - **New business:** no client matches. Unticked by default (my call: creating clients is the bigger step, so the agency opts in).
- A property already owned by another client (the unique id rule) shows "Linked to <client>" and can't be ticked. If that client is in another agency, the row shows "Used by another agency" with no name.
- Tabs: Matched / Already a client / New / Not sure. Inline pickers fix a wrong or missing site, property or location.

**Step 3, Create and link n.**
- Creates the ticked new clients, with `agencyId` taken from the route context, never the form.
- Adds each ticked id through `addClientDataSourceId`.
- Pins the data source to the login it was found on when that login isn't the resolver's default.
- One server action per batch, idempotent. A re-run skips ids already owned by the same client.
- It reports "19 linked, 2 created, 1 skipped: <reason>". Data starts loading on the next nightly plan.

**Add one client:** name, website and reporting day, then the same matcher for that one domain across all logins, then confirm.

**Who:**
- team ADMIN/MANAGER;
- agency OWNER and STAFF (my call: both onboard).

Preview can't run step 3.

### 5.4 Client report page

- **Link:** a secret, revocable, expirable per-client link (Jom's decision 2026-12-02).
  - New platform-only model `ClientReportLink` (clientAccountId, tokenHash, createdBy, createdAt, expiresAt nullable, revokedAt).
  - Route `/r/[token]`, with no login, `noindex` and no caching by shared proxies.
  - The token is shown once on creation and copied by the agency. Only a hash is stored.
  - An unknown, revoked or expired token returns a neutral "This report link isn't active. Ask your agency for a new one." with no brand.
- **Brand:** the agency's logo, brandName and accentColor. Footer "Prepared by <agency brandName>". No platform name anywhere, including page title, favicon (agency logo or neutral) and metadata.
- **Content, top to bottom.** Every card hides itself when it has no data, and the page never shows an empty shell:
  1. Header: client name, "Prepared by <agency>", month picker (last 12 months).
  2. Hero row (3 tiles):
     - a **before→after** number: Search Console clicks in the first full month with data → the selected month;
     - GBP calls (or profile actions) vs the previous month;
     - one more tile: GA4 sessions, or, when geo-grid data exists, average map rank vs the first scan.
  3. KPI tiles (existing `PortalKpis` set minus leads, calls and spend while CallRail/HighLevel are out): search clicks, sessions and profile actions, with ▲/▼ vs the previous month.
  4. **Top searches:** the selected month's top 10 GSC queries, with clicks, position and position change.
  5. **This month's update:** notes the agency writes per client per month.
     - New model `ClientReportNote` (clientAccountId, month `YYYY-MM`, body text, author, createdAt). Tenant model.
     - Written on the client page in the portal or team view, shown newest first.
  6. **Keyword rankings, local map rankings, AI visibility:** rendered only when data exists. Today that means rankings from the GSC rank compare, geo-grid from SEO Utils grid links, and AI visibility from the cached LLM visibility result. The visual matches the mockup (green stacked bars + tiles; before/after 9×9 grids; yes/not-yet chips).
- **Reads:** through the analytics store's `analytics_api` views and `tenantDb(agencyId)` with the agency id from the link row, never from the URL.
- **Client sign-in:** CLIENT users who sign in (`/client-login`) land on the same report page for their client.
  - A user linked to several clients (through `Project.clientUsers` → client accounts) gets a simple picker first.
  - The MagnetOS client area (tasks, tickets, comments) redirects to the report for CLIENT users, so clients are view-only (Jom, 2026-12-04).
  - The platform has no CLIENT users yet, so nobody loses anything in use (my call).
- **Client-facing sign-in pages** (`/client-login`) use the agency's brand when the link carries a brand token (existing `verifyBrandToken`), else neutral slate. Never the Agency SEO red. The red look applies to team sign-in (`/login`) and agency-staff screens.

### 5.5 Data changes

| Change | Model | Tenant list |
|---|---|---|
| `reportDay Int?` (1–31) | `ClientAccount` | (exists) |
| `accentColor String?` (hex) | `Agency` | (exists) |
| agency reporting logins | new `AgencyGoogleLogin` (agencyId, email, scopes, encrypted tokens via the same crypto as `AgencyConnection`, status, createdAt; unique per agency + email) | `PLATFORM_ONLY_MODELS` (secrets) |
| data source → which agency login | `ClientDataSource.agencyLoginId String?` | (exists) |
| report links | new `ClientReportLink` | `PLATFORM_ONLY_MODELS` |
| report notes | new `ClientReportNote` | `TENANT_MODELS` |

- Migrations run only against `platform_*` databases.
- The import script gains `reportDay` from the sheet's Reporting Dates column once the field exists. A one-off backfill moves "Reporting day: N" out of notes for the 57 imported clients.

## 6. Order of work

1. Look: tokens, Outfit, `docs/ui-patterns.md`. It's visible everywhere at once and unblocks the rest.
2. `reportDay`, `accentColor`, and the Agency Clients view in both hosts.
3. Add clients: agency-level lister, matcher, extra Google logins, resolver extension, batch create-and-link.
4. Client report page: links, notes, cards from existing data, CLIENT landing.

Steps 2 and 3 are what the 57 imported clients need. Step 4 can follow within the same plan.

## 7. Known client-visible leaks after this round

These are written down so nobody assumes they're closed:
- The report URL is on `app.reporting.ceo`. Closing it needs per-agency custom domains (later).
- Google's consent screen says "Reporting CEO" when anyone connects a login. Agencies and our team do the connecting, so clients don't see it in this flow.
- Client email from the grey sender shows `info@team.marketing`. That's unchanged here (agency Gmail is the fix; Task E1 rules).

## 8. White label

1. **Whose accounts?**
   - A data source that names an agency reporting login uses that login only, like a pin.
   - Otherwise the order is unchanged: pin → client → agency per-service connection → grey → fail.
   - This lives inside the one resolver. A BROKEN agency login fails; it doesn't drop to grey.
   - The grey account appears in Add clients as "Shared account".
2. **Sender:** nothing is sent. The report link is copied by the agency.
3. **Reaches the client?** Yes: the report page, in the agency's brand, with no platform name or red. A test asserts that the rendered page contains none of "Reporting CEO", "Agency SEO", "Magnet" or `info@team.marketing`.
4. **Roles and isolation:**
   - Portal screens use `portalAuth()` and `tenantDb`. Writes go through `requirePortalWrite()`.
   - Team screens use `requireAdminOrManager()`.
   - The report route resolves the agency from the link row.
   - New models are listed in tenant / platform-only.
   - The matcher hides other agencies' client names.
5. **Per-agency feature?** Clients view and Add clients are core, with no key. The report page sits behind `tool:analytics` (already a default feature).
6. **Data:** analytics from `analytics_*` via `analytics_api`. No magnet DB.
7. **Agents and intake:** unaffected. New clients get an explicit `agencyId` from context.
8. **Tests:**
   - two agencies: matcher, cross-agency id ownership, agency B can't open agency A's client, report or link;
   - an expired or revoked link is neutral;
   - preview can't create or link;
   - the resolver uses the named extra login and fails on a broken one;
   - dark and light render.

## 9. Left to the builder

- Exact component split, and whether team and portal share route-level components or only inner ones.
- The name-normalization details for "Name only" matching (stop words like "LLC", "Inc", "PLLC", "Dental" vs "Dentistry" stay as Not sure).
- Icons, empty states ("No clients yet: Add clients"), and loading skeletons.
- How many months back the before→after hero searches for "first full month with data" (cap at 18).
- Whether the month picker reloads the page or swaps the data client-side.
