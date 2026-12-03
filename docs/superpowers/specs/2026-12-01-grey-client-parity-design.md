# Client parity: LSA/Ads, GBP, Analytics, SEO Fixes, Content, client messages

Status: design, approved in conversation 2026-12-01 (Jom); revision 3 after the builder check and the principal DevOps/database review. Builds on `2026-11-28-grey-label-platform-design.md` (§6.5, §8). Companions: `2026-12-01-analytics-store-design.md` (analytics storage), `2026-12-01-platform-data-scalability-design.md` (main database), `2026-12-01-platform-operations-design.md` (server, deploys, monitoring, backups).

## 1. Why

Every agency's clients must get the same core service: LSA/Ads, GBP, Analytics, SEO Fixes, Content and the automatic client messages. Jom: "These are non negotiable." Today these are missing or partial for agency ("grey") clients, almost entirely because the data and the apps behind them ran on Magnet's server-setting logins and on MagnetOS's analytics database.

**Two rules frame the whole design (Jom, 2026-12-01):**
- **No MagnetOS data, ever.** Nothing is read from or written to MagnetOS's database or the magnet analytics DB, not even a one-time copy. The platform starts empty; Magnet Marketing is onboarded fresh; analytics come from the source APIs.
- **Magnet Marketing is a regular agency.** It connects its own Google, Ads, Gmail, Meta and HighLevel accounts on its agency page like any agency. The server-setting ("house") logins and every house-only code path are removed. There is one code path for every agency.

Success: any agency's client set up through §4 gets LSA replies, GBP posts/replies/photos, a full Analytics page and portal report, SEO Fixes with Search Console data, Content with topics and social publishing, and automatic emails, all in its agency's name, with Magnet's name nowhere for non-Magnet agencies.

## 2. Goals, non-goals, anti-goals

**Goals**
- One per-client, per-service login choice for Google work (GBP, Ads/LSA, GA4, Search Console), resolved in one place, the same for every agency.
- A grey Google Ads manager account so LSA works for clients whose agency has no Ads manager account.
- An analytics store for every client that stays fast as data grows for years (~2,000 clients).
- SEO Fixes and Content topics read Search Console data from that store.
- Facebook, Instagram and YouTube publishing through neutral platform apps.
- Automatic client emails, in each agency's name.

**Non-goals (later)**
- WhatsApp for clients of agencies without their own number (no grey number), AI Agents / API keys / MCP for agencies, custom domains, agency staff in kanban/tools, AI rebilling.
- LinkedIn, Pinterest, X, WordPress.com, Blogger, Tumblr through neutral apps (same pattern as §6.6, follow-up; my call, to keep scope on the channels Content uses most).
- LSA portal sync for agencies that haven't connected their own portal session (it runs on a bot session tied to one company). It stays available, through the same code path, to any agency that connects its own session; Magnet does, so Magnet loses nothing.
- Importing anything from MagnetOS (ruled out, §1).

