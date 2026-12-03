# Operator console: platform health home and agency-first navigation

Date: 2026-12-03. Owner: Jom. Status: draft for approval.

## 1. Why

The team view still looks and is organised like MagnetOS: Magnet running its own clients (Projects, Templates, My Tasks up front, Agencies tucked under Admin). In a grey-label platform the team's job is different (Jom, 2026-12-03):

- make sure every feature works and nothing is broken, for every agency;
- onboard agencies and their clients;
- support an agency when it needs help, by seeing its portal (Preview as agency, built in fde37f9).

The team does **not** do each client's daily work. Automations produce it and **the agency approves** what goes out to its clients, in its portal (Jom, 2026-12-03). The console should therefore answer two questions first: **is anything broken?** and **who still needs onboarding?**

Prior art (researched 2026-12-03):
- Vendasta's operator back office has an account health report (connection status, automation run rates, broken connections, errors).
- AgencyAnalytics notifies admins when a data source disconnects, with a Reconnect action.
- Leadsie shows, per client, which access has been granted.
- AWS SaaS Lens recommends tenant-first ops dashboards, layered from platform to tenant to detail.

## 2. Goals, non-goals, anti-goals

**Goals**
- A **Platform health** home for the team:
  - **Needs attention:** everything broken across all agencies, each with a plain-words reason and a fix link.
  - **Onboarding:** per agency, how many clients are fully connected and what access is missing.
  - **Agencies:** one health row per agency.
- **Agency-first navigation.** The sidebar is built around Health → Agencies → Onboarding → Clients → Analytics, with the existing tools under **Troubleshoot** and admin pages under **Settings**.
- **Agency workspace mode.** Choosing an agency in the switcher scopes the console to it, with a visible banner ("You're working in Agency SEO", **Preview as agency**, **Back to all agencies**).
- **Team alerts** when something breaks (live mode only; see §5).

**Non-goals (this round)**
- The cross-agency work queue (blogs to review, reviews to reply to). Jom decided the team doesn't need it.
- Agency approval screens in the portal. That is a separate, later piece, after analytics.
- An "act as agency" mode that can write. Preview stays read-only.
- A visual rebrand: logo, colours and fonts. This round covers structure and wording only.

**Anti-goals (a failure even if it works)**
- Any team screen showing "Magnet" or "MagnetOS", or treating Magnet differently from other agencies.
- The health page claiming "all good" while a login, fetch or automation is failing. This matches the analytics freshness rule: skips and failures count against health.
- Health queries that slow down as agencies grow. At 100 agencies × 75 clients the home must load in under about 1 s.
- Hiding the agency switcher's role. It is display scope for the team, never access control.

## 3. Constraints

- `CLAUDE.md` grey-label rules apply.
  - Team pages use `auth()` / `requireAdminOrManager()`. The agency switcher stays display-only.
  - Nothing agency-facing changes in this round.
- Read existing state. Add no new tracking unless something is missing. Sources:
  - **Logins:** `ClientConnection` / `AgencyConnection` / `PlatformConnection` status (`BROKEN`, old-OAuth-client reconnect flags), via the resolver's notion of broken.
  - **Analytics:** `analytics_meta.fetch_run` and `source_watermark` through the store's reader login. This covers failing sources, last success, and the freshness report from C5, including skipped sources.
  - **Automations:** `SkillRun` `FAILED` in the last 7 days, plus failed publishes (`BlogPost` / `SocialPost` failures, SEO fix failures).
  - **Client email:** `pickSender` result per agency (NONE = client email off) and `clientEmailStartsAt` (notice period).
  - **Onboarding:** `ClientDataSource` / `ClientDataSourceId` per required service (GBP, GSC, GA4, Ads, LSA where `tool:lsa`, website, Drive), plus the existing onboarding steps.
- Single Railway instance.
  - Health is computed on request with set-based queries (no per-client loops), cached about 60 s per scope.
  - Alerts come from the existing scheduler in live mode.
- UI uses semantic tokens and works in light and dark mode. `<main className="app-canvas">` stays the only scroll container.
- Hidden modules (`src/lib/platform/modules.ts`) keep working. New nav goes through `buildSidebarNav` in `src/components/shared/sidebar-nav.ts`.

## 4. Approaches considered

1. **Health home plus reorganised sidebar** (chosen by Jom). Fixes the "feels like MagnetOS" problem and gives the team its real job on the first screen. It reuses existing data and pages.
2. **Add a Health page only, keep today's sidebar.** Faster, but the app still reads as MagnetOS. Rejected.
3. **A separate admin app.** It duplicates screens, auth and deploys for one small team. Rejected.

## 5. Design

### 5.1 Navigation (team roles)

```
Health            ← new home (/dashboard redirects here for team roles)
Agencies          ← list + agency page (exists)
Onboarding        ← /health/onboarding: per agency/client access matrix (new view over existing data)
Clients           ← exists (/analytics/clients or the clients list)
Analytics         ← exists (/analytics)
Troubleshoot ▸    Content · GBP · SEO Fixes · LSA · Projects · Templates · My Tasks
Settings ▸        Users · System · WhatsApp · Onboarding templates · (hidden modules stay hidden)
```

