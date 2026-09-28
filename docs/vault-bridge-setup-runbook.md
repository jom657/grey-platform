# Vault (Vaultwarden ↔ MagnetOS) — Setup & Recovery Runbook

How the credential vault was set up on 2026-09-28/29, step by step, so it can be
rebuilt from scratch (new server, lost container, rotated accounts). Follow the
parts in order. **Never paste secrets (API keys, master passwords, bridge tokens)
into chat, tickets or git.**

Related: design spec `docs/superpowers/specs/2026-09-28-vault-credentials-design.md`,
plan `docs/superpowers/plans/2026-09-28-vault-credentials.md`, bridge code
`magnetos-claude-sidecar` repo → `vault-bridge/`, CLAUDE.md → "Vault Credentials".

---

## 0. What we built (one-minute overview)

```
MagnetOS (Railway / local)                       srv1176248 (31.220.63.80)
  src/lib/vault/bridge.ts  ──HTTPS + bearer──►  Traefik (traefik-caw8, host network)
                                                   └► vault-bridge container (:8090)
                                                        └► bw serve 127.0.0.1:8087
                                                             (unlocked as seo@…)
                                                             └► Vaultwarden (vaultwarden-g3bj)
```

- **Vaultwarden** (`https://vaultwarden-g3bj.srv1176248.hstgr.cloud`) is the only
  place passwords live. Organization: **Magnet Marketing SEO**.
- **vault-bridge** (`https://vault-bridge.srv1176248.hstgr.cloud`) is a tiny service
  that can: create client collections, create logins, update client logins, reveal
  client / company passwords, list company items. It can't delete anything.
- **MagnetOS** never stores passwords. Credential rows keep a `vaultItemId`; every
  reveal is audited (`VaultAudit`) and rate-limited (20/hour/user).
- Two bearer tokens: **client token** (client collections/logins/reveal) and
  **agency token** (company list + reveal).

| Thing | Value |
|---|---|
| Server | `srv1176248` / `31.220.63.80` (Hostinger VPS; also runs claude-sidecar + transcribe) |
| Vaultwarden container | `vaultwarden-g3bj-vaultwarden-1` (`vaultwarden/server:latest`), compose dir `/docker/vaultwarden-g3bj` (Hostinger Docker Manager project `vaultwarden-g3bj`) |
| Reverse proxy | Traefik container `traefik-caw8-traefik-1`, **host network mode**, entrypoint `websecure`, cert resolver `letsencrypt` |
| DNS | `*.srv1176248.hstgr.cloud` → the server (wildcard; nothing to add for new subdomains) |
| Service account | `seo@magnetmarketingseo.com` (org role **Admin**) |
| Org id (current) | `49f793cc-5d0d-4fd7-8569-b462380e867a` |
| Group ids (current) | Team `9b007a23-abab-4693-8ecd-1f4ea7c732c4` · MagnetOS `3f10ecf3-73b0-4a0d-b2ad-7b0f9117616d` |
| Bridge code on server | `/root/magnetos/vault-bridge-src` (detached git worktree → `origin/main`) |
| Bridge secrets | `/etc/vault-bridge/bridge.env` (root, `chmod 600`) |

> The ids above change if the org or groups are ever recreated — re-read them
> (Part F) and update both env files.

---

## Part A — Vaultwarden server: enable groups

Groups are **off by default** in Vaultwarden and the bridge needs them.

1. **Back up first** (SSH on the server):
   ```bash
   docker cp vaultwarden-g3bj-vaultwarden-1:/data ./vaultwarden-backup-$(date +%F)
   ls ./vaultwarden-backup-$(date +%F)     # db.sqlite3, config.json, rsa_key*, attachments
   ```
2. **Set the env var.** In `/admin` the setting "Enable groups (BETA!)" sits under
   **Read-Only Config** — it can't be changed there. Set it on the container:
   - **hPanel** → VPS → Docker Manager → project **vaultwarden-g3bj** → environment
     variables → add `ORG_GROUPS_ENABLED` = `true` → Save / Redeploy, **or**
   - SSH: `cd /docker/vaultwarden-g3bj`, add `- ORG_GROUPS_ENABLED=true` under the
     service's `environment:` in `docker-compose.yml` (or `ORG_GROUPS_ENABLED=true`
     in its `.env`), then `docker compose up -d`.