**Anti-goals (a failure even if it works)**
- Any call for a non-Magnet agency's client made with Magnet's credentials (Magnet's Google/Gmail/Ads/Meta/YouTube/HighLevel connections). Jom: "Keep it grey, never show Magnet. Don't ever use Magnet Marketing's logins, as the last resort."
- Magnet visible anywhere another agency or its client looks: Google access lists, consent screens, email senders, report text.
- A broken login silently falling through to another account.
- Any read of MagnetOS or magnet data.
- An analytics design whose dashboards slow down as data piles up.

## 3. Decisions (Jom's)

1. **Login order per client and service:** client's own login → the client's agency's own login → grey account (`info@team.marketing`, grey Ads manager) → nothing ("not connected"). Never another agency's login. The team can pin a specific one per client and service.
2. **A connected but BROKEN login stops there** and alerts; it does not drop to the next one.
3. **Analytics:** one shared store, not a database per client, built on the standard large-data pattern (monthly partitions, limited detail retention, totals kept for good, reports read precomputed totals, indexes led by client).
4. **Fetching:** our own TypeScript jobs inside the app.
5. **Automatic messages: everything on, in the agency's name.**
6. **Search Console detail capped at the top 250 query × page rows per client per day.**
7. **Extra analytics sources:** GA page views and events (same GA4 connection), LSA lead messages (same Ads connection), calls from CallRail, HighLevel forms and calls where the agency installed our HighLevel app, Facebook Ads where the agency connected Meta. Health score skips absent sources.
8. **No MagnetOS data; Magnet is a regular agency** (§1).
9. Setup testing happens later; build first.

## 4. How a client is set up

The normal path for an agency without its own accounts: the client (or the agency for it) grants the grey account access:

| Service | Client action |
|---|---|
| GBP | Business Profile → People and access → add `info@team.marketing` as Manager |
| GA4 | Admin → Property access management → add `info@team.marketing` as Viewer |
| Search Console | Settings → Users and permissions → add `info@team.marketing` (Restricted) |
| Google Ads / LSA | Accept the link request from the grey Ads manager account (Admin → Access and security → Managers) |

Then the team, on the client's page, picks what the chosen login can see: GA4 property, Search Console site, Ads customer id, GBP location. The intake form's access step lists all four.

**Agencies with their own accounts** (Magnet Marketing included) connect them once on their agency page: Google (GBP, GA4, Search Console), Google Ads manager account, Gmail, Meta, HighLevel, CallRail. Their clients then work through those, with no per-client step beyond picking the ids. A client that won't add anyone signs in with Google once through a one-time link (per-client connection).

## 5. Approaches considered

**Analytics storage**
- *Database per client:* thousands of databases to migrate, back up and connect. Rejected.
- *Keep using the magnet analytics DB:* forbidden (§1).
- *Separate `platform_analytics` database:* the first draft; replaced in revision 3 by schemas inside each environment's platform database, which removes a sync/outbox layer and a second database to run, with an easy split later.
- **Chosen:** `analytics_*` schemas in the platform database, monthly partitions, totals tables, RLS. Details in the analytics design.

**Fetching**
- *Airbyte:* every connector, but heavy to run (~4 CPU / 8 GB).
- *dlt (Python):* no Search Console source; a second runtime.
- **Chosen: TypeScript fetchers in the app** (CLAUDE.md "reuse before building": searched; nothing lighter fits), reusing the login resolver, BullMQ and safe mode.

**Ads**
- **Chosen:** a platform developer token (`PLATFORM_GOOGLE_ADS_DEVELOPER_TOKEN`, applied for from the grey Ads manager account) used for every agency's Ads calls; manager accounts per agency (own or grey). Magnet's old developer token isn't used by the platform.

## 6. Design

### 6.1 Per-client logins

- **`ClientConnection`** (clientAccountId, service `GOOGLE_GBP | GOOGLE_ADS | GOOGLE_GA | GOOGLE_GSC`, `secretsEnc`, status CONNECTED/BROKEN, lastError, accountEmail, oauthClientId): a client's own OAuth grant from the per-client sign-in link.
- **`ClientDataSource`** (clientAccountId, service, `pinned` = `CLIENT | AGENCY | GREY | null`) with child rows **`ClientDataSourceId`** (dataSourceId, service, `externalId`, label, `analyticsKey`, `timeZone`, `currency`, `searchType`, `active`), because a client can have several ids per service. An external id belongs to one client (`UNIQUE (service, externalId)`). These rows are also the analytics store's source list (analytics design §3), so there is one source of truth for ids. Fetch status lives in the analytics status tables, not here.
- **One resolver** `resolveClientLogin(clientAccountId, service)` in `src/lib/platform/` returns `{ kind: "CLIENT" | "AGENCY" | "GREY", auth, developerToken?, managerCustomerId?, credentialKey }` or throws `ClientLoginError("not_connected" | "broken" | "feature_off")`.
  - Order: pinned choice if set (BROKEN → error), else client's own → agency's own → grey. A BROKEN entry earlier in the order stops the walk.
  - The same for every agency, Magnet included; there is no house branch and no server-setting login anywhere.
  - Feature gate: refuses when the agency lacks the feature (`tool:lsa`, `tool:gbp`, `tool:analytics`, …).
  - `credentialKey` identifies the Google user behind the login, for rate limiting.
- **Replaces, not duplicates:** `getAgencyGoogleToken`, the GBP/LSA callers and `agencyForGbpLocation` / `agencyForLsaCustomer` move onto the resolver and `ClientDataSourceId`.
- **Removed server-setting logins:** `GMAIL_*`, `GOOGLE_GBP_*`, `GOOGLE_ADS_*` (incl. `GOOGLE_ADS_DEVELOPER_TOKEN`), `GOOGLE_AGENCY_*`, `GOOGLE_DRIVE_*` house paths, `META_APP_*`, `GOOGLE_YOUTUBE_CLIENT_*`, house WhatsApp connection, and every `HOUSE_AGENCY_ID` branch that chose them. Magnet's equivalents become its agency connections. A test fails if any of those env names is read by app code.
- **One neutral OAuth client for all Google sign-ins:** agency connections and per-client links use the team.marketing OAuth client (`PLATFORM_GOOGLE_CLIENT_*`), so consent screens show the platform's neutral name. Connections made earlier on Magnet's OAuth clients are flagged "reconnect needed".
- **Grey account scopes:** add `analytics.readonly` and `adwords`; reconnect once.
- **Grey Ads:** `PlatformConnection` service `GOOGLE_ADS` (manager customer id + OAuth). Linking a client: the team enters its Ads customer id and clicks **Send link request** (`CustomerClientLink` invitation); status shows pending/accepted.
- **Data sources card** on the client's page (team): login in use per service, picker of what that login can see, pin control, setup steps when not connected.
- **Per-client sign-in link:** extends the sign-in-link pattern to `clientAccountId + service`; neutral page; grant stored in `ClientConnection`.

### 6.2 LSA / Ads
- `src/lib/lsa/{ads-api,api}.ts` take login, developer token and manager id from the resolver. Readiness = active + `tool:lsa` + resolver returns a login.
- LSA replies go to leads (consumers), not the client; today's rules and safe mode apply.
- Portal sync runs per agency on that agency's own portal session connection (`AgencyConnection` service `LSA_PORTAL`); agencies without one don't get it. Magnet connects its session like any agency.

### 6.3 GBP
- Posts, replies, media: unchanged behaviour, login from the resolver.
- GBP performance comes from the analytics fetcher (§6.4). `tools/gbp-ingest`, `pushAgencyGbpIds` / `pullAgencyGbpIds` / `gbp_login` are removed with the magnet DB code.

### 6.4 Analytics
Storage, loading, security and operations: `2026-12-01-analytics-store-design.md`. In short:
- **Every client reads from the `analytics_*` schemas** of the platform database; the inherited magnet code (`src/lib/magnet/*` readers, `magnetExecute`, Magnet sync, `tools/gbp-ingest`, `MAGNET_DATABASE_URL*`, `magnetClientId`) is removed.
- Fetchers for Search Console, GA4, Google Ads, LSA, GBP, CallRail, Facebook Ads and HighLevel, each on the client's resolved login or its agency's connection; re-pull windows per source (analytics design §5); backfill on first connect.
- The Analytics pages, Home KPIs, health score, Monthly highlights and portal reports read it; sources a client doesn't have show "not connected", never zero.
- **Feature key** `tool:analytics`, on by default for new agencies and backfilled on for existing ones.

### 6.5 SEO Fixes and Content topics
- `src/lib/seo-autopilot/gsc.ts`, the fan-out and `src/lib/blog/topics.ts` read Search Console from the store for every client (`magnetClientId` requirement removed).
- WordPress, blog and GBP channel paths unchanged.

### 6.6 Content social channels (Facebook, Instagram, YouTube)
- Neutral platform apps under team.marketing: `PLATFORM_META_APP_ID/SECRET`, `PLATFORM_YOUTUBE_CLIENT_ID/SECRET`, used for every agency's clients; unset → refuse.
- Guards in `src/lib/meta/*` and `src/lib/youtube/*` (today unguarded): connect, callback and publish use the platform app.
- Meta app review is Jom's to start; until approved, Facebook/Instagram connections show "pending app approval".
- Connections made earlier on Magnet's apps are flagged "reconnect needed" and refused for publishing once the platform app is set.

### 6.7 Automatic client messages in the agency's name
- **Lift the white-label silence for email:** `sendEmail`'s white-label drop, `sendEmailReply` / `requestDraft`, Send Client Update, task emails, `addProjectClient`, `inviteClient`, `assignClientToProject`, `createProject` invites and `dropPortalAccess*` stop refusing; each sends **as the agency**.
- **Sender:** the agency's own Gmail if connected (`AgencyConnection` service `GOOGLE_GMAIL`; Magnet connects its own Gmail here) → else grey Gmail (`info@team.marketing`) with display name `Agency.brandName` and `Reply-To` `Agency.replyToEmail` (required before client email turns on) → else nothing sent. Never a server-setting Gmail.
- **Which messages:** all automatic client email the app sends (task emails and digests, client updates, email replies, reports, portal invites, sign-in codes), templates rebranded per agency. No per-agency opt-in; the switch is the agency having a sender and `replyToEmail`. Before an agency's first client email, its agency page and portal show a 7-day notice ("Your clients will start receiving updates in your name on <date>"). *(My call on the notice.)*
- **Which agency sends:** callers pass the client account or project (`context`, required for client-facing sends); the sender resolves the agency from it, never from the recipient address.
- **Branding:** client email and the client portal (CLIENT role, `/client-login`) show the agency's brand; `no-magnet-strings` coverage extends to them (Magnet's own clients see Magnet's brand because Magnet is their agency).
- **Client portal logins** allowed for every agency's clients, branded by agency.
- **WhatsApp:** each agency's WhatsApp connection carries a mode, `READ_ONLY` (default: the agency's own number in its clients' groups; no sends, `/task` or 📌) or `FULL` (the team runs the number: sends, system messages, `/task`, 📌), set by a platform admin. Magnet's number is `FULL`; the same code path serves every agency.
- **Team email** (team notifications, digests, team sign-in codes) goes out from the grey `PlatformConnection` with the platform's neutral name (operations design §11b); it never uses an agency's Gmail.
- Safe mode applies to every send.

## 7. White label (CLAUDE.md checklist)

1. **Whose accounts:** §6.1 resolver: client's own → agency's own → grey → fail, identical for every agency. No server-setting logins exist any more.
2. **Sender:** agency Gmail → grey Gmail as the agency → don't send.
3. **Reaches the client:** changed by decision 5: clients receive automatic email and portal access in their agency's name. The old "end clients hear nothing" rule (2026-11-28 spec §6.5, `white-label.md`, CLAUDE.md grey-label rule 3) is superseded for email; update those when this ships. Nothing shows Magnet to another agency or its clients.
4. **Roles and tenant isolation:** `ClientConnection`, `ClientDataSource`, `ClientDataSourceId` in `TENANT_MODELS` (carrier ClientAccount). Analytics reads require client/agency scope with an RLS backstop.
5. **Per-agency feature:** `tool:analytics` (new, default on); `tool:lsa`, `tool:gbp`, `tool:content`, `tool:seo-fixes` enforced in the resolver, fetchers, schedulers, Run now, REST and MCP.
6. **Data and analytics:** no MagnetOS or magnet data, for any client; all analytics in the platform database's `analytics_*` schemas.
7. **Agents and intake:** unchanged; intake's access step lists all four grants.
8. **Tests:** per service (GBP, Ads/LSA, GA4, GSC): client-own, agency-own (Magnet as one of the agencies), grey, not-connected, BROKEN-stops, never-another-agency's-login; a test that app code reads none of the removed server-setting env names; cross-agency tests on `ClientDataSource`, `ClientConnection` and analytics reads; sender tests (agency Gmail / grey-as-agency / not connected); `OUTBOUND_MODE=off` refusal for every newly allowed send.

## 8. Build order
See the plan `docs/superpowers/plans/2026-12-01-grey-parity-and-scale.md`: operations and CI first, main-database fixes, per-client logins with Magnet as a regular agency, analytics store, SEO Fixes and Content, client email, neutral social apps, scale check.

## 9. Jom's setup (slow approvals first)
- Grey Google Ads manager account under team.marketing; apply for the platform's Ads API developer token (Basic access).
- Meta developer app under team.marketing; submit for review. YouTube OAuth client in the team.marketing Google Cloud project.
- Harden `info@team.marketing` (operations design §10).
- Magnet Marketing connects its own accounts on its agency page in prod (Google, Ads manager, Gmail, Meta, HighLevel, CallRail) before go-live, so its analytics backfill can run (operations design §11).
- Reconnect the grey Google account after the scope change; set `Agency.replyToEmail` per agency.

## 10. Left to the builder
- Migration of existing id fields into `ClientDataSourceId`.
- Exact column lists per analytics table (follow the shapes the current analytics pages consume).
- Batch sizes, rate limits and job staggering per API.
- UI layout of the Data sources card and setup steps (light and dark mode).
