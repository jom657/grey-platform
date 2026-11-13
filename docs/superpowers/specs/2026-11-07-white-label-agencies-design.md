# White-label agencies (Level 1): design

Date: 2026-11-07. Status: approved by the owner on 2026-11-07.

## Why

Two agencies want to hire us as their white-label fulfillment partner. Kogan LLC is first; the owner wants to start onboarding on Tuesday and wants to hand his in-house work to us. A second agency wants to onboard many accounts next month.

These clients already sit under the agencies' own accounts (Google login, Google Ads manager account, Facebook, CallRail). We won't migrate them, because that would tell the clients a new company is doing the work. A white-label partner stays invisible: clients only ever see the agency's name.

MagnetOS today assumes one agency. Most service logins are one shared env var or one shared row. Adding clients from another agency without changing this would either fail or expose us.

## Goal

Our team runs every agency's clients inside MagnetOS, can see which clients are white label and from which agency, and each client's work uses that agency's accounts. Adding another agency must need no new code.

Success looks like:

- A team member switches to "Kogan LLC" and sees only his clients across MagnetOS.
- A CallRail call for a Kogan client reaches the client's WhatsApp group automatically, from the number already in that group.
- Automations run for his clients the same way they do for ours, using his logins.
- Adding the second agency means creating a record and connecting its accounts.

## Non-goals (this design)

- Agency or client logins, client portal, and custom domains. Decided by the owner: agencies don't log in yet.
- Limiting team members to certain agencies. Everyone on the team sees every agency.
- Database-level isolation between agencies (Postgres row-level security). It matters once agencies log in.
- Facebook leads and Facebook ad data. These need Meta App Review and business verification, and get their own design.
- The agent UI to replace Discord. A separate project, with Anthropic terms to settle first (see Constraints).
- Replacing the GoHighLevel inbox and calendar for agency clients. They go without these.
- Billing agencies.

## Anti-goals (a failure even if everything else works)

- A white-label client receives anything showing MagnetOS, Magnet Marketing, or our email address, or sees our WhatsApp number join their group.
- One agency's client runs on another agency's login, or falls back to ours.
- Any change to what existing Magnet Marketing clients receive or how their automations run.
- A second deployment of the app. Decided: one app and one database. The crons run in-process and assume one instance, so a second deployment on this database would double-send.

## Decisions made by the owner

- One app and one database, with an agency layer. Agencies don't log in for now, and the team manages everything.
- **One agency switcher in the top bar** (option A in the mockup), not a filter on each page.
- **One Google login per agency**, such as `kogan@marketingteam.pro`, never shared between agencies or with the house account. Each token then sees only that agency's profiles.
- **Tuesday is a meeting to collect access**, with nothing promised live that day. CallRail leads to WhatsApp goes live first after that. The order of later steps depends on which services Kogan buys and how many clients he has, which Bryce will find out.
- **Thin analytics is acceptable at first** if the data vendor can't pull other agencies' accounts. Decide on building our own data pulls after the vendor answers.
- **Automatic lead messages only in agency WhatsApp groups at first.** The team can read the groups. Manual sending (chat widget composer, `send_whatsapp_message` MCP tool, REST send), `/task` and 📌 are off for these groups. Bryce tells the owner about this setup.

## Design (the calls below are mine unless listed above)

### Agency record

New `Agency` model: name, kind (`HOUSE` or `WHITE_LABEL`), brand name, logo, and the owner's report email.

Every `ClientAccount` belongs to exactly one agency, through a required `agencyId` that defaults at database level to a fixed seeded house row, "Magnet Marketing". There is no "no agency" case.

The field lives only on `ClientAccount`. Projects get it through `Project.clientAccountId`; automations and tools through the client. INTERNAL projects have no client and appear only under "All agencies" and Magnet Marketing.

### Agency connections

New `AgencyConnection` model, unique per agency and service: service (`GOOGLE_GBP`, `GOOGLE_ADS`, `WHATSAPP`, `CALLRAIL`), an encrypted credentials blob using the existing `src/lib/agents/security/crypto.ts`, a display label (such as the connected email), status, and last error.

All per-agency access goes through one resolver, given a client or agency:

- **House agency:** keeps using today's env vars and `WhatsappConnection`, so nothing changes for existing clients.
- **White-label agency:** uses only its own connection. If that's missing or broken, the action **fails with a clear message and never falls back to ours**.

