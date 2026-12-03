# Clean-up backlog

Work to do **after** onboarding and analytics are in agencies' hands. Nothing here blocks go-live. Each item says why it was left and what "done" looks like.

## 1. MagnetOS features and tables the platform doesn't use

**Why it's here:** the platform is MagnetOS's codebase with unbuilt or unwanted areas **hidden**, not deleted (Jom, 2026-12-03: "hide only, rebrand later"; registry `src/lib/platform/modules.ts`). Their code still uses their tables, so `prisma/schema.prisma` and the 125 migrations create those tables in every `platform_*` database. They are empty and cost almost nothing, but they keep MagnetOS's shape in the code and schema.

**Areas to decide on (keep in grey-label form, or delete):**
- Billing / My Plan (Stripe)
- AI Agents pages (`/agents/*`) and their models; keep `/automations`
- Photos, Video editor, Vault, SEO Utils
- Admin pages: Departments, GHL integration, API keys, API docs
- WhatsApp (group policy, Whapi)
- HighLevel (CRM) and CallRail (paused: `PAUSED_FETCHERS`, HighLevel only fetched in live)
- Kanban projects / templates / My Tasks (now under Troubleshoot)
- Monthly highlights (inherited; reports are being rebuilt for agencies)

**Done means:** for each area Jom decides to drop:
1. delete its routes, components, actions, jobs, tests and docs;
2. remove its models from `prisma/schema.prisma` and `TENANT_MODELS` / `PLATFORM_ONLY_MODELS`;
3. add one migration that drops the tables (written with the Write tool, applied to `platform_*` only);
4. remove it from `src/lib/platform/modules.ts`.

Keep old migrations as they are; never rename or edit applied migrations.

## 2. Old MagnetOS analytics code (plan tasks C6b, C6c)

- **C6b:** move Home KPIs, Monthly highlights, portal reports, SEO Autopilot, blog, LSA, CRM and the clients/agencies/platform readers off `src/lib/magnet/*` onto the analytics store (`src/lib/analytics-store/read.ts`). `src/lib/highlights/facts.ts` must switch its rank-tracker snapshot read to `ClientAccount.analyticsKey` in the same change.
- **C6c:** delete `src/lib/magnet/*`, `magnetExecute`, `src/lib/clients/sync-magnet.ts` and `tools/gbp-ingest/`. Drop the `magnetClientId` columns (and rename `AnalyticsSnapshot.magnetClientId`). Add `src/lib/__tests__/no-magnet-db.test.ts`. Remove `MAGNET_DATABASE_URL*` from the docs.

## 3. Smaller leftovers

- `copyDriveFolderTree*` in `src/lib/google-drive.ts`: unused since the platform creates client folders itself (`drive.file`); delete with item 1.
- `ServicePackageConfig.driveTemplateFolderId`: no longer used for new copies; drop the column.
- Team screens in hidden modules still say "Magnet": `PlanView.tsx`, `api-docs-content.tsx`. Fix or delete with item 1.
- `Agency.kind` HOUSE vs WHITE_LABEL: no longer shown; remove house-only branches that remain.
- Preview-as-agency added two migrations (the second only adds an index); fine as they are, since applied migrations stay.

## 4. Operations to tighten before real client data builds up

- **Database network:** port 5432 is open to the internet (protected by passwords; `platform_prod` requires TLS). Upgrade Railway to Pro for static outbound IPs, then allow only those IPs (firewall + `pg_hba.conf`), for MagnetOS too.
- **Certificate check:** switch the database URLs from "encrypted, unverified" (`uselibpqcompat=true`, `sslaccept=accept_invalid_certs`) to verified TLS with `PGSSLROOTCERT` and `certs/platform-db-ca.crt` (`docs/runbooks/db-roles-and-network.md`, TLS section).
- **Backups:** choose a storage target and turn on the designed backups (operations design).
