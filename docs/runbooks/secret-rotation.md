# Runbook: rotating secrets

When: on a schedule (yearly for the encryption key and database passwords), when someone with access leaves, or at once when a secret may have leaked (posted in chat, committed, seen in a log). Design: operations design §5.2.

Rules for every rotation:
- Secrets live in Railway env per service (`platform-staging`, `platform-prod`) and are **escrowed in Vaultwarden**. Update Vaultwarden **before** Railway, so the escrow never lags.
- One environment at a time: staging first, check it, then prod.
- Never paste a secret into chat, a ticket, a commit or this file. Generate on a trusted machine.

---

## 1. Encryption key (`AGENT_ENCRYPTION_KEYS`)

Encrypts every stored OAuth token, credential and API key (`src/lib/agents/security/crypto.ts`, AES-256-GCM). Ciphertexts carry the id of the key that wrote them: `k2:<iv>:<tag>:<ciphertext>`. Ciphertexts from before key versioning have no prefix and are read with `k1`.

Format: `AGENT_ENCRYPTION_KEYS="k1:<64 hex>,k2:<64 hex>"`, **newest last**. New writes use the last key; reads pick the key named by the prefix; an unknown id fails with `Unknown encryption key id "kN"`. When `AGENT_ENCRYPTION_KEYS` is unset the app uses `AGENT_ENCRYPTION_KEY` as `k1`.

**Rollback warning:** from the first deploy of key versioning (commit `f555d19`, `feat(ops): versioned encryption keys…`) every new or refreshed token is written as `k1:…` (or `k2:…`), even with only `AGENT_ENCRYPTION_KEY` set. An image **older than that commit** can't read prefixed values (it fails with `Invalid encrypted key format`), so rolling back past it breaks every connection written or refreshed since. Roll back only to images that contain key versioning; if an older image is unavoidable, the affected connections must be reconnected.

**Losing a key that still has ciphertexts = those tokens and credentials are gone** (every agency reconnects). Never remove a key before step 1.5 says zero rows use it.

