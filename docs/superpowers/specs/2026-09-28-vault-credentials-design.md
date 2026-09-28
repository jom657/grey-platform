# Vault Credentials (Vaultwarden ↔ MagnetOS) — Design

**Date:** 2026-09-28 · **Goal:** Bryce roadmap #3 (`docs/superpowers/goals/2026-09-27-bryce-roadmap.md`)

## Goal

Every client + agency login lives in the self-hosted **Vaultwarden** on `srv1176248`
(`https://vaultwarden-g3bj.srv1176248.hstgr.cloud`), organized per client. The team
adds logins from MagnetOS; existing Client Details credentials move into the vault;
clients read their own logins in the MagnetOS client portal. MagnetOS never stores
a password.

> **As built (2026-09-29):** the three-account design below was collapsed to **one
> service account** (`seo@magnetmarketingseo.com`, org **Admin** because this
> Vaultwarden has no Manager role). Separation between client and agency access is
> enforced by the bridge's route checks + the two bearer tokens. Actual setup,
> ids, and recovery steps: `docs/vault-bridge-setup-runbook.md`.

## Decisions (2026-09-28)

- **Store:** Vaultwarden is the single source of truth. MagnetOS keeps metadata only.
- **Organization:** one collection per client `Clients/<Business Name>`, plus
  `Agency/Company` and `Agency/Tools`. `Tools/Agent` (agent reader) is untouched.
- **v1 scope:** team form in MagnetOS; move Client Details credentials into the vault;
  **clients can read their own logins in the MagnetOS portal** (reveal on click).
  Team members can reveal too (Client Details used to show passwords in the clear).
- **Today's behavior is kept:** linked CLIENT users can already add / edit / delete
  Client Details credentials (`src/actions/overview.ts` only checks project access)
  and currently see passwords in plain text. v1 keeps add + edit for them (now
  vault-backed) so nothing regresses.
