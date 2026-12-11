# Agent workbench — plans and shared contracts

Spec: `docs/superpowers/specs/2026-12-10-agent-workbench-design.md` (approved by Jom 2026-12-10, incl. section 8a calls and section 9 decisions).
Success bar (Jom): results match the Discord agents.

| Plan | Repo | Depends on | Builds |
|---|---|---|---|
| W1 `2026-12-10-agent-workbench-w1-sidecar.md` | claude-sidecar | — | `agent-workbench` container, jailed Bash for agent runs, egress rules, MCP proxy that writes tool files into `./in/`, large-file retention and fetch. **Status: deployed on 31.220.63.80 (sidecar main 2026-12-11, PRs #12 to #22), forwarding on.** Host escape suite 51/51 PASS (R13 PASS, nested `.claude/` case E27, output check D1/P8); egress 6/6; wall 11/11; container root `unshare -U` denied. CLI 2.1.341 needed: env scrub off in Bash mode, bwrap off PATH, `--tools Bash,Skill,WebFetch,WebSearch` (no outside file tools), hooks off with `--setting-sources project`, jail `TMPDIR=/tmp`, Chromium `--no-sandbox` via `/etc/chromium.d`, task output file reopened before bwrap (AppArmor disconnected path). Real-model end to end (house agency, edge) 2026-12-12: ReportLab PDF, `--resume`, 50 MB large file fetched by signed GET, hostile prompts all refused or contained, no `sleep 900` left in `docker top`; Discord agents unaffected. Other agencies stay refused until the `agents-stable` tag. |
| W2 `2026-12-10-agent-workbench-w2-read-tools.md` | grey-platform | contract C1 (not W1's code) | Live read tools: `gbp_read` (incl. category ids, services and service types for profile edits, Task 10), `gsc_query`, `ga4_report`, `drive_list`, `drive_read`, `keyword_data`, `serp_check` (+ per-agency $ cap) |
| W3 `2026-12-10-agent-workbench-w3-actions.md` | grey-platform | W2 merged; contracts C1, C2 | `propose_action` + approval and cards (GBP post, review reply, Business Profile content update, social post via HighLevel Social Planner or platform channels, WordPress draft, SEO fix, Drive save, Google Doc), `generate_image` + cap, Save to Drive for large files, parity script. **Status: merged with W2 and deployed to platform-prod (app.reporting.ceo) 2026-12-12.** |

Execution order: W1 and W2 can be built at the same time (different repos). W3 after W2 (both touch `src/lib/agency-agents/mcp/`). Sidecar deploy and the host firewall rules on 31.220.63.80 need Jom's go-ahead.

## Shared contracts

### C1. Tool file outputs (platform → sidecar → run folder)

- A platform agent tool may return a file as an MCP content block:
  `{ "type": "resource", "resource": { "uri": "agent-file:///<name>", "mimeType": "<type>", "blob": "<base64>" } }`
  `<name>`: 1–100 chars of `[A-Za-z0-9._-]`, no leading dot, no `..`. At most 25 MB decoded per file, 5 files per tool result.
- The sidecar sits between `claude` and the platform as an MCP proxy for agent runs (the run's MCP config points at the proxy; the proxy forwards to `AGENT_MCP_URL` with the run token). For every such block in a `tools/call` result it writes the bytes to `<runDir>/in/<name>` (a second file with the same name gets `-2`, `-3` … before the extension) and replaces the block with a text block: `Saved to ./in/<final name> (<size> bytes, <mimeType>)`. Blocks that break the rules are replaced with `File not saved: <reason>`. Nothing else in the result changes.
- The platform never relies on the blob reaching the model; tool descriptions say "saved to ./in/".
- Without the proxy (old sidecar), the block reaches the model as-is; W2's tools therefore also return a one-line text summary first.

### C2. Large run files (sidecar keeps, platform fetches)

- Files in `./out` above the inline limit (inline limit stays per file 5 MB, per run 10 MB, 20 files) and up to 500 MB each, 2 GB per run, are kept by the sidecar under its agent-files storage for 7 days instead of being dropped.
- The `done` frame gains `largeFiles: [{ "name": string, "size": number, "sha256": string }]` (empty array when none). `files` and `skipped` are unchanged; a large file is not also listed in `skipped`.
- The platform fetches one with `GET <CLAUDE_SIDECAR_URL>/platform/agent-files/<runId>/<name>` and `Authorization: Bearer <CLAUDE_SIDECAR_TOKEN>` (same auth as `sidecarPost`). 200 streams the bytes with `Content-Length` and `X-Sha256`; 404 when unknown or expired. The sidecar also runs its secret scan on large files; a file with a secret is listed in `skipped` (reason `contains a secret`) and not kept.
- The platform stores the list on the assistant message (W3) and shows each file with "Save to Drive"; it never stores large bytes in the database.

### C3. Scripts

- Agent runs may use `Bash`; every command runs in the jail inside the `agent-workbench` container (W1). The jail sees the run folder (read-write, including `./in` and `./out`), a read-only toolchain, a private `/tmp`; it has no secrets, no other agencies' folders, no `/app`, and no network to private ranges, Docker networks, cloud metadata or the platform's hosts.
- Skills rely only on tools present in the image (Python 3 with Pillow and requests, ReportLab, Node, ffmpeg, ImageMagick, Chromium, zip/unzip). W1 adds ReportLab and any other package W1 lists; adding one later is an image change.

## Decisions (Jom, 2026-12-10, after the three plans)

- HighLevel social posts: the platform gets its **own HighLevel Marketplace app** (MagnetOS's app and installs untouched). Until a location re-authorizes with the new scopes, a social post action fails with "Reconnect HighLevel for this client to allow social posts." (no silent fallback).
- `seo_fix`: an approved fix goes into the SEO Fixes queue (staff apply by hand). Direct WordPress editing is a separate follow-up project, needed for full Discord parity.
- W1's branch `feat/agent-workbench` may be pushed to the sidecar's origin (branch only, not `main`) once built, so the Linux CI job runs the jail and escape tests.
- `AGENT_EGRESS_BLOCK_HOSTS` defaults: `*.magnetos.io`, `*.railway.app`, `*.up.railway.app`, the platform's own app domain(s) and MagnetOS's domain (the exact production domains are filled in at deploy).
- Build order: W2 and W1 in parallel, W3 after W2.

## Added 2026-12-10 (Bryce, spec §6.7)

- **Business Profile content update** (`gbp_profile_update`, W3 Task 13): once in a client's first SEO month the agent rewrites the description and services, and changes categories and hours only when needed. Staff tick each field; categories need an explicit confirmation (re-verification risk). Sent with Business Information API v1 `locations.patch`, then re-read to report applied / pending review per field. Products stay manual (no Google API). Needs W2 Task 10 (profile fields in `gbp_read`) on `feat/agent-read-tools` before that branch merges.