Per-client connections that already exist stay as they are: blog WordPress, `MetaConnection`, `YoutubeConnection`, `GhlLocation`.

### Admin page

`/admin/agencies`, for ADMIN and MANAGER: create an agency, set its brand, and connect each service. Google uses an OAuth flow with our existing clients and a purpose-bound state (`src/lib/oauth-state.ts`). CallRail takes an API key. WhatsApp takes a Whapi channel token.

### Switcher

At the top of the sidebar, under the brand, for team roles only. (The owner chose "the top bar", but the app's top navbar was retired, so this is the closest place; HighLevel's sub-account switcher sits in the same spot. On the collapsed rail it's an icon with a tooltip and menu.) Options: "All agencies" and one per agency. The choice is remembered per person in a cookie, and the sidebar always shows the current agency.

A server helper returns the current scope, and team list pages apply it: Projects, Clients, Dashboard, Automations client tabs, Analytics client lists, and Tools (Content, Photos, GBP, LSA, SEO Fixes, Vault, Video editor). LSA pages join through `ClientAccount.lsaCustomerId`.

- **Display only, not security.** It changes what a person sees. Schedulers, workers, MCP and REST ignore it.
- **New clients:** take the current agency. Under "All agencies" the Add client form requires a choice.
- **Client rows:** show an agency label when viewing "All agencies".

### Adding clients and starting projects

Add client and Create project work as today, plus the agency field. Add an **Import list** (CSV) for bulk onboarding on the Clients page; it creates clients under a chosen agency and validates before saving.

Agency clients don't go through the client onboarding wizard, because the client must never see MagnetOS. The team enters details directly and uses a new **Set up now** action that runs the existing `enqueueProvisioning(projectId)` to create boards and copy Drive templates. `ClientAccount` email is optional for white-label clients, unlike the current create modal.

### Client-facing silence

Default for white-label agencies: nothing automatic reaches a client except what this design explicitly enables (CallRail leads to WhatsApp). Enforced in two layers:

1. **No client users.** `createProject` and `assignClientToProject` don't create a CLIENT user or send a welcome email for white-label clients. That removes the recipient for portal invites, digests, ticket notifications and client-tour emails.
2. **A guard in `sendEmail`** (`src/lib/email.ts`, the single send path). If a recipient matches the contact or CC email of a white-label client, the send is skipped and logged. The manual client emails (Send Client Update, per-task emails, email reply drafts) are blocked this way too until branded sending exists, and the UI should say why.

WhatsApp system messages for a white-label client go through its agency's number or don't go at all. The Blog share-with-client flow, and any other flow that needs a portal user, is simply unavailable for these clients.

The planner must audit all client-reaching paths and list them in the plan. Starting points: every caller of `sendEmail` and `getProvider()`, plus send paths that skip `sendEmail`, such as `src/lib/email-replies/gmail.ts`, which needs the same guard.

**What "invisible" covers (my call):** what a client would realistically see: messages, emails, public posts, and the WordPress author on blog posts, which must be a generic or client-chosen name. Back-office traces that only show in admin settings are out of scope for this design. Facebook is out of scope anyway, so our Meta app's name doesn't come up yet; revisit it in the Facebook design.

### Back-office accounts we keep using (my call)

The "never fall back to ours" rule covers accounts a client or the outside world can see us through: the Google profile login, Google Ads, WhatsApp, CallRail, and email sending. These internal tools stay shared, because clients never see them: Google Drive (`GMAIL_*` token), the sidecar and Max subscription, image generation, and DataForSEO.

Project files, provisioning and video output live in our Drive. Drive sharing notifications must not reach clients, so nothing is shared with a client address. For photos, the agency shares a folder of client photos with us, and the team sets it as that client's photo folder in Photo settings.

### Analytics link (my call)

White-label clients get a magnet `clients` row, because SEO Autopilot, Monthly highlights, blog keyword data, the GBP loader and CallRail reporting key off `magnetClientId`. Until the vendor confirms it can pull an agency's accounts, the sync withholds that client's Ads, GA and Facebook ids, so the vendor's pipeline doesn't try them with our credentials. A `ClientAccount` still stores them.

### Agency WhatsApp

`getProvider()` currently caches one Whapi client with one token. Change it to resolve per agency, caching per token. The Whapi webhook handler identifies the channel by a per-agency webhook URL. Linking a project to a group lists groups for that client's agency.

Connect the number the agency already uses in its client groups, so no new number joins. Costs about $35/month per number (Whapi's listed price). Whapi is unofficial, so a ban is possible and would hit the agency's number: the agency should agree to this explicitly.

### CallRail leads to WhatsApp

Built in the app, not n8n as first suggested, because the reporting uses the same data.

- `ClientAccount.callrailAccountId` and `callrailCompanyId` map a client to a CallRail company. One API key can span an agency's accounts.
- Webhook route: `/api/integrations/callrail/webhooks/[connectionId]?t=<token>`, with an unguessable per-connection token. CallRail's signing key is per company, so we don't rely on it: the webhook only tells us a call id, and we fetch the call from CallRail's API with the agency's key and check its company belongs to that agency. A forged request can't invent a lead. Subscribe to post-call and call-modified.
- CallRail doesn't retry failed webhooks and can disable an integration after repeated failures, so the route always answers quickly, and a tick every 5 minutes polls recent calls to catch anything missed.
- Post-call fires up to about 20 minutes after hangup and may lack a recording. If there's no recording yet, wait for call-modified, then send anyway 30 minutes after the call started.
- Only calls that start after the toggle is turned on are forwarded, so turning it on never floods a group with old calls.
- Each call goes to WhatsApp **at most once**, through a dedupe record keyed by the CallRail call id, claimed atomically (the same pattern as `firstAutoReplyAt`).
- Message: caller name, number, source, time, recording link. Use the `recording_player` link: users report the direct `recording` link returns access denied. Confirm this works without a login before launch.
- Inbound calls only. Off by default per client, with a per-client toggle. Log failures and alert the team on Discord. No WhatsApp group linked: skip and log.

### Agency Google logins (GBP and LSA)

- **GBP:** `getGbpAccessToken()` and `listLocations()` become per-agency, including both the token cache and the 5-minute locations cache. The agency adds its own login (such as `kogan@marketingteam.pro`) as manager on its business group, and we connect that login once. Google says approval is per project and access is per profile, so agencies don't need their own API access.
- **LSA:** the same agency login is added to the agency's Google Ads manager account. `getAccessToken()` and `mccId()` become per-agency, including `login-customer-id`, which must be the agency's manager account. Today it's hardcoded to ours through `GOOGLE_LSA_MANAGER_CUSTOMER_ID`.
- **GBP loader:** `tools/gbp-ingest/gbp_ingest.py` runs on the external vendor with one refresh token, so it must support several tokens. How the tokens are supplied there is left to the builder.
- **Choosing the login (my call):** GBP and LSA functions already receive a location or customer id, so the login is resolved from that id: an id on a white-label client uses its agency's login, and anything else uses ours. This keeps every caller unchanged and means an id on a white-label client can never use our login. If the agency has no working login, the call fails.
- **Connecting:** the Agencies page runs Google sign-in with our existing OAuth clients (`GOOGLE_GBP_*`, `GOOGLE_ADS_*`), and stores the refresh token as an `AgencyConnection`. Google Ads also asks for the agency's manager account id. A revoked token marks the connection broken and alerts the team.
- **Project LSA tab:** stays hidden for white-label clients in this step, because it reads the withheld analytics id. The team uses Tools → LSA.
- **GBP analytics (my call):** once an agency's Google login is connected, its clients' GBP ids are pushed to analytics so the loader and GBP reports work. LSA, Ads, GA and Facebook ids stay withheld until the vendor question is answered. The loader gets extra agency tokens from `token_info_gmb_*.json` files next to its other credentials and tries each until one can read the location. Copying a token file to the vendor is a manual step for now.
- **Until this step ships:** the LSA and GBP ticks and the blog GBP connector skip white-label clients, and magnet sync also withholds their LSA and GBP ids, so nothing runs on our Google logins for them.

### Per-agency features (added 2026-11-07, decided by the owner)

The owner wants other agencies to get only specific tools and automations, set per agency. For now that's LSA and GBP.

- `Agency.features` is a list of enabled keys: `tool:lsa`, `tool:gbp`, `tool:content`, `tool:seo-fixes`, `tool:photos`, `tool:video`, `tool:vault`, and `automation:<key>` for each automation. The house agency always has everything, whatever the list says.
- New white-label agencies start with `tool:lsa` and `tool:gbp`, and no automations (my call). Edited in a **Features** checklist on the agency's page.
- **With an agency selected in the switcher:** the sidebar and the Automations hub only show its features. Opening a hidden page by URL shows "not enabled for this agency". (Only pages filtered this way: Clients, Projects and the rest stay.)
- **On All agencies:** every tool shows, but its client list leaves out clients whose agency doesn't have that feature.
- **Enforced on the server, not only in the menu:** enrolling refuses, scheduled and manual runs skip or refuse, and these rules don't read the switcher. A client enrolled earlier stops running if the feature is turned off.
- `tool:gbp` also gates a white-label client's GBP use from other automations: with it off, blog and photo publishing get no GBP location. CallRail leads aren't a feature; they have their own per-client toggle.

### CallRail in reporting

Store calls in a new magnet table (`callrail_calls`), because analytics reads magnet and the reconcile jobs already write there. Add it to the Calls KPI, the Leads views and the project Analytics tab, alongside `ghl_calls_all_subaccounts`, without double counting. A client on neither shows no calls.

Show GHL-only surfaces as not connected for these clients.

### Branded reports (scope to confirm)

The proposal is a monthly report under the agency's brand, sent to the agency owner, who decides what goes to his clients. Nothing goes directly to clients at first. **The owner's expectations aren't confirmed yet**, so write this phase's detailed design after Tuesday's meeting.

## Build order

Mine, chosen because Kogan's lead forwarding is the urgent ask:

1. Agency record, house backfill, switcher, Agencies page, client-facing silence.
2. Agency WhatsApp and CallRail leads to WhatsApp.
3. Import list and Set up now, if not already needed for step 2.
4. Agency Google logins (GBP, LSA, the loader).
5. CallRail in reporting.
6. Branded reports, after Tuesday's answers.

Each step ships on its own and changes nothing for existing clients.

## Constraints

- **Shared database:** dev and prod use the same Postgres. Migrations must be additive and safe with older code running. The default house `agencyId` keeps old code working. Write migration files with the Write tool, never PowerShell (a BOM breaks them).
- **Missed create paths:** the database default means a missed path would label a white-label client as house, which would exempt it from the silence rules. `clientAccount.create` lives in `src/actions/clients.ts`, `src/lib/onboarding/services.ts`, `src/lib/clients/upsert.ts` and `src/lib/clients/reconcile.ts`. Each must set the agency deliberately, with tests.
- **Automations stay independent:** gate per agency and per automation; don't couple behavior across automations.
- **Max subscription capacity:** agency clients add sidecar runs, and we've hit the usage cap before. Check capacity before enrolling agency clients in bulk, and enroll in small batches so house runs aren't crowded out (my call; no per-agency caps in this version). Anthropic's docs say plan credentials can't be routed on behalf of other users, which is why agencies don't trigger runs in this design. Team members running work for clients is how the sidecar works today, but Anthropic's docs also say plan limits assume ordinary individual use, so this is worth confirming with Anthropic as volume grows.
- **UI:** follow `docs/ui-patterns.md` and check light and dark modes.
- **Google OAuth:** if a consent screen is in Testing status, refresh tokens expire after 7 days. Check this before connecting agencies.

## Unverified

- Whether Google notifies other profile users when a manager is invited. Google does say users can see managers' names and emails, which is why we use a generic `marketingteam.pro` address.
- Which Google account the current GBP token belongs to.
- Whether the outside data vendor can pull Google Ads, GA and GSC from other agencies' accounts. Until confirmed, those parts of analytics may be empty for agency clients.
- CallRail's post-call timing and recording behavior come partly from community posts and third-party guides.

## Left to the builder

Exact schema names, the cookie mechanics, how the switcher looks within the UI patterns, CSV columns, the Discord channel for lead failures, and how the loader gets its tokens.

## References

- Research: AWS and others on shared tables with a tenant id as the default; HighLevel's agency and sub-account model; Railway's limit of 20 custom domains per service (for later).
- Related code: `src/lib/gbp/oauth.ts`, `src/lib/gbp/api.ts`, `src/lib/lsa/oauth.ts`, `src/lib/lsa/ads-api.ts`, `src/lib/whatsapp/provider/`, `src/lib/whatsapp/agent-send.ts`, `src/lib/automations/scheduler.ts`, `src/lib/email.ts`, `src/lib/gmail.ts`, `src/actions/projects.ts`.
- Mockup: `.superpowers/brainstorm/4930-1793979393/content/agency-workflow.html`.
