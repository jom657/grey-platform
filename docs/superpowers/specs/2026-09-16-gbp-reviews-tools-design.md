# GBP Reviews — Tools page — design

**Date:** 2026-09-16
**Status:** Draft (awaiting review)
**Branch:** feat/gbp-reviews

## Problem

Managing Google Business Profile (GBP) reviews across many clients is manual:
log into each profile, read new reviews, write on-brand replies. This is the
"Reputation" phase of the capacity-scaling roadmap. Unlike LSA Booked/Archive,
GBP reviews have an **official, access-gated API** the agency is already
approved for — so we can read reviews and post replies directly, no portal
automation.

## Goal

A new admin/manager Tools page (`/tools/gbp`) to browse each location's reviews
and post **AI-drafted, human-approved** replies via the official API.

## Scope

### In (v1)
- **Location picker** — all locations under the agency Google account, with
  search + a "needs reply / low rating" filter.
- **Reviews list** per location — reviewer name, star rating, comment, date,
  reply status (Replied / Needs reply).
- **AI-drafted reply, review-first** — per unreplied review, a "Draft reply (AI)"
  button generates an on-brand reply (Haiku); the operator edits and clicks
  "Post reply" to publish. Nothing posts without the click.
- **Edit / delete** an existing owner reply.
- **Live fetch** on page load (short in-memory cache). No DB persistence.

### Out (v1.1+ / deferred)
- Persisting reviews (`GbpLocation`/`GbpReview`) + background polling.
- New-review **alerts** (WhatsApp/Discord) — needs persistence.
- Location → MagnetOS client **mapping** — only matters with persistence/alerts.
- Auto-drafting replies on a sweep (v1 is on-demand per review).
- GBP **Posts**, **Q&A**, **Insights** (separate future Tools capabilities).

## Auth & data source

- **One agency Google account** manages all client locations; **one OAuth refresh
  token with the `business.manage` scope** lists + replies across all of them.
- New env vars (mirroring the Ads OAuth block), all optional — when unset the page
  renders a "not configured" notice:
  - `GBP_OAUTH_CLIENT_ID`, `GBP_OAUTH_CLIENT_SECRET`, `GBP_OAUTH_REFRESH_TOKEN`
    (may reuse the existing Google OAuth client if it carries `business.manage`).
- **APIs used** (the account/project is already allowlisted):
  - Account Management: `GET accounts` (`mybusinessaccountmanagement/v1`).
  - Business Information: `GET accounts/{a}/locations` (`mybusinessbusinessinformation/v1`).
  - Reviews (access-gated v4, `mybusiness.googleapis.com/v4`):
    `GET accounts/{a}/locations/{l}/reviews`,
    `PUT .../reviews/{r}/reply`, `DELETE .../reviews/{r}/reply`.
- **Setup dependency:** if the `business.manage` refresh token doesn't exist yet,
  generate it once (OAuth consent with the scope on the agency account) — steps in
  the plan.

## Architecture

- `src/lib/gbp/oauth.ts` — access-token minting from the refresh token (mirrors
  `src/lib/lsa/oauth.ts`); `isGbpConfigured()`.
- `src/lib/gbp/api.ts` — typed client: `listLocations()`, `listReviews(location)`,
  `replyToReview(review, text)`, `deleteReply(review)`. 15-min cache on reads.
- `src/lib/gbp/types.ts` — `GbpLocation`, `GbpReview` (id, reviewer, starRating,
  comment, createTime, reply?).
- `src/lib/gbp/reply-drafter.ts` — Haiku drafts an on-brand reply from the review
  + business info; graceful fallback to a neutral template on no-key/parse-fail.
  API-billed (same pattern as `src/lib/lsa/reply-drafter.ts`), NOT the sidecar
  `review_responder` skill (subscription-billed / team-only).
- `src/actions/gbp.ts` — `requireAdminOrManager()`-gated: `listGbpLocations()`,
  `listGbpReviews(locationName)`, `draftGbpReply(locationName, reviewId)` (returns
  suggested text, no write), `postGbpReply(locationName, reviewId, text)`,
  `deleteGbpReply(locationName, reviewId)`.
- `src/app/(dashboard)/tools/gbp/page.tsx` — server page (force-dynamic), admin gate.
- `src/components/tools/gbp/GbpReviewsView.tsx` — location picker + reviews list +
  draft/edit/post reply UI, following the LSA Tools visual patterns.
- Sidebar: add "GBP" under the existing Tools group.

## Data flow

```
page → listGbpLocations() → gbp/api → Business Profile API (accounts+locations)
operator picks location → listGbpReviews(loc) → gbp/api → reviews v4 (cached)
operator clicks Draft → draftGbpReply() → reply-drafter (Haiku) → suggested text
operator edits + Post → postGbpReply() → gbp/api PUT reply → live on Google
```

## Error handling

- All API calls funnel through `gbp/api`; failures return typed errors the actions
  surface as friendly strings (not-configured, auth/token expired, rate-limited,
  not-found). The page shows a "not configured" state when `isGbpConfigured()` is
  false; a reply failure toasts and leaves the draft intact for retry.

## Testing

- `reply-drafter` (prompt build + parse/fallback) and `gbp/api` response parsing:
  unit-tested with `fetch` mocked. Actions covered where practical. Live posting is
  verified manually against a real profile during rollout.

## Files
- `src/lib/gbp/{oauth,api,types,reply-drafter}.ts` + tests
- `src/actions/gbp.ts`
- `src/app/(dashboard)/tools/gbp/page.tsx`
- `src/components/tools/gbp/GbpReviewsView.tsx`
- sidebar nav entry
- `.env` block for `GBP_OAUTH_*`
