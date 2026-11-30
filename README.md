# grey-platform

Working name only. The product name shown to users comes from `PLATFORM_NAME`; there is no brand yet.

A grey-label, multi-agency project platform. Our team uses it to run every agency and every agency's clients. Each agency, Magnet Marketing included, is a tenant. The platform team account sees all agencies, and each agency gets a portal showing only its own clients: reports, onboarding forms and automation settings at launch. Agencies add clients through one non-branded intake form.

## Where it comes from

This repo is a full copy of MagnetOS (with history). MagnetOS stays live while this is built and is turned off at switch-over.

| Remote | Repo | Use |
|---|---|---|
| `origin` | `jom657/grey-platform` | this platform |
| `upstream` | `jom657/mm-tracker` | live MagnetOS; never push here |

Pull MagnetOS fixes:

```powershell
git fetch upstream; git merge upstream/staging
```

## Safety rules

- **Databases:** only `platform_*` (`platform_staging`, shadow `platform_shadow`, later `platform_prod`) on the VPS. **Never connect to the MagnetOS database.** `platform_staging` is a copy of production data: treat it like production.
- **`OUTBOUND_MODE`** = `off` | `test` | `live`, default `off`. In `off`, schedulers and workers don't start and every outbound send (email, WhatsApp, GBP, LSA, social, WordPress, CRM, CallRail, Discord, YouTube) is refused; `test` sends only to `OUTBOUND_TEST_ALLOWLIST`. Nothing reaches real clients until switch-over, which is the only step that sets `live`.
- Inbound webhooks (WhatsApp, CallRail, Stripe, Google, GHL, n8n) keep pointing at MagnetOS until switch-over.
- Don't run `npm run dev`, `npx prisma ...` or `npm test` until `.env` points at `platform_*` and sets `OUTBOUND_MODE=off` (setup runbook, steps 4–5).

## Docs

- Design spec: [`docs/superpowers/specs/2026-11-28-grey-label-platform-design.md`](docs/superpowers/specs/2026-11-28-grey-label-platform-design.md)
- Phase 0–1 plan: [`docs/superpowers/plans/2026-11-28-grey-label-phase-0-1.md`](docs/superpowers/plans/2026-11-28-grey-label-phase-0-1.md)
- Setup runbook: [`docs/superpowers/runbooks/2026-11-28-grey-platform-setup.md`](docs/superpowers/runbooks/2026-11-28-grey-platform-setup.md)
- Agent and developer rules: [`CLAUDE.md`](CLAUDE.md); architecture: [`docs/architecture.md`](docs/architecture.md); env vars: [`docs/environment-variables.md`](docs/environment-variables.md)

## Stack and commands

Next.js 16, React 19, TypeScript, Prisma 7 + PostgreSQL, NextAuth 5, BullMQ + Redis, Tailwind 4 + shadcn/ui. Deployed on Railway (`platform-staging`).

```bash
npm run dev          # dev server (localhost:3000)
npm run build        # production build
npm run lint         # ESLint
npx tsc --noEmit     # type check
npm test             # Jest
```

## License

Private.