3. **Verify:**
   ```bash
   docker exec vaultwarden-g3bj-vaultwarden-1 printenv ORG_GROUPS_ENABLED   # → true
   ```
   `/admin` → "Enable groups" now shows checked, and the web vault's
   **Admin Console → Magnet Marketing SEO** has a **Groups** entry under Members.

> `/admin` = `https://vaultwarden-g3bj.srv1176248.hstgr.cloud/admin`, signed in with
> the container's `ADMIN_TOKEN` (see hPanel env vars). It's the *server* admin
> panel — different from the web vault's "Admin Console".

---

## Part B — The service account (`seo@magnetmarketingseo.com`)

The bridge logs in as this one account. Everything it can see, the bridge can read.

1. **Invite it** (as `info@`, the org owner): web vault → **Admin Console** →
   **Magnet Marketing SEO** → **Members** → **Invite member** →
   `seo@magnetmarketingseo.com`. No direct collection access.
2. **Register / accept** (as `seo@`, in a **private window** so `info@` stays
   logged in): sign-ups are disabled on this Vaultwarden, but invited emails may
   register — open the invite email in the inbox, or go to
   `https://vaultwarden-g3bj.srv1176248.hstgr.cloud/#/signup` and use the exact
   invited email. Set a long master password (Generator). If the account already
   exists, just log in and accept.
3. **Confirm it** (as `info@`): Members → `seo@` → **⋮ → Confirm**. Until confirmed
   it can't decrypt anything in the org.
4. **Role = Admin** (as `info@`): Members → `seo@` → **Edit** → Role **Admin** → Save.
   - Why Admin: this web vault has **no Manager** role; **User** can't create
     collections; **Custom** with only "Create new collections" didn't work either.
   - Trade-off (accepted): an Admin can read **every** collection in the org,
     including `Agency/Restricted`. If truly sensitive logins must be unreachable,
     keep them in a **separate organization** `seo@` isn't in, or in `info@`'s
     personal vault.
5. Optional hardening: remove `seo@` from organizations it doesn't need (it was
   also in *Agent*, *Agent Tools*, *test*) — the bridge could read those too.

---

## Part C — Groups (Admin Console → Groups → New group)

| Group | Members | Collections tab |
|---|---|---|
| **MagnetOS** | only `seo@magnetmarketingseo.com` | Agency/Company, Agency/Tools (set in Part D) |
| **Team** | staff who should open client logins directly in Vaultwarden (at least `info@`). They must be members of *Magnet Marketing SEO* first | leave empty — the bridge adds each new client collection |

Quirk: Vaultwarden stores group access on collections as **Manage collection**,
even when "Edit items" is chosen (tested: it reverts on save). So Team members can
also rename / delete / re-share client collections. Passwords are unaffected.

---

## Part D — Collections (Admin Console → Collections → New → Collection)

The web vault **won't accept `/` in a name** — create parents and use
**"Nest collection under"**. The stored name is still `Agency/Company`, which is
what the bridge looks for.

| Create | Nest under | Edit access |
|---|---|---|
| `Agency` | – | only you (holds nothing) |
| `Company` | Agency | **MagnetOS → Edit items** (company logins: Stripe, Google admin…; revealable in MagnetOS by admins/managers) |
| `Tools` | Agency | **MagnetOS → Edit items** (SEO tools, software; revealable by all team) |
| `Restricted` | Agency | **no MagnetOS** (bank, registrar, master passwords) — see Part B trade-off |
| `Clients` | – | none (parent so `Clients/<Business>` collections nest neatly) |

Permission meanings (for MagnetOS): *View items* can't save; *Edit items, hidden
passwords* can't reveal; *Manage collection* is more than needed; **Edit items** ✅.

**Check as `seo@`** (private window, Password Manager → Magnet Marketing SEO): the
sidebar lists **Agency/Company** and **Agency/Tools**. New → Collection should offer
*Magnet Marketing SEO* in the Organization dropdown (needs the Admin role). Delete
any test collection afterwards.

---

## Part E — The API key (as `seo@`)

1. Private window, logged in as `seo@`.
2. Bottom-left: **Password Manager** (not Admin Console).
3. Sidebar **Settings → Security** → **Keys** tab → **API key** → **View API key** →
   enter `seo@`'s master password.