- **All team members (ADMIN, MANAGER, MEMBER) see and land on Health and Onboarding** (Jom, 2026-12-03).
- Only ADMIN sees Settings. Fix links that lead to admin-only pages show only to ADMIN (others see the problem without the button).
- CLIENT and AGENCY users are unaffected.
- No route is removed. Old URLs keep working; only the menu changes.

### 5.2 Platform health page (`/health`)

```
Platform health                                   [All agencies ▾]
⚠ Needs attention (n)
  <Agency> · <Client> · <what's wrong, plain words> · <since>   [Fix]
Onboarding
  <Agency>  ████████░░  61 of 75 clients fully connected   ›
Agencies    Clients  Logins  Analytics  Automations  Client email
  <Agency>    75     2 ⚠     OK         OK           On (notice ends 10 Dec)
```

Needs-attention kinds, each with a fix link:

| Kind | Example | Fix link |
|---|---|---|
| Broken login (client, agency or grey) | "Google login broken: refresh refused" | Client or agency connections |
| Analytics source failing | "GA4 failing 3 nights: permission denied" | Client data sources card |
| Analytics stale | "No new GSC data for 5 days" | Data sources |
| Automation failed | "Blog publish failed: WordPress 401" | Run detail |
| Client email off | "No sender: connect Gmail or set reply-to" | Agency page |
| Grey account not connected | "Platform Google account not connected" | Agencies page card |

- Items are grouped and counted per agency and kind. Each item opens the existing page where it gets fixed.
- With an agency chosen in the switcher, everything is scoped to it.

### 5.3 Onboarding view (`/health/onboarding`)

- A matrix: rows are clients (grouped by agency); columns are services.
- **Required for every client (Jom, 2026-12-03):** Google Business Profile, Search Console, GA4, website access, Drive folder.
- **Only when used:** Google Ads, LSA. The team can mark either "not used" per client, so it isn't counted as missing.
- "Fully onboarded" = all five required items connected and working. A client on its agency's login or the grey login counts as connected when its source ids are set and active.
- Cells show connected / missing / broken / not used.
- The existing onboarding templates page stays at `/admin/onboarding` under Settings.
- Filter: "only clients with something missing".
- Agency-level checklist at the top: brand, reply-to, owner invited, own logins or grey fallback, `tool:analytics`.

### 5.4 Agency workspace mode

- The switcher keeps its current scoping. Add a banner while one agency is chosen: "You're working in <Agency>", with **Preview as agency** (existing) and **Back to all agencies**.
- The agency page (`/admin/agencies/[id]`) gets a health summary at the top, the same rows as §5.2 for that agency.

### 5.5 Problem list (my call, from the builder check)

- One platform-only table of problems: `PlatformIssue` (kind, agencyId, clientAccountId nullable, subjectKey unique, message, firstSeenAt, lastSeenAt, resolvedAt, lastAlertedAt). Add it to `PLATFORM_ONLY_MODELS`.
- A reconcile job (every 15 minutes, in every `OUTBOUND_MODE`, since it sends nothing) rebuilds it from current state with set-based queries. It also runs right after a Fix action for that subject. The health page reads only this table, so it stays fast at 100 agencies.
- **Resolved** = not found on the latest reconcile. An automation failure resolves when a later run for the same client and automation succeeds.
- One broken login is one problem; analytics sources that skip because of it are folded into it, not listed separately.
- Runs with no client or agency go to an "Unattributed" group.
- "Client email off" uses a pure, no-network `senderState()` placed next to `pickSender`, and `pickSender` uses it too, so there is one sender rule.
- Lists are grouped per agency and kind, capped with "and N more".

### 5.6 Alerts

- **Rule (Jom, 2026-12-03):** a new problem, or one unresolved for 24 h, goes into one digest to the Discord channel `platform-health`.
  - New env var `DISCORD_WEBHOOK_PLATFORM_HEALTH`, a platform setting.
  - At most hourly, deduplicated by `lastAlertedAt`.
- **Live mode only.** `OUTBOUND_MODE` off refuses team sends too, so before switch-over the health page is the only signal.
- Settings stay platform settings (not per agency).

## 6. White label

1. **Whose accounts?** Nothing new. Health reads login status and runs no resolver of its own, so it never triggers fallbacks.
2. **Sender:** alerts are team mail (grey sender, platform name) or Discord, never client mail.
3. **Reaches the client?** No. These are team-only pages.
4. **Roles and isolation:** team-only, behind `auth()`. Agency users are fenced out by `src/proxy.ts`. The switcher is display only. No portal code changes.
5. **Per-agency feature?** No. Health shows every agency.
6. **Data:** analytics health reads the store's `analytics_meta` through the reader login. No magnet DB.
7. **Agents and intake:** unaffected.
8. **Tests:**
   - two agencies, including one with a broken login and one healthy;
   - the health page counts skips and failures, never green when all sources are skipped;
   - MEMBER can't see Settings;
   - the alert digest is refused under `OUTBOUND_MODE=off`.

## 7. Left to the builder

- HighLevel and CallRail are out of scope (Jom, 2026-12-03): no health items, onboarding columns or alerts for them.
- The agency banner shows on every team page (layout level), using the switcher's existing storage.
- Exact query shapes.
- Whether `/dashboard` redirects to `/health` or `/health` replaces the dashboard content.
- Icon choices and the empty state ("All clear" when nothing needs attention).
- Moving the Admin pages' URLs under Settings is optional. Changing the menu is enough.
