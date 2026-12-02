# Grey-label platform (MagnetOS → neutral multi-agency app)

> **Superseded on data (Jom, 2026-12-01):** nothing is copied, restored or read from MagnetOS's database or the magnet analytics DB, at any time. Staging is seeded fresh, `platform_prod` starts empty, and Magnet Marketing is onboarded fresh like any agency; all analytics come from the source APIs into `platform_analytics`. Where §6.1 (staging data), §7 (switch-over `pg_dump`/restore) or §8.4 (magnet analytics DB) say otherwise, they are void. See CLAUDE.md and `2026-12-01-grey-client-parity-design.md`.

Status: draft for review (2026-11-28). Author: Jom + Claude. Decisions from Bryce are quoted from Discord, 2026-11-25 → 11-28.

## 1. Why

Bryce is starting a separate company (AgencySEO, `agencyseo.team.marketing`) that sells white-label SEO wholesale to other agencies, who resell it to their own clients under their own brand. Our team does the fulfilment in MagnetOS. Today, onboarding an agency's client means a team member creating the client, then the project, then filling onboarding forms by hand; Bryce tried teaching an agency to do it and it was too confusing. Agencies are waiting to sign up ("asking them to wait until we finish setting everything up for whitelabel").

Bryce's direction:
- "just rebrand magnetOS … to a grey label" on a non-branded domain, like 51 Blocks uses adash.io.
- Long term: agencies use it like GHL, "but only for their own clients" (option 3: agency staff and our team both work in it).
- Launch: "we can launch with 2. They really just need to see reports and be able to add details to onboarding forms and check their automation settings for their clients."
- The onboarding form is non-branded "so that if the agency owners wanted to they could forward it to a client". Most of the time the agency fills it.
- Send email from a grey-label address (`info@team.marketing`, Google Workspace), and use that account to manage GBPs and Search Console. Separate GSC/GA under the new domain.
- Domain: a subdomain of `team.marketing` or, preferably, a different short domain (undecided).

Jom's direction: build the grey-label app as its own project so live MagnetOS keeps working during the build; Magnet Marketing is onboarded onto it as an agency to test every function; MagnetOS is turned off once the grey app is finished. Nothing reaches agencies until each feature has been checked.

## 2. Goals, non-goals, anti-goals

**Goals**
1. One neutral, unbranded app ("the platform") that our whole team uses to run every agency and every agency's clients (a platform-wide company account).
2. Every agency, including Magnet Marketing, is a tenant. Agency staff see only their own clients.
3. Agencies can add a client through one non-branded intake form they can fill or forward.
4. Agency portal at launch (option 2): sign in, see reports, add/edit onboarding details, see automation settings, for their own clients only.
5. Agency-facing email comes from the grey-label sender; agency clients' Google work runs on the grey-label Google account unless the agency connects its own.
6. Live MagnetOS is untouched until switch-over; switch-over is rehearsed and reversible.
7. Every feature passes a written check (including cross-agency leak tests) on staging before agencies get it.

