# SEO Utils bridge runbook

The bridge lets MagnetOS read SEO Utils' Google Maps grid results. It runs on
`srv1176248` next to SEO Utils, the vault-bridge and the Claude sidecar. Code:
`seo-utils-bridge/` in the `magnetos-claude-sidecar` repo. Design:
`docs/superpowers/specs/2026-11-13-seo-utils-import-design.md`.

```
MagnetOS (Railway) ──HTTPS + bearer──► Traefik ──► seo-utils-bridge container (:8091)
                                                      │ read-only SQLite
                                                      ▼
                              /home/rdpuser/.seo-utils/seo-utils.db  (SEO Utils, live)
```

| What | Where |
|---|---|
| URL | `https://seo-utils-bridge.srv1176248.hstgr.cloud` |
| Code on the server | `/root/magnetos/seo-utils-bridge-src` (detached git worktree → `origin/main`) |
| Secrets | `/etc/seo-utils-bridge/bridge.env` (root, `chmod 600`) |
| SEO Utils database | `/home/rdpuser/.seo-utils/seo-utils.db` (ignore the copies in `backups/` and `/root/.seo-utils/`) |
| MagnetOS env | `SEO_UTILS_BRIDGE_URL`, `SEO_UTILS_BRIDGE_TOKEN` |

## 1. Check the database before the first deploy

The bridge reads one grid run at a time by its snapshot id. That must use an
index, or each read scans 11 million rows while SEO Utils is working. Read-only
check (prints a plan, changes nothing):

```bash
python3 -c "import sqlite3;c=sqlite3.connect('file:/home/rdpuser/.seo-utils/seo-utils.db?mode=ro',uri=True);print(c.execute('EXPLAIN QUERY PLAN SELECT keyword FROM google_business_rank_tracker_snapshot_items WHERE google_business_rank_tracker_snapshot_id = 1').fetchall())"
```

Good: the output says `SEARCH ... USING INDEX ...`. If it says `SCAN`, **stop**
and tell the developer. Never create an index in SEO Utils' file yourself.

Also note rdpuser's ids for the compose file: `id -u rdpuser; id -g rdpuser`
(the compose file defaults to 1000:1000).

## 2. Secrets

```bash
sudo mkdir -p /etc/seo-utils-bridge
openssl rand -hex 32          # copy this value
sudo nano /etc/seo-utils-bridge/bridge.env
```

```env
SEO_UTILS_BRIDGE_TOKEN=<the value>
```

```bash
sudo chmod 600 /etc/seo-utils-bridge/bridge.env
```

Put the same value in MagnetOS (Railway) as `SEO_UTILS_BRIDGE_TOKEN`, and
`SEO_UTILS_BRIDGE_URL=https://seo-utils-bridge.srv1176248.hstgr.cloud`.

## 3. Deploy

```bash
cd /root/magnetos/claude-sidecar   # any clone of the repo
git fetch origin
git worktree add --detach /root/magnetos/seo-utils-bridge-src origin/main
cd /root/magnetos/seo-utils-bridge-src/seo-utils-bridge
SEO_UTILS_UID=$(id -u rdpuser) SEO_UTILS_GID=$(id -g rdpuser) docker compose up -d --build
docker compose logs -f seo-utils-bridge     # Ctrl+C to stop watching
```

Check (from anywhere):

```bash
curl -s -H "Authorization: Bearer <token>" https://seo-utils-bridge.srv1176248.hstgr.cloud/health
curl -s -H "Authorization: Bearer <token>" "https://seo-utils-bridge.srv1176248.hstgr.cloud/grid/snapshots?after=0&limit=1" | head -c 400
```

`/health` should answer `{"ok":true,...}`; without the token every route answers 401.

## 4. Update

```bash
cd /root/magnetos/seo-utils-bridge-src && git fetch origin && git checkout --detach origin/main
cd seo-utils-bridge && SEO_UTILS_UID=$(id -u rdpuser) SEO_UTILS_GID=$(id -g rdpuser) docker compose up -d --build
```

## Problems

- **401 from MagnetOS:** the token in Railway and in `bridge.env` differ.
- **503 `busy`:** SEO Utils held a write lock for over 2 s. MagnetOS retries on its next nightly run; nothing is lost.
- **Container can't open the file** (`unable to open database file`): the uid/gid don't match rdpuser, or the path changed after an SEO Utils update. Check `ls -la /home/rdpuser/.seo-utils/`.
- **SEO Utils update changed the tables:** the bridge answers 500 and MagnetOS keeps its last data. Compare the table columns with the spec's "Facts about the source" and update `src/server.ts`.