4. Copy **client_id** (must start with `user.`) → `BW_CLIENTID`, and
   **client_secret** → `BW_CLIENTSECRET`. `BW_PASSWORD` = `seo@`'s master password.

> Admin Console → Settings → Organization info → *View API key* is the
> **organization's** key (`organization.…`) — wrong one, it can't unlock a vault.

---

## Part F — The ids (as `info@`)

- **Org id:** Admin Console URL → `…/#/organizations/<ORG-ID>/…` → `VW_ORG_ID`.
- **Group ids:** Admin Console → **Groups**, press **F12 → Network**, type `groups` in
  the filter, **F5**, click the `groups` request → **Response**:
  `{"data":[{"id":"…","name":"MagnetOS"}, {"id":"…","name":"Team"}]}`.
  Team's id → `VW_TEAM_GROUP_ID`, MagnetOS's id → `VW_SERVICE_GROUP_ID`.
  (Opening a single group also shows its object with `"id"` and `"name"`.)

---

## Part G — Tokens and env files

### G1. Generate the two bridge tokens
Any machine: `openssl rand -hex 32` twice (or
`node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`).
First → `VAULT_BRIDGE_TOKEN` (client), second → `VAULT_BRIDGE_AGENCY_TOKEN`.
They must differ and be ≥ 32 chars (the bridge refuses to start otherwise).

### G2. Server — `/etc/vault-bridge/bridge.env`
```bash
sudo mkdir -p /etc/vault-bridge && sudo nano /etc/vault-bridge/bridge.env
```
```env
VAULTWARDEN_URL=https://vaultwarden-g3bj.srv1176248.hstgr.cloud
VW_ORG_ID=<Part F>
VW_TEAM_GROUP_ID=<Part F — Team>
VW_SERVICE_GROUP_ID=<Part F — MagnetOS>
BW_CLIENTID=<Part E — user.…>
BW_CLIENTSECRET=<Part E>
BW_PASSWORD=<seo@ master password>
VAULT_BRIDGE_TOKEN=<G1 first>
VAULT_BRIDGE_AGENCY_TOKEN=<G1 second>
PORT=8090
```
```bash
sudo chmod 600 /etc/vault-bridge/bridge.env
sudo grep -E '^[A-Z_]+=$' /etc/vault-bridge/bridge.env   # must print nothing
```
(Template: `vault-bridge/.env.example`. A local draft `vault-bridge/bridge.env` is
gitignored and excluded from the Docker image.)

### G3. MagnetOS — local `mm-tracker/.env` and **Railway** (same 4 values)
```env
VAULT_BRIDGE_URL=https://vault-bridge.srv1176248.hstgr.cloud
VAULT_BRIDGE_TOKEN=<same as bridge.env>
VAULT_BRIDGE_AGENCY_TOKEN=<same as bridge.env>
VAULTWARDEN_WEB_URL=https://vaultwarden-g3bj.srv1176248.hstgr.cloud
```
- Restart `npm run dev` after changing `.env`.
- **Never** put `BW_*` values on Railway (they unlock `seo@`, an org Admin). The local
  `.env` has a commented "vault-bridge SERVER values" block for reference only;
  MagnetOS doesn't read it.
- Unset = vault off: MagnetOS keeps legacy plaintext saves, reveal reads legacy
  values, responses are still redacted.

---

## Part H — Deploy the bridge (SSH on srv1176248)

No root password needed on your PC — the server's existing sidecar checkout already
pulls from GitHub (`jom657/magnetos-claude-sidecar`).

```bash
# 1. Get the code into its own folder (detached worktree — pulls elsewhere never change it)
cd /root/magnetos/claude-sidecar && git fetch origin
git worktree add --detach /root/magnetos/vault-bridge-src origin/main

# 2. Build + start (first build installs the Bitwarden CLI — a few minutes)
cd /root/magnetos/vault-bridge-src/vault-bridge && docker compose up -d --build

# 3. Watch start-up: expect "vault session up on 127.0.0.1:8087" and "listening on :8090"
docker compose logs -f vault-bridge      # Ctrl+C to stop watching

# 4. Health
curl -fsS https://vault-bridge.srv1176248.hstgr.cloud/health
# → {"ok":true,"writer":"unlocked","reader":"unlocked","agency":"unlocked"}
```