### 1.1 Move to the keyring (first time only)
If the environment still uses `AGENT_ENCRYPTION_KEY`: set `AGENT_ENCRYPTION_KEYS="k1:<same value as AGENT_ENCRYPTION_KEY>"`, deploy, check that a connection still works (e.g. an agency's Google connection test), then delete `AGENT_ENCRYPTION_KEY` from Railway. Nothing is re-encrypted; old rows (unprefixed) and new rows (`k1:`) both read with `k1`.

### 1.2 Add the new key
```bash
openssl rand -hex 32
```
Save it in Vaultwarden as "platform `<env>` encryption key k2" (next to k1). Then in Railway: `AGENT_ENCRYPTION_KEYS="k1:<k1 hex>,k2:<k2 hex>"`. Ids only grow (`k3`, `k4`, …); never reuse an id for a different key.

### 1.3 Deploy
After the deploy, new writes are `k2:`, and everything older still decrypts. Smoke test: reconnect or refresh one test connection and check its stored value starts with `k2:`.

### 1.4 Re-encrypt old rows
A one-off job (script `prisma/reencrypt-secrets.ts`, to be written the first time it's needed) running under the migrate role with the same env as the app. For each encrypted column below, in batches of 500 by primary key:
1. read `id` and the column where the value is not null and `ciphertextKeyId(value) !== newest`;
2. `reencryptKey(value)` (decrypts with the old key, encrypts with the newest; already-newest values come back unchanged);
3. `UPDATE … SET col = $new WHERE id = $id AND col = $old` (compare-and-set, so a token refreshed by the app meanwhile is not overwritten);
4. log counts per table, **never values**. Rows that fail to decrypt are listed by id and left alone.

It is idempotent: run it again until it reports zero rows to change.

Encrypted columns today (check `prisma/schema.prisma` and `grep -r encryptKey src/` for new ones before each run):

| Model | Columns |
|---|---|
| `AgencyConnection` | `secretsEnc` |
| `PlatformConnection` | `secretsEnc` |
| `ApiKey` | `encryptedKey` |
| `GhlLocation` | `accessToken`, `refreshToken` |
| `WhatsappConnection` | `whapiTokenEnc` |
| `PhotoAutomationConfig`, `BlogAutomationConfig` | `wpAppPasswordEnc` |
| `YoutubeConnection` | `refreshTokenEnc` |
| `MetaConnection` | `pageTokenEnc`, `userTokenEnc` |
| `SocialConnection` | `accessTokenEnc`, `refreshTokenEnc` |

### 1.5 Confirm nothing uses the old key
Per column (run as the migrate role):
```sql
SELECT count(*) FROM "AgencyConnection" WHERE "secretsEnc" IS NOT NULL AND "secretsEnc" NOT LIKE 'k2:%';
```
Every count must be 0 (unprefixed legacy values count as `k1`, so they show up here too).

### 1.6 Retire the old key
Railway: `AGENT_ENCRYPTION_KEYS="k2:<k2 hex>"`, deploy, smoke test. Keep k1 in Vaultwarden, marked retired, until every backup taken before step 1.4 has aged out (30 days): a restore of an old dump needs it.

If the key may have leaked, also treat the tokens it protected as leaked: re-encryption does not help against someone who already copied the database. Revoke and reconnect the affected OAuth grants (agency connections, grey account) after step 1.6.

---

## 2. Database passwords

Per role (`platform_<env>_web`, `_jobs`, `_migrate`; roles in `docs/runbooks/db-roles-and-network.md`). Zero-downtime is not needed at current scale; a deploy restart is enough.

1. As superuser on VPS 1: `\password platform_<env>_web` (new value straight into Vaultwarden).
2. Existing sessions stay open; new connections need the new password. Immediately update Railway `DATABASE_URL` (or `MIGRATE_DATABASE_URL` for `_migrate`) and redeploy.
3. Check `/api/health` and the deploy log (the pre-deploy migration step connects as `_migrate`).
4. Dev passwords: update the local `.env` on each dev machine.

If a password leaked: also check `pg_stat_activity` for unexpected `client_addr`, and confirm `ufw` / `pg_hba.conf` still only allow the Railway IPs and the tunnel.

## 3. `AUTH_SECRET` (and `CRON_SECRET`)

`AUTH_SECRET` signs the NextAuth session JWTs. Changing it **signs everyone out** (team, agency users, clients); there is no grace period. Do it out of hours.

1. `openssl rand -base64 32` → Vaultwarden → Railway `AUTH_SECRET` → deploy.
2. Sign in again; check an agency portal login.
3. Staging and prod always have different values.

`CRON_SECRET`: generate the same way, update Railway and every caller of the protected cron routes at the same time (requests with the old value get 401 until updated).

## 4. OAuth client secrets

Google (`PLATFORM_GOOGLE_CLIENT_SECRET` for the grey account, agencies' own clients are theirs), Meta, LinkedIn/Pinterest/X, YouTube, HighLevel and the others listed in `docs/environment-variables.md`.

1. In the provider's console, **add** a second secret to the same OAuth client where the provider allows it (Google Cloud does): stored refresh tokens stay valid because they belong to the client id, not the secret.
2. Vaultwarden → Railway → deploy. Check a token refresh works (e.g. a GBP or Search Console read through the grey account on staging).
3. Delete the old secret in the console.
4. Providers with a single secret (rotation invalidates it immediately): rotate during a quiet hour and redeploy straight away; refresh calls fail in between.

Changing the OAuth **client id** (a new app) is not a rotation: every grant must be re-consented. Avoid unless the client itself is compromised.

## 5. After any rotation
- Vaultwarden entry updated, old value marked retired with the date.
- Staging and prod checked (`/api/health`, one sign-in, one connection refresh).
- Note the date in the ops log so the yearly schedule can be followed.
