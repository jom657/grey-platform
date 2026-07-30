# Service catalog reorg — mirror the marketing site (à-la-carte)

**Status:** implemented · **Date:** 2026-07-30

## Goal

Reorganize MagnetOS's service catalog so it mirrors the taxonomy on
`magnetmarketingseo.com`: a set of **Marketing Packages** (bundles) plus
**individual à-la-carte Services** grouped by category, so a client can hold any
mix (e.g. *Omni Presence* + *Facebook Ads* + *GoHighLevel CRM*, or *GBP
Reinstatement* alone).

## Site taxonomy (source of truth, pulled from the nav 2026-07-30)

**Marketing Packages** (bundles)
- Foundation Package · Maps Domination · Omni Presence
- *Branding:* Brand Foundation · Brand Story Session · Logo Design

**Services** (à-la-carte)
- **SEO:** Local SEO · Website SEO · AI SEO/AEO · GBP Verification · GBP Reinstatement
- **Paid Ads:** Local Service Ads · Google Ads · Facebook Ads
- **Web & Content:** Web Design · Social Media Management · Hosting & Maintenance

**Automation & CRM:** GoHighLevel CRM · Reputation Management
*(MagnetOS is Magnet's own product — not a client service.)*

## Current model (what we're changing)

- `ServiceCode` enum = `SEO | WEB | ADS | WEB_OWEN`.
- `ClientService` is `@@unique([clientAccountId, code])` → **one offering per
  category** (single `packageKey`). This blocks à-la-carte.
- Foundation/Maps/Omni are modeled as **SEO packages**; Brand things as **WEB
  packages** — conflating *bundles* with *categories*.

## Target model

### Enum (minimal churn)
Keep `SEO`, `WEB`, `ADS`, `WEB_OWEN`; **add `PACKAGES` and `AUTOMATION`.**
Relabel via `SERVICE_META`: `WEB` → "Web & Content", `ADS` → "Paid Ads".
`WEB_OWEN` stays the internal whitelabel service (unchanged).

Group → code mapping:
| Site group | ServiceCode | Cadence |
|---|---|---|
| Marketing Packages | `PACKAGES` | mixed (per offering) |
| SEO | `SEO` | mixed |
| Paid Ads | `ADS` | monthly |
| Web & Content | `WEB` | mixed |
| Automation & CRM | `AUTOMATION` | monthly |

### `ClientService` becomes multi-row
Change unique key `@@unique([clientAccountId, code])` →
`@@unique([clientAccountId, code, packageKey])`, `packageKey` **required**.
A client's plan is now a *set* of `(code, packageKey)` offerings.

### Offerings per group (`SERVICE_PACKAGES`)
- **PACKAGES:** `foundation`, `maps-domination`, `omni-presence`,
  `brand-foundation`, `brand-story`, `logo-design`
- **SEO:** `local-seo`, `website-seo`, `ai-seo`, `gbp-verification`,
  `gbp-reinstatement`
- **ADS:** `local-service-ads`, `google-ads` (renamed from `pay-per-click`),
  `facebook-ads` *(Bing Ads: keep as built, or drop — see open decision)*
- **WEB:** `web-design`, `social-media`, `hosting`
- **AUTOMATION:** `gohighlevel-crm`, `reputation-management`

Each offering carries its onboarding question step(s). Bundles (Foundation/Maps/
Omni) carry the union of their component modules' steps (per the doc's
package→module map). `resolveSteps` already unions + dedups by `stepKey`, so a
client with a bundle *and* an overlapping à-la-carte service is asked once.

### Question steps: build status
- **Built already:** website-seo, ai-seo, gbp-verification, LSA, google-ads
  (=PPC steps), facebook-ads, web-design, social-media, hosting, reputation,
  brand-foundation, brand-story, logo.
- **Need building (2–3):** `local-seo` (extract the core local questions from
  today's `SEO_STEPS`), `gbp-reinstatement` (~8 Qs in the doc),
  `gohighlevel-crm` (~7 Qs in the doc).

### Pricing / cadence
- Social Media Management → **$997/mo** (from the site).
- Keep existing package prices (Foundation $397/mo, Maps $1,097/mo, Omni
  $1,997/mo, Brand Story $497, Brand Foundation $797, Web Design $2,497).
- Everything else (à-la-carte with no site price) → `priceCents: null` +
  `priceLabel` "Custom — quoted"; the team sets the real price in the billing UI.

## Existing-data migration (remap old rows)

`ClientService` rows are remapped by `(code, packageKey)`:
| Old (code / packageKey) | New (code / packageKey) |
|---|---|
| SEO / foundation, maps-domination, omni-presence | **PACKAGES** / same key |
| WEB / brand-foundation, brand-story | **PACKAGES** / same key |
| WEB / web-design | WEB / web-design (unchanged) |
| ADS / pay-per-click | ADS / **google-ads** |
| ADS / local-service-ads, facebook-ads, bing-ads | ADS / same key |
| SEO / null (legacy, no package) | SEO / **local-seo** |
| WEB_OWEN / * | unchanged (internal) |

Delivered as a data migration (idempotent SQL/Prisma) run alongside the schema
migration. `OnboardingStepState` rows are keyed by `stepKey` (not code), so
saved answers are unaffected by recoding.

## Affected files
- `prisma/schema.prisma` + new migration (enum values, `ClientService` unique
  key, data remap)
- `src/lib/onboarding/catalog.ts` (major: enum groups, offerings, steps,
  `SERVICE_ORDER`, `resolveSteps`/`resolveStepGroups` already generic)
- `src/actions/onboarding.ts` `loadServices` + `loadServiceDetails` (return N
  offerings per code, not one), `setProjectServices`, `addClientService`,
  `setServicePackage`
- `src/lib/onboarding/services.ts` (`parseServiceSelections`, `addClientServices`)
- `src/components/project/create-project-modal.tsx` (Services step → grouped
  multi-select of offerings)
- Project Settings service picker + client "Your plan" card (multi-offering)
- Provisioning (`ServicePackageConfig` is keyed by (code, packageKey) — still
  valid; per-offering board/drive mapping continues to work)
- MCP/REST `set_project_services` + shared `services.ts` write path

## Decisions (confirmed 2026-07-30)
1. **Bing Ads** — **keep** the built `bing-ads` offering under Paid Ads.
2. **Logo Design price** — **quote-based** (`priceCents: null`).
3. **Existing-data remap** — auto-run the data migration per the table above.
4. **Migration** — **generate and apply now** to the shared DB.

Actual live data (measured 2026-07-30, 19 rows / 97 accounts):
`SEO/(null)×1 → SEO/local-seo`; `SEO/maps-domination×1 → PACKAGES/maps-domination`;
`SEO/omni-presence×3 → PACKAGES/omni-presence`; `WEB/brand-foundation×1 →
PACKAGES/brand-foundation`; `WEB/web-design×7 → unchanged`; `ADS/(null)×1 →
ADS/google-ads`; `ADS/local-service-ads×3 → unchanged`; `ADS/pay-per-click×2 →
ADS/google-ads`. `packageKey` stays nullable (unique becomes
`(clientAccountId, code, packageKey)`); dedup any collisions keeping the oldest.

## Out of scope
- Industry pages, case studies, guides (marketing content, not services).
- Reworking billing/Stripe beyond surfacing multiple offerings per client.