If the worktree folder already exists (re-deploy), skip step 1 and use Part K
"Update".

Routing needs nothing else: the compose file's Traefik labels
(`websecure`, `letsencrypt`, `Host(vault-bridge.srv1176248.hstgr.cloud)`,
network `vault_bridge`) match how Traefik publishes claude-sidecar
(`api.magnetos.io`). Traefik runs in host network mode, so it reaches the bridge
on its own network.

---

## Part I — Verify (from any machine with the tokens, e.g. the mm-tracker folder)

Git Bash, from `mm-tracker/`. Creates one throw-away collection + fake login.

```bash
set -a && . <(grep -E '^(VAULT_BRIDGE_URL|VAULT_BRIDGE_TOKEN|VAULT_BRIDGE_AGENCY_TOKEN)=' .env) && set +a
H1="Authorization: Bearer $VAULT_BRIDGE_TOKEN"; H2="Content-Type: application/json"; C="Clients/ZZ Bridge Test (delete me)"

curl -s "$VAULT_BRIDGE_URL/health"                                                   # ok:true
curl -s -o /dev/null -w "%{http_code}\n" "$VAULT_BRIDGE_URL/agency/items"            # 401 (no token)
curl -s -o /dev/null -w "%{http_code}\n" -H "$H1" "$VAULT_BRIDGE_URL/agency/items"   # 401 (wrong token)
curl -s -H "Authorization: Bearer $VAULT_BRIDGE_AGENCY_TOKEN" "$VAULT_BRIDGE_URL/agency/items"   # only Company/Tools items

curl -s -H "$H1" -H "$H2" -d "{\"name\":\"$C\"}" "$VAULT_BRIDGE_URL/collections/ensure"          # created:true
curl -s -H "$H1" -H "$H2" -d "{\"collectionName\":\"$C\",\"name\":\"Bridge test login\",\"url\":\"https://example.com\",\"username\":\"test\",\"password\":\"fake-123\",\"onDuplicate\":\"return\"}" "$VAULT_BRIDGE_URL/logins"   # → itemId
curl -s -H "$H1" -H "$H2" -d "{\"itemId\":\"<itemId>\",\"collectionName\":\"$C\"}" "$VAULT_BRIDGE_URL/reveal"   # fake-123
```

Results on 2026-09-29: all passed (create, reveal, duplicate → 409, update →
reveal shows new value, password history kept). **Clean up** in the web vault as
`info@`: delete the test login first, then the `ZZ Bridge Test (delete me)`
collection (deleting the collection first leaves the item "Unassigned").

Also check the new collection's **Edit access**: Team + MagnetOS listed (both show
"Manage collection" — expected quirk).

---

## Part J — MagnetOS side

1. Code: `src/lib/vault/*`, `src/actions/vault.ts`, Credentials cell, Tools → Vault
   page. Migration `20260929000000_vault` (applied to the shared DB).
2. Env: Part G3 (local + Railway).
3. Test locally: a test client project → Credentials → add a row with a password →
   Save → 🔒 badge, Reveal works; item appears in Vaultwarden under
   `Clients/<Business>`. Tools → Vault loads Company items.
4. Production order: push the leak fix (`fb43b48`) → staging → main; add Railway
   env; then the vault feature; then **Tools → Vault → Audit → Move all to vault**
   (admin, one time) for the legacy plaintext passwords (77 at discovery). Projects
   without a linked client are listed as skipped — link them, run it again.

---

## Part K — Operations

| Task | How |
|---|---|
| **Update the bridge** | `cd /root/magnetos/vault-bridge-src && git fetch origin && git checkout --detach origin/main && cd vault-bridge && docker compose up -d --build` |
| Logs / status | `cd /root/magnetos/vault-bridge-src/vault-bridge && docker compose logs --tail 100 vault-bridge` · `docker compose ps` |
| Restart (re-unlocks) | `docker compose restart vault-bridge` |
| **Rotate the bridge tokens** | Part G1 → update `bridge.env` **and** mm-tracker `.env` **and** Railway → `docker compose up -d` (bridge) → redeploy MagnetOS |
| `seo@` master password changed | update `BW_PASSWORD` in `bridge.env` → `docker compose up -d` |
| `seo@` API key rotated / 401 in logs | Part E → update `BW_CLIENTID`/`BW_CLIENTSECRET` → `docker compose down && docker volume rm vault-bridge_vault-bridge-home && docker compose up -d` (forces a fresh `bw login`) |
| Org / groups recreated | Part F → update `VW_*` in `bridge.env` (and the reference block in mm-tracker `.env`) → restart |
| Back up Vaultwarden | `docker cp vaultwarden-g3bj-vaultwarden-1:/data ./vaultwarden-backup-$(date +%F)` |