**Non-goals (for now)**
- Agency staff working in the kanban, running tools or automations themselves (option 3, a later phase built on the same isolation layer).
- Agency custom domains (each agency's own vanity domain), white-label mobile app, agency self-serve sign-up and billing/rebilling.
- Performance analytics (rankings, traffic, calls) for non-Magnet agency clients, unless Bryce asks for it in reports (open question Q2).
- AI Agents module (`/agents`), team chat and billing pages for agencies; they stay platform-team only.

**Anti-goals (failure even if it "works")**
- Any agency seeing, by any path (page, list, search, API, MCP, file link, email, log, AI prompt), another agency's clients.
- Anything showing "Magnet" or "MagnetOS" to an agency or an agency's client.
- Live Magnet clients getting double posts, emails or review replies because a copy of their data ran automations.
- Agencies testing broken features: nothing ships to them without the check in §9.
- Our credentials (Magnet's Gmail/Google/Ads/WhatsApp) ever used for another agency's client.

## 3. Constraints

- Same stack as MagnetOS (Next.js 16, Prisma 7, Postgres, NextAuth JWT, BullMQ/Redis, Railway Docker, Claude sidecar). See `CLAUDE.md`.
- MagnetOS dev and prod share one database today. The grey project must never point at it.
- Railway caps custom domains at 20 per service; fine for one app domain + a wildcard, not for per-agency vanity domains (later: Cloudflare for SaaS).
- Single Railway instance assumption (schedulers, in-memory rate limits) still holds for the platform at launch.
- Every LLM text call in Automations/Tools runs on the Claude sidecar under one Max subscription. More agencies means more load on that one subscription (see Q4).
- Credentials are never returned; all reads of `sectionData` go through `src/lib/vault/redact.ts`.
- The password Bryce posted in Discord must be rotated; integrations use Google OAuth, never the password.

## 4. Approaches considered

### 4a. Where the grey app lives
| | Picked? | Trade-off |
|---|---|---|
| **New repo, full copy with history, MagnetOS repo kept as `upstream` remote; own Railway service, own database, own domain** | **Yes** (Jom's call) | Live MagnetOS can't be broken by the build. Fixes made in MagnetOS during the build come over with `git merge upstream/main`. Cost: a second service + database to run until switch-over, and merges to keep up. |
| Same repo, long-lived branch, own service + database | No | Same safety; Jom prefers a separate project. Technically equivalent. |
| Blank new repo / hand-copied code | No | Every fix done twice; drifts within weeks. |
| Add agencies to live MagnetOS directly | No | New tenant code next to live client data on a shared prod/dev database; testing touches production. |

### 4b. Tenancy model
| | Picked? | Trade-off |
|---|---|---|
| **One platform, every agency (incl. Magnet) a tenant; our team is the platform account** (GHL model: platform → agencies → clients) | **Yes** | One login for our team; Magnet dogfoods every feature. Needs a real isolation layer. |
| One deployment per company (Magnet app + AgencySEO app) | No | Team juggles two apps; doesn't give "company account sees everything". |

### 4c. How agencies get in (launch)
| | Picked? | Trade-off |
|---|---|---|
| **A small separate agency portal (own route group, allowlist of pages) on the shared isolation layer** | **Yes** | Four pages to secure and test instead of the whole app. Option 3 later opens more of the app on the same layer. |
| Open the full app to agency users and lock every page | No (later, option 3) | ~440 auth checks in 74 action files plus ~28 REST/MCP routes, schedulers and file routes to make agency-aware before launch. Too much risk for the timeline. |

### 4d. Isolation technique
| | Picked? | Trade-off |
|---|---|---|
| **App-level: `agencyId` on the session, a tenant-scoped Prisma client (`$extends`) as the only DB handle agency code may import, lint ban on the raw client in agency code; Postgres RLS later as a second net on the most sensitive tables** | **Yes** | Works with pooling, transactions and BullMQ. Raw SQL and the unscoped client must be fenced off by lint + tests. |
| Postgres RLS as the primary guard | No (later layer) | Prisma's own RLS example is "not meant for production"; transaction and pooling caveats. |
| Schema/database per agency | No | Migrations multiply; wrong fit for one shared platform. |

## 5. Phases and timeline

Agencies are waiting now, but the grey app cannot be built and checked in a week. So the first week uses what MagnetOS already supports, and the grey app follows.

### Phase 0: bridge in live MagnetOS (this week, almost no code)
MagnetOS already has white-label agencies, per-agency Google connections, per-agency features, and the team doing the work. Use that:
1. Create each signing agency as a WHITE_LABEL agency at `/admin/agencies` and turn on its package features.
2. Intake: a GHL form (Bryce's original idea; GHL is already white-label so it's non-branded) on a `team.marketing` page, **one form per agency**, with that agency's `agencyId` fixed inside the GHL workflow (never a URL/hidden field someone could edit). Its workflow webhook calls the same REST path the Magnet website form uses: `POST /api/ext/projects` (with the `agencyId` and services; this is `provisionProject` in `src/lib/projects/provision.ts`) then `PATCH /api/ext/projects/[id]/forms`. The project is created straight away and our team reviews it afterwards; acceptable for the bridge because volume is low and every client is handled by the team anyway. If the GHL→REST glue is more than an afternoon, fall back to the team entering clients by hand for the first agencies.
3. Google: connect `info@team.marketing` as each new agency's Google (GBP) login with the existing Connect Google button. One Google account can be connected to several agencies; each gets its own token.
4. Email to agencies: sent by hand from `info@team.marketing` for now. White-label end clients still get nothing automatic.
5. Reports: produced by hand (or not at all) until Phase 2.

Phase 0 data lives in MagnetOS and moves to the platform at switch-over with everything else, so there is never a second database to merge.

### Phase 1: platform foundation (weeks 1–3, staging only)
§6.1–6.5: new repo/service/databases, safe mode, neutral branding, platform vs agency roles and the isolation layer, connections and email sender rules, intake page.

### Phase 2: agency portal (weeks 3–5, staging, then agencies)
§6.6. Magnet Marketing gets an agency login first and runs the full check in §9. Then a pilot agency. Then the rest.

### Phase 3: switch-over (after Phase 2 passes)
§7. MagnetOS stops; platform takes over all data, domains, webhooks.

### Phase 4: later
Magnet's logins moved from env vars into its agency connection (Magnet becomes a regular agency all the way down); option 3 (agency staff in kanban/tools/automations); agency custom domains; AI usage rebilling; performance reports.

## 6. Design

### 6.1 Project, environments, data
- **Repo:** new GitHub repo created as a full copy of `mm-tracker` with history. Remote `upstream` = MagnetOS repo. During the build, fixes land in MagnetOS first and are merged in with `git merge upstream/main`. Same branch flow as MagnetOS (`staging` → `main`).
- **Railway:** two new services from the new repo, `platform-staging` and `platform-prod`, each with its own Redis.
- **Databases (on the VPS, new, never the MagnetOS DB):** `platform_staging`, `platform_shadow` (for `prisma migrate dev`), and `platform_prod` (created at switch-over). Back up MagnetOS prod (`pg_dump`) before anything.
- **Staging data:** a copy of MagnetOS prod restored into `platform_staging`, plus two seeded fake agencies with fake clients ("canary" data, §9). The copy contains client credentials in `sectionData` and Vault references: same VPS, same access rules as prod.
- **Sidecar:** staging points at a sidecar that is not the production one, or at production with sends disabled (see safe mode). Builder's call; safe mode is the guarantee.

### 6.2 Safe mode (required before any copied data is loaded)
One env var, `OUTBOUND_MODE` = `off` | `test` | `live`. Default `off`. It is checked at the lowest shared layer of each outbound path, not only in the UI:
- node-cron jobs in `src/lib/scheduler.ts` and BullMQ workers: don't start (off) or run only against seeded fake clients (test).
- `sendEmail` / Gmail sends, WhatsApp sends (Whapi/Baileys), GBP posts and review replies, LSA replies, social publishing (Facebook/Instagram/LinkedIn/Pinterest/X/WordPress/Blogger/Tumblr/YouTube), WordPress/SEO fix pushes, CallRail lead messages, Discord alerts: refuse in `off`, allow only to allowlisted test recipients/accounts in `test`.
- Inbound webhooks (WhatsApp, CallRail, Stripe, Google) keep pointing at MagnetOS until switch-over.
- Staging and prod-before-switch-over both run `off`/`test`. Only switch-over sets `live`.
A test asserts each outbound helper refuses in `off`.

### 6.3 Neutral branding
- Platform identity from env: `PLATFORM_NAME`, `PLATFORM_LOGO_URL` (light + dark), `PLATFORM_URL`, `PLATFORM_SUPPORT_EMAIL`. Replace hardcoded "MagnetOS"/"Magnet Marketing" (≈339 matches in 184 files; key spots: `src/app/layout.tsx`, `src/app/(auth)/layout.tsx`, `src/app/page.tsx`, `public/logo_*.png`, email templates in `src/lib/email*` and `src/components/emails`, email preview routes, API docs content, analytics components).
- Platform-team screens show the platform name. Anything an agency or an agency's client sees shows that agency's brand (`Agency.brandName`, `logoUrl`, plus brand colours to add), or a neutral default if unset. Magnet Marketing's clients therefore still see Magnet's brand.
- A test greps rendered agency-facing pages and emails for "Magnet".

### 6.4 Roles and the isolation layer
- **Who is the platform (our call, confirm with Q1):** the platform has a neutral name chosen with the domain, not "AgencySEO" and not "Magnet". AgencySEO's team (our team) operates it and is not a tenant. Every agency already in MagnetOS (Magnet Marketing as the house agency, plus existing WHITE_LABEL agencies) becomes a portal tenant at switch-over.
- **Platform team:** today's ADMIN / MANAGER / MEMBER users. See every agency and every client (the "company account"). Unchanged behaviour inside the full app.
- **Agency users:** new. `User.agencyId` (nullable; set only for agency users) and a new role `AGENCY` with an agency-level sub-role (`owner` can invite/remove staff; `staff` cannot). `agencyId` and role go into the JWT in `src/lib/auth.ts`; the agency is re-read from the DB on each request so a removed user loses access immediately. A person is either a team user or an agency user, never both (our call): team members who test as Magnet Marketing use a separate agency account (e.g. an email alias), which is also how real agencies will experience it.
- **Hard fence:** `proxy.ts` (Next 16) sends any `AGENCY` user to the portal route group and rejects every other page and API route (allowlist: portal pages, the portal's own API routes, sign-in/out, file routes that pass the tenant check). Existing team-role guards (`requireAdminOrManager`, etc.) already reject non-team roles; add an explicit `AGENCY` rejection anywhere a guard only checks "is logged in" (`auth()` alone).
- **Tenant data layer:** `src/lib/tenant/` exports `tenantDb(ctx)`, a Prisma `$extends` client that injects the agency filter on every read and write for tenant-owned models (by `agencyId` on `ClientAccount`, and via `clientAccountId` / `projectId` relations for the models listed in the codebase survey). Portal code may import only `tenantDb`; an ESLint rule bans `@/lib/prisma` under the portal folders. Add a denormalised `agencyId` column to `Project` (backfilled from its `ClientAccount`) so project-scoped models filter on one column, not a join chain.
- **API keys / MCP:** agency users get no access keys at launch. Existing keys stay platform-wide.
- **Files:** every file-serving route (`src/app/api/files/[filename]`, blog/seo-fix downloads, video/brand assets, LSA recordings, uploads) checks that an agency user's agency owns the file's project/client.
- **Caches:** any cache key or in-memory map read by portal code includes `agencyId`.
- RLS on `ClientAccount`, credentials and `ProjectOverview` is a Phase 4 hardening item.

### 6.5 Connections, email sender, and the white-label rule change
Today a white-label client may never use "our" login (`AgencyConnectionError`). On the platform there are three kinds of account:
1. **The agency's own connection** (`AgencyConnection`), when it connects one.
2. **The platform's grey account** (`info@team.marketing`, Google Workspace): new, stored as platform-level connections (Gmail send, Google GBP, Google Search Console, GA as needed). Connected through Google OAuth on a platform settings page. Default for every agency that hasn't connected its own.
3. **Magnet's own accounts** (today's env vars): used only for the Magnet Marketing agency's clients, until Phase 4 moves them into Magnet's agency connection.

Rule on the platform: an agency client uses (1) if present, else (2). Never (3) unless the client belongs to the Magnet agency.

**Scope of the ban on Magnet's accounts (our call):** it covers everything done for or about a non-Magnet agency's client, including internal work: Drive folders and files (`src/lib/agencies/drive-folders.ts` → `ensureChildFolder` in `src/lib/google-drive.ts` runs on Magnet's `GMAIL_REFRESH_TOKEN` today), team notification and task emails about those clients, and Google storage. So the grey account's OAuth grant includes Drive, and the agency client Drive root moves to the grey account's Drive. Until switch-over (Phase 0, in MagnetOS) Magnet's Drive is used as today. **WhatsApp:** no grey WhatsApp number at launch; an agency client's WhatsApp group works only through the agency's own connection (read-only, as today), otherwise there is none. Missing/broken → fail as today. `getAgencyGoogleToken`, `src/lib/gbp/api.ts`, `src/lib/lsa/*`, and the Gmail sender resolve through one helper that implements this order.
- **Email:** agency-facing mail (portal invites, sign-in codes, intake confirmations, reports) is sent via the Gmail API as the grey account, branded with the agency's or the neutral brand. Magnet's own client email keeps Magnet's sender. ~~Agencies' end clients still receive nothing automatic~~ *Superseded by `2026-12-01-grey-client-parity-design.md` §6.7 (Task E2): every agency's clients get automatic email and portal access in their agency's name (its own Gmail, else the grey account with its brand and Reply-To), once the agency has a sender and a reply-to email and its 7-day notice has passed; the white-label drop is gone.*
- **Google OAuth app:** Google's consent screen shows the OAuth app's name. Create the grey account's Google Cloud project/OAuth client under `team.marketing` with the neutral name, so nothing shows Magnet.
- **Search Console / Analytics for the new domain:** set up by Bryce/Jom under the grey account; no code needed beyond the GA tag on public pages if wanted.

### 6.6 Intake form (Phase 1) and agency portal (Phase 2)

**Intake form**
- Public page on the platform domain: `/start/[agencyToken]`. One long-lived token per agency (hash stored, rotatable from the agency page; pattern from `src/lib/agencies/sign-in-links.ts`). Shows the agency's brand or a neutral one; never Magnet.
- Steps: business basics (catalog "General" group) → package(s) offered to that agency (offerings allowed by the agency's features) → that package's onboarding questions from the `/admin/onboarding` catalog → access steps written for a business owner (e.g. "add info@team.marketing as a manager on your Google Business Profile", with a how-to). No passwords collected at launch; if a login is ever collected it goes to the Vault/redacted credential rows, never plain fields.
- On submit: create an `IntakeSubmission` (agencyId, answers JSON, status `PENDING`/`APPROVED`/`REJECTED`). Platform team reviews it in a queue on the agency's page; **Approve** runs `provisionProject` from `src/lib/projects/provision.ts` (the REST/MCP one with dedup, not the board/Drive auto-provisioner in `src/lib/provisioning/provision.ts`; agencyId from the token, never from the form) → `setProjectFormAnswers` → Drive folder (`drive-folders.ts`, on the grey account per §6.5). Rate-limit and add a honeypot field.
- **Duplicates (our call):** a repeat from the same agency merges via the existing dedup. If the business already belongs to *another* agency, `provisionProject` throws its 409 conflict; the submission then stays `PENDING` with a "possible duplicate of another agency's client" flag visible only to the platform team, and the submitting agency sees the same neutral "received" message as any submission. Nothing tells agency B that agency A exists, and nothing merges across agencies.
- Logged-in agency users get the same form inside the portal ("Add client").

**Agency portal (option 2)** at `/portal`, separate layout, agency branding:
1. **Clients:** list of the agency's clients with status (onboarding %, active automations, last work delivered).
2. **Client → Onboarding:** view and edit onboarding answers (the same catalog-driven form; writes through `setProjectFormAnswers` with the tenant check). Credential rows always redacted.
3. **Client → Automations:** read-only view of which automations are on for this client and their main settings (Bryce: "check"). Editing is a later decision.
4. **Client → Reports:** content per Q2. Proposed default: a monthly **work report** built from data we already store (blog posts and placements, GBP posts, review replies, SEO fixes, photos, videos) with links, viewable and downloadable (PDF later).
5. **Team** (agency owner only): invite/remove agency staff. Sign-in by emailed code, like the existing client-code provider, sent from the grey sender.

## 7. Switch-over plan (Phase 3)
1. Announce a short freeze; stop MagnetOS schedulers/workers.
2. `pg_dump` MagnetOS prod; restore into `platform_prod`; run platform migrations (backfill `Project.agencyId`, new tables).
3. Set platform Railway env (Magnet's env vars for the Magnet agency, grey account connections, `OUTBOUND_MODE=live`), deploy.
4. Repoint domains and webhooks: WhatsApp (Whapi + agency webhooks), CallRail, Stripe, Google OAuth redirect URIs, Muse/MCP base URLs, Discord, any n8n/GHL/website form targets.
5. Smoke test the §9 checklist on production with Magnet's own data.
6. Keep MagnetOS stopped (not deleted) with its database for at least two weeks for rollback. Rollback = repoint domains/webhooks back and restart MagnetOS.
A full rehearsal of steps 2–5 runs on staging first.

## 8. White label (per CLAUDE.md checklist)
1. **Whose accounts:** agency's own connection → platform grey account → fail. Magnet's env logins only for the Magnet agency (§6.5). This deliberately replaces "never fall back" with "fall back to the grey account, never to Magnet's".
2. **Reaches the client:** agencies' end clients still get nothing automatic; existing guards stay. Agency users are not "clients" and do receive portal email from the grey sender. No Magnet name anywhere agency-facing.
3. **Per-agency feature:** existing `Agency.features` gate tools/automations; the portal shows only what the agency has. Portal access itself is on for every agency.
4. **Data and analytics:** non-Magnet clients' platform ids aren't sent to the magnet analytics DB (unchanged). Reports at launch use MagnetOS's own work data only.
5. **What the team sees:** platform team sees everything; agency switcher stays display-only for the team. Agency users are fenced by session `agencyId`, never the switcher.
6. **Agents:** AI Agents module and access keys stay platform-team only. MCP/REST unchanged at launch.
7. **Tests:** §9 cross-agency suite, plus house (Magnet) vs agency tests for the connection order and email guards.

## 9. Verification ("check every feature before deploy")
- **Two canary agencies** seeded on staging with unique marker strings in names, answers, files and credentials.
- **Cross-agency suite (CI, every PR):** for every portal page, server action, API route and file route, sign in as agency B and try to list/read/update/delete agency A's records by id; expect 404/empty. Grep responses, emails, logs and sidecar prompts for agency A's markers.
- **Static checks:** ESLint ban on the raw Prisma client in portal code; a test that fails when a new Prisma model has no tenant path and isn't on the allowlist of platform-only models.
- **Safe-mode tests** (§6.2) and **branding tests** (§6.3).
- **Feature checklist per phase:** a written list (in `docs/superpowers/plans/`) of every flow, checked on staging in light and dark mode, first by the team, then by Magnet Marketing acting as an agency. A feature is turned on for real agencies only when its row is checked.
- **Pilot:** one friendly agency for a week before the rest.

## 10. Open questions (need Bryce)

Q2, Q4 and Q5 block Phase 2 work (Reports page, intake package steps, any AI metering), so they're needed before Phase 1 ends. Q1 is needed this week.

1. **Domain:** short new domain, or a `team.marketing` subdomain? Needed early (DNS, OAuth redirect URIs, email).
2. **Reports:** work report (what we delivered, with links), performance (rankings/traffic/calls, needs new data connections), or monthly highlights?
3. **Grey sender scope:** "connect our agents to a different email sender": which emails exactly (portal/agency emails, AI Agents client updates, task emails)? And do agencies' end clients ever get email from us, or never?
4. **AI usage:** every automation runs on our single Claude Max subscription via the sidecar. With many agencies, who pays and is there a cap per agency? (Capacity and terms risk.)
5. **Packages:** the AgencySEO package list and what's in each, to map to catalog offerings and agency features.
6. **Automation settings in the portal:** view only (as built) or can agencies change some settings?
7. **Rotate the `info@team.marketing` password** that was posted in Discord.

## 11. Left to the builder
- Exact Prisma shape of `IntakeSubmission`, platform connections (new model vs reserved row), agency sub-roles.
- How `tenantDb` maps each model to its tenant path; which models get a denormalised `agencyId`.
- Portal UI layout (follow `docs/ui-patterns.md`, both themes).
- Staging sidecar arrangement.
- GHL→REST glue for Phase 0 (GHL workflow webhook vs n8n).
