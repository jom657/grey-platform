---
paths:
  - "src/lib/platform-health/**"
  - "src/app/(dashboard)/health/**"
  - "src/components/health/**"
  - "src/components/shared/AgencyWorkspaceBanner.tsx"
---

# Platform health (operator console)

Team-only pages `/health` and `/health/onboarding` (ADMIN, MANAGER, MEMBER all see and land on them; fix links to admin pages show for ADMIN only). The agency switcher (`getAgencyScope()`, cookie `agency-scope`) only scopes the view, never access. No team screen says "Magnet"; Magnet is an agency like any other. HighLevel and CallRail are out of scope (no problems, columns or alerts).

- **Problems** are `PlatformIssue` rows (unique `subjectKey`), rebuilt by `reconcileIssues` in `reconcile.ts` from set-based collectors in `collect.ts`. Kinds and subject keys: `LOGIN_BROKEN` (`login:<table>:<id>`, or `login:ClientAccount|Agency:<id>` for source skips no listed login explains), `GREY_NOT_CONNECTED` (`grey:GOOGLE`), `ANALYTICS_FAILING` (`analytics:<sourceKey>`, `analytics:store`), `ANALYTICS_STALE` (`stale:<sourceKey>`, `stale:fetch-off`), `AUTOMATION_FAILED` (`run:<client|none>:<automationId>`), `CLIENT_EMAIL_OFF` (`sender:<agencyId>`). One broken login is one row however many sources it stops. Skipped analytics sources count against health, never "All clear".
- **Reconcile triggers:** `ensureFreshIssues()` from pages (single-flight, at most every 15 min), `reconcileSubject(subjectKey)` after a Fix action, and the live-only cron `11-59/15 * * * *` in `src/lib/scheduler.ts`. Nothing runs from the cron before go-live, so pages must call `ensureFreshIssues`.
- **Fetch-off collapse:** when analytics fetching isn't running (not `live`, no `ANALYTICS_FETCH=on`) every source goes stale together; collect emits the single `stale:fetch-off` row instead of one per source.
- **Onboarding matrix** (`onboarding.ts`, `onboardingMatrix(scope)`): active clients x `GOOGLE_GBP`, `GOOGLE_GSC`, `GOOGLE_GA`, website (`ClientAccount.website`), Drive (`clientDrive`) required; `GOOGLE_ADS` and LSA only when used. Cells: `CONNECTED`, `MISSING`, `BROKEN` (open client `LOGIN_BROKEN`), `NOT_USED` (`unusedServices` has `GOOGLE_ADS` or `LSA`), `NOT_APPLICABLE` (LSA when the agency lacks `tool:lsa`). LSA is connected when the client's Ads id is in `lsaCustomerId`. An agency with zero clients still gets a row ("not set up"). Lists group by agency and kind, 10 rows per group then "and N more".
- **Navigation** (`src/components/shared/sidebar-nav.ts`): the team gets `primary` (Health, Agencies, Onboarding, plus Clients and Analytics for ADMIN/MANAGER), `troubleshoot` (Content, GBP, SEO Fixes, LSA, PM links, other tools) and `settings` (ADMIN only). CLIENT nav is unchanged; no route was removed. `AgencyWorkspaceBanner` shows the scoped agency.
- **Alerts** (`alerts.ts`): `sendHealthDigest` runs hourly at `20 * * * *`, one Discord message on channel `platform-health` (`DISCORD_WEBHOOK_PLATFORM_HEALTH`), grouped by agency, 25 lines then "and N more". Open issues alert when `lastAlertedAt` is null, or when open and last alerted more than 24 h ago. `lastAlertedAt` is set only after a successful send (`notifyDiscordResult`, same guard as `notifyDiscord`), so `OUTBOUND_MODE=off`, a missing webhook or a Discord error sends nothing and changes nothing.
- New models stay in `PLATFORM_ONLY_MODELS`; analytics health reads `analytics_meta` through the reader login only, never the magnet DB.
