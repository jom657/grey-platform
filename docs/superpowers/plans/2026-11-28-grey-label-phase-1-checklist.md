# Grey-label Phase 1 sign-off checklist

Plan: `2026-11-28-grey-label-phase-0-1.md`, Task 9. Code at `staging` 834a23d (Tasks 1–8, portal P1/P3, Drive follow-up).

**Where this was walked:** local dev (`npm run dev`) against `platform_dev` with `OUTBOUND_MODE=off`. The plan says staging (`platform_staging` on Railway); that service doesn't exist yet, so the staging walk is still open (last section).

## Automated checks (2026-12-01)

| Check | Result |
|---|---|
| `npm test` (Jest, main tree only) | 2,988 passed, 12 skipped |
| `npx tsc --noEmit` | clean |
| `npm run lint` | 46 errors, all in files identical to MagnetOS upstream (pre-existing). None in Phase 1 code. |
| `npm run build` | passes |
| `npm run test:tenant` (against `platform_dev`, canary seed) | 24/24 |

Note: Jest and ESLint also pick up `.claude/worktrees/*` copies left by side sessions; exclude them (`--testPathIgnorePatterns worktrees`, `--ignore-pattern '.claude/**'`) or remove the worktrees.

## Flows

| Flow | Light | Dark | Tester | Date | How |
|---|---|---|---|---|---|
| Safe mode blocks each channel (email, WhatsApp, GBP, LSA, social, WordPress, CRM, CallRail, Discord, YouTube, Drive, Vault, billing, magnet) | n/a | n/a | Claude | 2026-12-01 | Unit tests per channel; live: agency sign-in email refused with `OutboundBlockedError` (OUTBOUND_MODE=off), boot log "scheduler, workers and WhatsApp connection not started" |
| Branding on login / shell / emails (no Magnet text agency-facing) | ✓ | ✓ | Claude | 2026-12-01 | Login and shell show `PLATFORM_NAME` fallback "Client Portal"; portal and intake show the agency's client-facing name; `no-magnet-strings` test |
| Agency login fence: pages | ✓ | ✓ | Claude | 2026-12-01 | As Canary A owner: `/dashboard`, `/admin/agencies`, `/projects`, `/tools/vault` redirect |
| Agency login fence: APIs | n/a | n/a | Claude | 2026-12-01 | `/api/user/me`, `/api/projects`, `/api/ext/projects` → 403 |
| Agency login fence: crafted action call | n/a | n/a | Claude | 2026-12-01 | Unit tests (`auth()` returns null for AGENCY; actions refuse) |
| Portal shows only own clients; other agency's client by id → 404 | ✓ | ✓ | Claude | 2026-12-01 (404 checked 2026-11-29) | Canary A sees its 3 clients only |
| Tenant integration suite green | n/a | n/a | Claude | 2026-12-01 | `npm run test:tenant` 24/24 |
| Platform Google account: not-connected state | ✓ | ✓ | Claude | 2026-12-01 | Admin agencies page card: "Not connected", Connect disabled until `PLATFORM_GOOGLE_CLIENT_ID/SECRET` are set |
| Platform Google: connect / reconnect / revoke | | | | | **Open:** needs the team.marketing OAuth client |
| Sender: agency user code mail goes via platform sender only | n/a | n/a | Claude | 2026-12-01 | Unit tests; live: platform sender not connected → sign-in still answers generic success, code only in dev log |
| Sender: team mail, Magnet (HOUSE) client mail keeps house sender | n/a | n/a | Claude | 2026-12-01 | Unit tests (`sender.test.ts`, `email-guard.test.ts`); live send blocked by safe mode |
| Sender: platform disconnected → nothing sent, never env Gmail | n/a | n/a | Claude | 2026-12-01 | Unit tests |
| Intake: submit | ✓ (desktop) | ✓ (2026-11-29) | Claude | 2026-12-01 | Fresh Canary A link, "Thanks" screen with agency name |
| Intake: approve | ✓ | ✓ | Claude | 2026-11-29 | Created project under Canary A, answers on Onboarding, no CLIENT user |
| Intake: reject | ✓ | | Claude | 2026-12-01 | Queue item → Rejected |
| Intake: duplicate across agencies | ✓ | | Claude | 2026-11-29 | Canary B with Canary A's business → flagged, A untouched |
| Intake: rate limit | n/a | n/a | Claude | 2026-12-01 | Unit tests (5/hour per link, 20/day per IP) |
| Intake: rotated link | ✓ | | Claude | 2026-12-01 | "Make a new link" issues a new `/start/…` URL |
| Drive for agency clients uses the grey account | n/a | n/a | Claude | 2026-12-01 | Unit tests (`client-drive*.test.ts`); live needs the grey account |
| `upstream` merge works | n/a | n/a | Claude | 2026-12-01 | Scratch worktree: `git merge upstream/staging` → "Already up to date" (upstream unchanged since c34b66a, 2026-11-25). Re-try when MagnetOS gets new commits. |

## Still open before calling Phase 1 signed off on staging

1. Create the Railway `platform-staging` service (own Redis, `OUTBOUND_MODE=off`, new secrets) and the `platform_staging` database, then repeat the browser rows there.
2. Google OAuth client under team.marketing, connect `info@team.marketing`, then walk connect / reconnect / revoke and one `OUTBOUND_MODE=test` email to an allowlisted address.
3. Mobile-width intake walk on staging.
