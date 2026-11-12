---
paths:
  - "src/lib/muse/**"
  - "src/app/api/muse/**"
  - "src/actions/muse-keys.ts"
  - "src/components/project/muse-connector-card.tsx"
---

# Muse connector (/api/muse/v1)

Per-client REST API for a client's **Muse** (Meta's personal agent, branded "MagBot"), added as a Muse custom connector (OpenAPI URL + bearer key). Separate from `/api/ext` and the global `AgentAccessKey`. Spec: `docs/superpowers/specs/2026-10-08-muse-connector-design.md`.
- **Keys** (`MuseKey`): one project each; `mmk_live_…` token shown once, stored only as sha256; Bearer header only (no `?api_key=`). Revoke = immediate; Rotate = new key + old one expires in 24h; ≤ 5 active per project. Managed by ADMIN/MANAGER in Project Settings → **Muse connector** (`MuseConnectorCard`, `src/actions/muse-keys.ts`).
- **Pipeline** (`src/lib/muse/pipeline.ts` `withMuse(kind, handler)`): key → project, per-project rate limit (reads 120/min; writes 10/min + 60/h, Redis + memory fallback), optional `Idempotency-Key` replay, 16 KB body cap, `MuseAuditLog` row for every call (incl. 401/429), `no-store` + `nosniff`, errors `{ error: { code, message } }`.
- **Reads** (`reads.ts`): `/me`, `/tasks` (all boards; status derived from column), `/tasks/{id}` (drops `[INTERNAL]` comments), `/client-details` (credential sections removed entirely, `OverviewCredential` never selected), `/forms`, `/knowledge` (`buildClientContext`, never the Brain credentials field). Public `/openapi.json`.
- **Writes** (`writes.ts`): `complete` (moves to the board's Done column + summary/files comment; idempotent; 409 without a Done column), `note`, `stalled` (comment + in-app notification to owner + assignees). Author is the inactive system user `MagBot (Muse)` (`bot-user.ts`). Nothing else is writable.
- Phase 2 (not built): `/skills` served from a separate GitHub skills repo synced into MagnetOS, `/events`, MCP wrapper.
