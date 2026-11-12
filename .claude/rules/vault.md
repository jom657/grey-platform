---
paths:
  - "src/lib/vault/**"
  - "src/actions/vault.ts"
  - "src/components/tools/vault/**"
  - "src/components/project/credential-password-cell.tsx"
  - "src/app/api/projects/**/overview/**"
  - "src/app/api/ext/projects/**/overview/**"
  - "src/actions/project-overview*.ts"
---

# Vault credentials (Vaultwarden)

Every client + agency login lives in the self-hosted **Vaultwarden** on `srv1176248`; MagnetOS saves, reveals (audited, rate-limited) and migrates them but **never stores or returns a password**. Spec: `docs/superpowers/specs/2026-09-28-vault-credentials-design.md`; plan: `docs/superpowers/plans/2026-09-28-vault-credentials.md`.

- **Where client passwords live:** rows in `ProjectOverview.sectionData` credential sections (`allLogins`, `socialMediaAudit`, `social`, `web20` — `CREDENTIAL_SECTIONS` in `src/lib/vault/redact.ts`). A vaulted row has `password: ""` + `vaultItemId`. `OverviewCredential` (unused table) gets `vaultItemId` the same way.
- **Redaction everywhere:** `getProjectOverview`, `GET /api/projects/[id]/overview(+/credentials)`, `GET /api/ext/projects/[id]/overview`, `GET .../social-media-audit` and the `get_project_overview` MCP tool all run through `redactSectionDataString` / `redactCredential` → `password: ""` + `passwordSet`. Never add a read path that returns raw `sectionData`.
- **Save path:** `updateSectionData` (+ the credential routes/actions) → `vaultCredentialRows` (`src/lib/vault/rows.ts`): new/changed passwords → client collection `Clients/<Business>` via the bridge; legacy plaintext moves on the next save; removed rows are only unlinked (audited). Projects without `clientAccountId` can't store passwords ("Link this project to a client first").
- **Reveal:** `revealRowPassword` / `revealCredentialPassword` / `revealAgencyCredential` / `revealVaultEntry` in `src/actions/vault.ts`. Team → any client; CLIENT → only their linked project; `Agency/Tools` → team; `Agency/Company` → ADMIN/MANAGER; `Agency/Restricted` never reachable. 20 reveals/hour/user (in-memory, single replica). `VaultAudit` row written before every reveal.
- **Collections:** `ensureClientVaultCollection` (linked by Vaultwarden id in `VaultCollection`). New clients get theirs at creation via the BullMQ `vault` queue (`enqueueVaultCollection`, called from the 5 `clientAccount.create` sites; worker booted in `instrumentation.ts`); existing clients on demand.
- **UI:** Credentials tab cell (`credential-password-cell.tsx`: 🔒 badge, Reveal 30 s, copy, Open in Vaultwarden for team) + admin "Move to vault" note; **Tools → Vault** (`/tools/vault`, team) with Company / Client logins / Audit (admin) tabs and "Move all to vault".
- **Bridge:** `vault-bridge/` in the `magnetos-claude-sidecar` repo, deployed on `srv1176248` (31.220.63.80, same box as Vaultwarden + claude-sidecar) at `https://vault-bridge.srv1176248.hstgr.cloud` via host-mode Traefik. One localhost `bw serve` unlocked as the service account `seo@magnetmarketingseo.com` (org **Admin** — this Vaultwarden has no Manager role), two bearer tokens (client / agency), create + client-update + reveal routes only, no delete. Code lives in a detached git worktree `/root/magnetos/vault-bridge-src` pinned to `origin/main`; secrets in `/etc/vault-bridge/bridge.env`. Client lib: `src/lib/vault/bridge.ts`. **Setup / recovery runbook: `docs/vault-bridge-setup-runbook.md`.**
- **Not configured** (`VAULT_BRIDGE_URL`/token unset): writes keep plaintext (legacy), reveal reads legacy values, collection jobs no-op — responses are still redacted.