The sidecar's deploy (`docker compose up` in `/root/magnetos/claude-sidecar`) never
touches the bridge — it isn't in that compose file.

### Troubleshooting

| Symptom | Cause / fix |
|---|---|
| `/health` → `locked` or `unreachable` | Restart the bridge. Still failing → `docker compose logs vault-bridge` |
| Start-up fails at `bw login` | Wrong/revoked API key, or `client_id` is `organization.…` (must be `user.…`) |
| Start-up fails at `bw unlock` | Wrong `BW_PASSWORD` |
| Bridge refuses to start: "tokens must differ" / "32 characters" | Fix the two tokens (Part G1) |
| MagnetOS: "Vault bridge 401" | Token mismatch between Railway/.env and `bridge.env` |
| New client collections don't appear | `seo@` lost Admin role or is no longer confirmed in the org |
| Company tab shows unrelated items | Old bridge build — the list filter fix must be deployed (`fix/vault-bridge-collection-filter`, merged to main) |
| Logins added/moved in the web vault don't show in Tools → Vault | `bw serve` works from a local copy; press **Resync** (or reload the page — opening Tools → Vault syncs). Needs the sync fix (`fix/vault-bridge-sync-before-read`) deployed |
| Certificate error on the bridge URL | Traefik hasn't issued it yet (first request) or labels changed — compare with `docker inspect claude-sidecar` labels |

---

## Part L — Rebuild everything from scratch (checklist)

If the server is lost and rebuilt:

1. Restore Vaultwarden from backup (`/data`), or reinstall it and re-import.
2. Part A — `ORG_GROUPS_ENABLED=true`.
3. If the org/accounts were lost: Parts B, C, D (recreate `seo@`, groups,
   collections). If restored from backup, just verify them.
4. Part E — new API key if the account is new.
5. Part F — re-read org + group ids (they change if recreated).
6. Part G — new tokens (recommended) → `bridge.env`, mm-tracker `.env`, Railway.
7. Make sure Traefik is running with `websecure` + `letsencrypt` and the
   `*.srv1176248.hstgr.cloud` wildcard still resolves to the new server IP (or point
   `VAULT_BRIDGE_URL` at a new hostname).
8. Clone the sidecar repo to `/root/magnetos/claude-sidecar` if missing, then Part H.
9. Part I — verify; clean up the test collection.
10. Redeploy MagnetOS with the new env.

---

## Decisions & quirks log (why things are the way they are)

- **One account, not three.** Original design had Writer / Client Reader / Agency
  Reader; with the Writer needing edit on Company/Tools it could read them anyway,
  so the extra accounts added little. Separation now comes from the bridge's route
  checks + two tokens.
- **Admin role** — forced by this Vaultwarden (no Manager; Custom didn't create
  collections). See Part B trade-off.
- **Groups are "Manage collection"** — Vaultwarden behavior, accepted.
- **Nested names** — web vault forbids `/`; nesting stores `Parent/Child`.
- **Sync on demand, not on a timer** — `bw serve` answers from a local copy taken at
  unlock. MagnetOS asks the bridge to `POST /sync` when Tools → Vault is opened or
  Resync is pressed; reveals of an item missing from the copy sync once and retry.
- **`bw serve` list filters** — ignored for camelCase params; the bridge sends the
  lowercase CLI filters **and** filters results by `organizationId` +
  `collectionIds`. A strict org filter on collections is deliberately lenient to a
  missing field, so `/collections/ensure` can never create duplicates.
- **Client passwords lived in `ProjectOverview.sectionData`** (`allLogins`,
  `socialMediaAudit`), not `OverviewCredential`; they were returned in plain text by
  MCP/API until the redaction fix (`fb43b48`).