- **Edits:** client items can be updated from MagnetOS (team + that client), audited;
  Vaultwarden's per-item password history keeps the old values. **Agency items are
  create-only** (Bryce's "don't rewrite existing logins" rule applies there).
  Deleting in MagnetOS unlinks the row only; the vault item stays (removal happens
  in Vaultwarden).
- **Company credentials page** (added 2026-09-28): team members can browse and store
  company/tool logins in MagnetOS (Tools → Vault → Company). **Tiered reveal:**
  `Agency/Tools` → any team member; `Agency/Company` → ADMIN/MANAGER only;
  `Agency/Restricted` → never read by MagnetOS (Vaultwarden only). Agency items stay
  create-only from MagnetOS; changes happen in Vaultwarden.
- **Not in v1:** agent MCP tool (`vault_add_login`), deleting vault items from MagnetOS.

## Correction: where client credentials actually live (verified 2026-09-28)

Client logins are **not** in `OverviewCredential` (0 rows with a password). They are
**rows inside `ProjectOverview.sectionData` (JSON string)**, one array per section,
each row `Record<string,string>` with a client-generated `_id`:

| Section key | Written by | Rows with a password today |
|---|---|---|
| `allLogins` | Client Details → Credentials table (`project-overview.tsx` → `updateSectionData`) | 48 |
| `socialMediaAudit` | `POST/PUT /api/ext/projects/[id]/social-media-audit` (no UI) | 29 |
| `social`, `web20` | table definitions with a password column (0 today) | 0 |

23 projects are affected. **Live leaks** (plain-text passwords in responses):
`get_project_overview` MCP tool (returns the whole `sectionData` to any API key),
`GET /api/ext/projects/[id]/social-media-audit`, `GET /api/projects/[id]/overview`,
and `getProjectOverview` (UI; fine for the team today but must stop once vaulted).

So everywhere this spec says "Client Details credentials" / `OverviewCredential`,
read **credential rows in `sectionData`** (sections `allLogins`, `socialMediaAudit`,
`social`, `web20`). A vaulted row keeps all its fields except `password` (always
`""`) and gains `vaultItemId`. Every response that includes `sectionData` redacts
`password` from those sections and adds `passwordSet: "1"` when a secret exists
(vaulted or legacy). `OverviewCredential` (unused) gets the same treatment on its
own routes: `vaultItemId` column, passwords vaulted on write, never returned.

## Architecture

```
MagnetOS (Railway)                                srv1176248
┌──────────────────────────┐   HTTPS + bearer   ┌───────────────────────────────────────┐
│ server actions           │ ─────────────────► │ vault-bridge (Node, :443 via proxy)    │
│  addVaultLogin           │                    │   ├─ writer: bw serve 127.0.0.1:8087   │
│  moveCredentialToVault   │                    │   │   (MagnetOS Writer, Manager role)  │
│  revealVaultPassword     │                    │   ├─ reader: bw serve 127.0.0.1:8088   │
│ VaultEntry / VaultAudit  │                    │   │   (MagnetOS Client Reader,         │
│ (metadata + audit only)  │                    │   │    Can view on Clients/* only)     │
│                          │                    │   └─ agency: bw serve 127.0.0.1:8089   │
│                          │                    │       (MagnetOS Agency Reader,         │
│                          │                    │        Company + Tools only)           │
└──────────────────────────┘                    └──────────────┬────────────────────────┘
                                                               ▼
                                                     Vaultwarden (same host)
```

Three Vaultwarden accounts, three `bw serve` processes (`127.0.0.1:8087/8088/8089`),
one bridge:

| Account | Role / access | Used for |
|---|---|---|
| **MagnetOS Writer** | Manager; "Can manage" on collections it creates; "Can edit" on `Agency/Company`, `Agency/Tools` | Create collections + items, update client items. Never used to read a password. |
| **MagnetOS Client Reader** | User; "Can view" on each `Clients/*` collection (granted by the writer when it creates one); no Agency access | Client password reveal (team + client portal). Cannot see Agency logins even if the bridge has a bug. |
| **MagnetOS Agency Reader** | User; "Can view" on `Agency/Company` + `Agency/Tools` only; no `Clients/*`, no `Agency/Restricted` | Company page list + reveal. Cannot see client logins or restricted company logins. |

The bridge uses **two bearer tokens**: `VAULT_BRIDGE_TOKEN` (collections, create,
client update, client reveal) and `VAULT_BRIDGE_AGENCY_TOKEN` (agency list + reveal
only). A leak or bug on one path can't reach the other's passwords.

All three are unlocked headless with the same self-renewing pattern as the existing
`bw-agent` wrapper (Mode B: master password in a root-owned env file on the box,
acceptable because each account's reach is limited as above). `bw serve` listens on
localhost only; nothing but the bridge process can reach it.

## vault-bridge (new service)

Lives in the `magnetos-claude-sidecar` repo as `vault-bridge/` (like
`transcribe-service/`), deployed on `srv1176248` with Docker behind the box's
existing reverse proxy (`vault-bridge.srv1176248.hstgr.cloud` or similar; confirm
the proxy during deploy). Node + Fastify, `@bitwarden/cli` in the image.

Auth: `Authorization: Bearer <VAULT_BRIDGE_TOKEN>` on every route; constant-time
compare; per-route rate limits; JSON logs without secrets.

| Route | Account | Behavior |
|---|---|---|
| `GET /health` | – | Both sessions unlocked? Vaultwarden reachable? |
| `POST /collections/ensure` `{ name }` | writer | Find `name` (must start with `Clients/` or be `Agency/Company` / `Agency/Tools`); create if missing; on create, grant the **Team** group "Can edit" and the Client Reader "Can view" (Clients/* only). Returns `{ id, name, created }`. |
| `POST /logins` `{ collectionName, name, url?, username?, password, notes? }` | writer | Ensure collection → `sync` → refuse `409 DUPLICATE` when an item with the same name + host already exists in that collection → create the login item in the org + collection. Returns `{ itemId, collectionId }`. **Create only.** |
| `PUT /logins/:itemId` `{ collectionName, name?, url?, username?, password?, notes? }` | writer | `collectionName` must start with `Clients/` and the item must belong to it; patches only the given fields (Vaultwarden records the old password in the item's history). Agency items → `403`. |
| `POST /reveal` `{ itemId, collectionName }` | reader | `collectionName` must start with `Clients/`; item must belong to that collection; returns `{ password }`. `Cache-Control: no-store`. Rate-limited (60/min global). |

| `GET /agency/items` | agency reader (agency token) | Items in `Agency/Company` + `Agency/Tools`: `{ id, name, url, username, collection, revisionDate }`, **no passwords, no notes**. Includes items added directly in Vaultwarden. |
| `POST /agency/reveal` `{ itemId }` (agency token) | agency reader | Item must be in `Agency/Company` or `Agency/Tools`; returns `{ password, collection }`. `no-store`, rate-limited. |

There are no delete routes, no client-item listing, no Agency-edit route and no route
that touches `Agency/Restricted`. The bridge never logs request bodies.

## MagnetOS

### Data (additive migration)

**`VaultCollection`** — `id`, `clientAccountId String? @unique` (null = agency),
`name` (`Clients/Acme Roofing` / `Agency/Tools`), `vaultCollectionId`, timestamps.
Written from the bridge's `ensure` response — at client creation for new clients,
on demand for existing ones (see "Collection lifecycle").

**`VaultEntry`** — one row per login saved through MagnetOS:
`id`, `clientAccountId?`, `scope` (`CLIENT | AGENCY_COMPANY | AGENCY_TOOLS`),
`collectionName`, `vaultItemId`, `name` (platform), `url?`, `username?`, `notes?`,
`createdById`, `sourceCredentialId?` (when moved from Client Details), `createdAt`.
**No password column.**

**`VaultAudit`** — `id`, `vaultEntryId?`, `vaultItemId`, `collectionName`, `userId`,
`role`, `action` (`CREATE | UPDATE | REVEAL | UNLINK | MOVE`), `createdAt`. No
secret values.

**`OverviewCredential`** — add `vaultEntryId String?`. When set, `password` is null
and the UI shows the vault badge.

### Server code

- `src/lib/vault/bridge.ts` — typed client for the bridge routes (`ensure`, create,
  update, reveal, health); env
  `VAULT_BRIDGE_URL` + `VAULT_BRIDGE_TOKEN`; missing env → `isVaultConfigured()` false
  and every UI shows a "Vault not configured" state (silent no-op elsewhere).
- `src/lib/vault/naming.ts` — `clientCollectionName(businessName)` →
  `Clients/<name>` with `/` and control characters stripped; agency scope → fixed names.
- `src/actions/vault.ts`:
  - `addVaultLogin(input)` — ADMIN/MANAGER/MEMBER. Resolves the collection, calls
    `/logins`, writes `VaultEntry`. `409 DUPLICATE` → "Already in the vault" error.
  - `moveCredentialToVault(credentialId)` / `moveAllCredentialsToVault()` (ADMIN) —
    create the item from the `OverviewCredential` row, link `vaultEntryId`, null the
    password in the same transaction as the link. Credentials without a password move
    as metadata-only items (username/url/notes). Idempotent: rows with `vaultEntryId`
    are skipped. Credentials on projects without a `clientAccountId` are reported and
    skipped.
  - `listVaultEntries(filter)` — team.
  - `listAgencyCredentials()` — team; calls `/agency/items` (cached 60 s), returns
    metadata plus `canReveal` per row by role tier.
  - `revealAgencyPassword(itemId)` — `Agency/Tools` → ADMIN/MANAGER/MEMBER;
    `Agency/Company` → ADMIN/MANAGER (checked against the collection the bridge
    returns, not the client's claim). Same rate limit, `VaultAudit` REVEAL row with
    `vaultItemId` (agency items may have no `VaultEntry`).
  - `revealVaultPassword(vaultEntryId)` — **team**: any client entry; **CLIENT**:
    only entries whose `clientAccountId` matches a project where they are in
    `clientUsers` (same rule as the portal); never Agency entries (bridge enforces
    it too). Per-user limit **20 reveals / hour** (reuse the Redis+memory sliding
    window from `agent-send-rate-limit.ts`). Writes a `VaultAudit` REVEAL row before returning.
- Existing Client Details paths (`addCredential` / `updateCredential` /
  `deleteCredential` in `src/actions/overview.ts`, and the
  `/api/projects/[projectId]/overview/credentials` routes) change:
  - **add** → vault item in the project's client collection + `VaultEntry` +
    `OverviewCredential` with `password: null` and `vaultEntryId` set.
  - **update** on a vaulted row → `PUT /logins/:itemId` with the changed fields;
    metadata mirrored on the row; password never stored. On a legacy row → moves it
    to the vault first.
  - **delete** → removes the MagnetOS row + unlinks the `VaultEntry`; the vault item
    stays (confirm dialog says so).
  - `getProjectOverview` stops returning passwords entirely (the field is always
    null in the response); the UI reveals through `revealVaultPassword`.
  - Projects without a `clientAccountId` → credential saving returns a clear error
    ("Link this project to a client first").
  - Vault not configured → today's behavior is kept unchanged (so dev without the
    bridge still works), with a warning banner on the card.

### Collection lifecycle (decided 2026-09-28)

- **New clients, from launch onward:** the collection is created **right when the
  `ClientAccount` is created**. `ensureClientVaultCollection(clientAccountId)`
  (`src/lib/vault/collections.ts`) is enqueued after each create site:
  `src/actions/clients.ts` (Clients page), `src/lib/onboarding/services.ts`
  (onboarding/purchase), `src/lib/clients/upsert.ts` (shared find-or-create), and
  `src/lib/clients/reconcile.ts` (two sites). It runs on a BullMQ `vault` queue
  (3 attempts, exponential backoff; inline fallback when Redis is down, like
  provisioning) and is **best-effort**: client creation never waits on or fails
  because of the vault. Not configured → no-op.
- The job calls `POST /collections/ensure` (`Clients/<Business Name>`, grants Team +
  Client Reader) and upserts `VaultCollection` keyed by `clientAccountId`, storing the
  Vaultwarden collection **id** so later renames don't break the link.
- **Existing clients:** no bulk backfill. Their collection is created on demand the
  first time a login is saved or when **Move all to vault** processes their
  credentials (same ensure call).
- **Cancelled clients:** collection left untouched.
- **Renames:** out of scope for v1 — the collection keeps its original name (the
  link is by id); rename manually in Vaultwarden if needed.

### UI

- **Client Details → Credentials card** (team): vaulted rows show label, URL,
  username, a 🔒 *In Vaultwarden* badge, **Reveal** (masked → shown for 30 s, copy
  button), and **Open in Vaultwarden** (`<vault url>/#/vault?itemId=<id>`). Legacy
  rows show **Move to vault**. Admins see a **Move all to vault** button with a
  count. Adding a credential posts to the vault.
- **Client portal:** the same Client Details → Credentials card linked CLIENT users
  already see. They keep add + edit (vault-backed) and get Reveal + copy for their
  own client's entries. No Agency entries, no "Open in Vaultwarden" link, no Move
  buttons.
- **Tools → Vault** (team only; CLIENT users can't open it), three tabs:
  - **Company** (default): searchable table of every `Agency/Company` +
    `Agency/Tools` item (name, URL, username, collection chip, last changed) with
    Reveal + copy where the viewer's role allows it (locked icon + "Admins and
    managers only" otherwise) and **Open in Vaultwarden** for admins. **Save login**
    button → form (Company or Tools, platform, URL, username, password, notes);
    `409 DUPLICATE` → "Already in the vault".
  - **Client logins**: the same Save form with a client picker (active clients) plus
    the log of logins saved through MagnetOS (filter by client / creator).
  - **Audit** (ADMIN): every create / update / reveal / move with who and when.

## Setup (one-time, needs you)

1. In Vaultwarden: create **MagnetOS Writer** (org role Manager), **MagnetOS Client
   Reader** and **MagnetOS Agency Reader** (User), each with a personal API key;
   create group **Team** and collections `Agency/Company`, `Agency/Tools`,
   `Agency/Restricted`; give the writer "Can edit" on Company + Tools and the Agency
   Reader "Can view" on Company + Tools (nobody from MagnetOS on Restricted). Move
   bank / registrar-level logins into `Agency/Restricted` if they shouldn't be
   revealable in MagnetOS at all.
2. Confirm your Vaultwarden version lets a Manager create collections and grant
   access to them. If not, the writer needs the Admin role.
3. On `srv1176248`: place both accounts' credentials in a root-owned env file for the
   bridge (never in chat), deploy `vault-bridge`, add the proxy route.
4. Set `VAULT_BRIDGE_URL`, `VAULT_BRIDGE_TOKEN`, `VAULT_BRIDGE_AGENCY_TOKEN`,
   `VAULTWARDEN_WEB_URL` on Railway + local `.env`.
5. Run **Move all to vault** once, spot-check a few clients in Vaultwarden.

## Risks (accepted)

- A leaked `VAULT_BRIDGE_TOKEN` exposes read access to **client** passwords (not
  Agency) via `/reveal`, and create access. A leaked `VAULT_BRIDGE_AGENCY_TOKEN`
  exposes `Agency/Company` + `Agency/Tools` passwords (never `Agency/Restricted`).
  A full Railway compromise leaks both. Mitigations: HTTPS only, tokens only on
  Railway + the box, bridge rate limits, reveal audit, token rotation runbook, and
  keeping the most sensitive logins in `Agency/Restricted`.
- The writer can edit items in collections it manages if the bridge were
  compromised; the bridge only edits `Clients/*` items and has no delete code,
  Vaultwarden trash keeps deletes 30 days, items keep password history.
- Passwords transit MagnetOS memory once per save/reveal; never persisted or logged.

## Testing

Jest (MagnetOS): collection naming, action auth matrix (team vs CLIENT vs other
client vs Agency), duplicate handling, move-all idempotency + password nulling,
reveal rate limit + audit rows, "not configured" paths — bridge mocked.
Vitest (bridge): route auth, prefix enforcement (`Clients/` only on reveal),
duplicate detection, create-only surface (no other routes), with `bw serve` mocked.
Manual: one test client end-to-end (save → appears in `Clients/<name>` → Team +
Reader access present → client portal reveal works → Agency item not revealable).
Company page: a MEMBER can reveal a Tools item but not a Company item; an item added
directly in Vaultwarden shows up; nothing from `Agency/Restricted` appears.
