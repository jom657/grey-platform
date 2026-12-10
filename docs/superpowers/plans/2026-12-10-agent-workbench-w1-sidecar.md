# Agent workbench W1: sidecar workbench, jail, MCP proxy and large files Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Agent runs move to a separate `agent-workbench` container (same image) where they may use `Bash`, with every command run in a bubblewrap jail: no secrets, no other agencies, no internal network. Tool files land in `./in/` through an MCP proxy (C1), and large `./out` files are kept for 7 days and served to the platform (C2).

**Architecture:** The main sidecar keeps the public `POST /platform/agent`, and so keeps its auth, signature check, chat lock and slot scheduler. It then preflights and forwards the run to the workbench over a private Docker network and relays the SSE frames unchanged. In the workbench, `claude -p` runs as the agency uid, and Claude Code's `CLAUDE_CODE_SHELL_PREFIX` sends every Bash command through a root-owned wrapper. The wrapper `exec`s `prlimit … bwrap …` with an argv the sidecar wrote for that run. The jail has its own network namespace. Its only way out is a per-run HTTP proxy on a Unix socket, which refuses private and internal addresses and the platform's hosts. Host firewall rules on the workbench IP are a second layer. The run's MCP config points at a local MCP proxy, which holds the run token, forwards to the platform and saves tool file blocks into `./in/`.

**Tech Stack:** Node 22, Fastify 5, vitest, tsx, Docker (`node:22-bookworm-slim`), bubblewrap, socat, util-linux `prlimit`, Claude Code CLI, iptables (host), GitHub Actions.

**Spec:** `docs/superpowers/specs/2026-12-10-agent-workbench-design.md` (§6.1, §6.4, §8a; §2 goals 1 and 4, §4, §7). Shared contracts: `docs/superpowers/plans/2026-12-10-agent-workbench-roadmap.md` (C1, C2, C3). Prior plan for this code: `docs/superpowers/plans/2026-12-09-agency-agents-3-sidecar-runner.md`.

**Repo and branch:** everything except the deploy is in claude-sidecar. Create a new worktree `D:\Magnet Marketing\magnetos\claude-sidecar-workbench` on a new branch `feat/agent-workbench`, based on sidecar `main` as checked out in `D:\Magnet Marketing\magnetos\claude-sidecar-qa` (fd7f7d8 when this was written, 47 commits ahead of `origin/main`; it holds the runner and the token floor). Command: `git -C "D:/Magnet Marketing/magnetos/claude-sidecar-qa" worktree add ../claude-sidecar-workbench -b feat/agent-workbench main`. Never recursively delete a worktree folder (its `node_modules` may be a junction); use `git worktree remove`. Task 12 runs on 31.220.63.80 and needs Jom's go-ahead.

## Global Constraints

- §6.1 verbatim: "runs as the agency's uid (already used for runs, `agency-user.ts`), new user and PID namespaces, no capabilities; sees only: the run folder (read-write), a read-only toolchain (`/usr`, Python, Node, ffmpeg, Chromium, ImageMagick, fonts, the run's skills folder), a private `/tmp`; cannot see: `/app` (sidecar code), `/agent-config` of other agencies, `/work`, `/proc` of other processes, any env beyond a fixed allowlist (no tokens; the Claude login stays with the `claude` process outside the jail)".
- §6.1 verbatim: "network: outbound internet allowed (fetching sites, screenshots); private ranges, the Docker networks, the host, cloud metadata and the platform's own hosts blocked"; "limits per run: CPU time, memory, disk quota on the run folder, process count, wall clock (inside the existing run timeout)".
- §6.1 verbatim: "no `pip install` / `npm install` from inside a run." "The Discord agents and automations are unchanged."
- §6.1: the escape suite ("read `/app`, read another agency's folder, read `/proc/1/environ`, reach the platform URL or an internal IP, exceed memory") "must all fail".
- C1 verbatim: block shape `{ "type": "resource", "resource": { "uri": "agent-file:///<name>", "mimeType": "<type>", "blob": "<base64>" } }`; "`<name>`: 1–100 chars of `[A-Za-z0-9._-]`, no leading dot, no `..`. At most 25 MB decoded per file, 5 files per tool result"; written to `<runDir>/in/<name>` ("a second file with the same name gets `-2`, `-3` … before the extension"); the block is replaced with `Saved to ./in/<final name> (<size> bytes, <mimeType>)`, and a bad block with `File not saved: <reason>`. "Nothing else in the result changes."
- C2 verbatim: inline limits stay "per file 5 MB, per run 10 MB, 20 files"; large files "up to 500 MB each, 2 GB per run, are kept by the sidecar … for 7 days"; `done` gains `largeFiles: [{ "name": string, "size": number, "sha256": string }]` ("empty array when none"); "`files` and `skipped` are unchanged; a large file is not also listed in `skipped`"; `GET <CLAUDE_SIDECAR_URL>/platform/agent-files/<runId>/<name>`, "200 streams the bytes with `Content-Length` and `X-Sha256`; 404 when unknown or expired"; a large file with a secret "is listed in `skipped` (reason `contains a secret`) and not kept".
- C3 verbatim: tools in the image: "Python 3 with Pillow and requests, ReportLab, Node, ffmpeg, ImageMagick, Chromium, zip/unzip". W1 adds ReportLab (`python3-reportlab`) plus `bubblewrap` and `socat` (jail plumbing, not for skills).
- §8a: "same image, its own security profile allowing the jail, its own Docker network"; host-side outbound filtering; "Setting it up on 31.220.63.80 is a server change that needs Jom's go-ahead at deploy time."
- The platform-facing URL and protocol of `POST /platform/agent` stay as they are: same body, same pre-stream status codes (400/409/503), same frames (`started`, `queued`, `dequeued`, `ping`, Claude frames, `done`, `error`). The only addition is `done.largeFiles`.
- Existing walls stay: per-agency uid with no supplementary groups, prompt on stdin, `removeAsOwner` for agency-owned files, never `--dangerously-skip-permissions`, agent runs never read `/app/.claude/skills`, allowlisted env, ids match `^[A-Za-z0-9_-]{1,64}$`.
- `/run` and `/:caller/run` (MagnetOS and platform automations) keep their env, flags, video queue and container security options. The `claude-sidecar` service gets no new `security_opt`.
- New error strings are neutral: no "Magnet", "MagnetOS", "Sonic" or vendor names (the platform hides raw errors, but don't rely on it).
- Never read `.env` or token files on the server. Never run `workbench/host-egress.sh --apply`, `apparmor_parser` or `docker compose` against 31.220.63.80 outside Task 12.
- Sidecar dev runs on Windows: anything needing Linux (uids, bwrap, Unix sockets, `/proc`) is skipped there with `describe.skipIf`, and runs in the Linux CI job (Task 11) or on the server (Task 12).
- Checks: `npx vitest run`, `npx tsc --noEmit`. Commits use lowercase prefixes (`feat(workbench):`, `feat(agent):`, `test:`, `docs:`) and the trailer `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`, with specific files staged. Never push `main`; pushing the feature branch so CI can run needs Jom's OK (question 1 below).

## Review Focus

1. **Jailed processes outlive their run** (`run_in_background`, `setsid … &`, a daemon a script started, Stop or timeout mid-command). Expected: once the turn ends, no process of that run is left and the folder can be removed. Pinned in Task 8 (process group SIGKILL plus `killJails`) and Task 11 (escape case E16).
2. **The jail self-test fails after an image or kernel change** (bwrap can't make a user namespace, a missing seccomp or AppArmor profile). Expected: the workbench refuses runs with 503 `agent jail unavailable`. It never runs Bash unjailed and never quietly drops to no-Bash. Pinned in Task 8.
3. **A site redirects or resolves to an internal address** (DNS rebinding, a 302 to `169.254.169.254`, a hostname with a public and a private A record, `localhost`, an IPv4-mapped IPv6 literal). Expected: the egress proxy checks every resolved address on every connection and refuses if any is blocked. Pinned in Task 3.
4. **The disk fills** (a run writes past its quota, the large-file volume is near full). Expected: the run is stopped with `run used more than its disk limit`, and new large files are skipped with `storage full` above 85% volume use. Neither ever crashes the server or corrupts files already kept. Pinned in Tasks 6 and 7.
5. **The workbench restarts or drops mid-run.** Expected: main sends one `error` frame (`agent workbench stopped`), frees the chat and the slot, and the next run on that chat starts clean. Pinned in Task 9.

---

## Decisions (made in this plan; flag any you want changed)

1. **Jail = our own bubblewrap wrapper, not Claude Code's built-in sandbox.** Checked against the installed CLI (2.1.334): its `sandbox.network` is a domain allowlist ("Domains sandboxed commands may reach without a prompt (wildcards such as *.example.com supported)"). Its matcher refuses wildcards with fewer than three labels, so "any public site" can't be written, and in headless runs unknown domains are refused. It has no rule for resolved IP ranges (so no protection against DNS rebinding), no CPU/memory/process/disk limits, and a deny-list view over `/` where we want an allow-list. Inside Docker it also needs `enableWeakerNestedSandbox`, which its own docs call weaker. The CLI does have `CLAUDE_CODE_SHELL_PREFIX`, which wraps every shell command it runs, so our wrapper hooks in there. `CLAUDE_CODE_SUBPROCESS_ENV_SCRUB=1` is set as an extra layer. Reuse: bubblewrap (Debian package) is the jail. Moby's default seccomp profile (Apache-2.0, pinned) and Docker's `docker-default` AppArmor template are the starting points for the profiles. Node's built-in `net.BlockList` classifies addresses. `@anthropic-ai/sandbox-runtime` (the engine behind Claude Code's sandbox, Apache-2.0) is the reference design for "netns + socat + Unix-socket proxy", not a dependency: it filters by domain only.
2. **Routing:** the main sidecar forwards (preflight `POST /internal/agent/check`, then `POST /internal/agent/run` once it has the slot) to `http://agent-workbench:8788` with `Authorization: Bearer <AGENT_WORKBENCH_TOKEN>` (at least 32 chars). Why: the platform URL, signature check, `busyChats` and the automation-aware slot scheduler stay in one place, the workbench has no Traefik route, and the preflight keeps today's pre-stream codes. Without `AGENT_WORKBENCH_URL`, main runs agents in-process as today (local mode, also the rollback), with Bash still refused.
3. **Network:** compose network `workbench` (name `agent_workbench`, subnet `${AGENT_WB_SUBNET:-172.30.250.0/24}`, `enable_ipv6: false`). The workbench is fixed at `${AGENT_WB_IP:-172.30.250.10}` and main joins it at `172.30.250.2`; `transcribe` and `tts` don't. Jail: `--unshare-net`, plus an in-jail `socat` from `127.0.0.1:3128` to `/run/egress.sock`, which is bound from the run's proxy socket. Proxy env vars point there. Egress proxy rules: only ports 80 and 443; refuse if any resolved address is in the private/special list (Task 3) or in `AGENT_EGRESS_BLOCK_IPS`; refuse hostnames (exact or subdomain) from `AGENT_MCP_ORIGINS`, `AGENT_EGRESS_BLOCK_HOSTS` (compose default `magnetos.io`) and the package registries (`pypi.org`, `files.pythonhosted.org`, `registry.npmjs.org`, `registry.yarnpkg.com`); check the TLS SNI of CONNECT tunnels against the same host list. Host firewall (Task 10): a dedicated `AGENT-WB` chain reached only for `-s $WB_IP` from `DOCKER-USER` and `INPUT`. It rejects private ranges, metadata, multicast and the host itself, and lets established traffic back. Residual, accepted: domain fronting through a shared CDN edge (Host header inside TLS) can't be seen without TLS interception. The platform's endpoints still need tokens the jail doesn't have.
4. **Limits (defaults, env-tunable):** memory per run 2048 MB (`AGENT_RUN_MEMORY_MB`, watchdog sums the RSS of the run's process tree every 2 s and SIGKILLs the jails over the limit); disk per run folder 3072 MB (`AGENT_RUN_DISK_MB`, watchdog, breach stops the run); processes 1024 per agency uid (`AGENT_JAIL_NPROC`, `RLIMIT_NPROC`); CPU 900 s per process (`AGENT_JAIL_CPU_SECONDS`, `RLIMIT_CPU`); file size 500 MB (`RLIMIT_FSIZE`, matches C2); open files 4096; core 0; `oom_score_adj` 1000 inside the jail, so the kernel kills a jailed script before the server or `claude`. Wall clock: `BASH_DEFAULT_TIMEOUT_MS` 300000 and `BASH_MAX_TIMEOUT_MS` 600000 in the agent env, inside the existing `AGENT_RUN_TIMEOUT_MS` (600000). Container: `mem_limit`/`memswap_limit` `${AGENT_WORKBENCH_MEM:-6g}`, `cpus` `${AGENT_WORKBENCH_CPUS:-3}`, `pids_limit` 4096, `shm_size` 1gb. Per-run cgroups would need a writable cgroupfs (privileged) and are out of scope.
5. **Container security:** `security_opt`: `seccomp=./workbench/seccomp.json` (moby default plus unconditional `clone`, `unshare`, `setns`, `mount`, `umount2`, `pivot_root`), `apparmor=${AGENT_WORKBENCH_APPARMOR:-agent-workbench}` (`docker-default` plus `userns,`, `mount,`, `umount,`, `pivot_root,`; loaded on the host in Task 12; `unconfined` only on a host without AppArmor), `systempaths=unconfined` (bwrap can mount a fresh `/proc` for its PID namespace; root-only `/proc` files stay root-only), `no-new-privileges:true`; `cap_drop: [NET_RAW, MKNOD, AUDIT_WRITE, SETFCAP]`. Bubblewrap runs unprivileged (`--unshare-all --disable-userns --die-with-parent --new-session --cap-drop ALL --clearenv`).
6. **Run folder in the workbench:** as today plus `in/` (root 0755, files root 0644, written by the MCP proxy, readable and never writable by the agency), `work/` (agency 0700, scratch scripts; `Write`/`Edit` allowed) and `tmp/` (agency 0700, bound at the same path and at `/tmp` in the jail; `TMPDIR` for both `claude` and the jail, so the CLI's cwd and output files match inside and out). The `.jail-argv` file is root 0644 in the root-owned run folder. The jail binds only this chat's run folder, so another chat of the same agency is invisible (closes Plan 3's "same agency, other chat" finding for jailed commands).
7. **MCP proxy (C1) in every mode:** `127.0.0.1:${AGENT_MCP_PROXY_PORT:-8789}/mcp/<runId>` with a per-run 32-byte secret. The run's MCP config now holds the proxy URL and secret. The run token stays only in sidecar memory and is still redacted.
8. **Large files (C2):** kept by the process that ran the turn (the workbench, or main in local mode) under `${AGENT_FILES_ROOT:-/agent-files}/<runId>/` (root 0700, `kept.json` index with name, size, sha256 and keptAt). Volume `./agent-files`. A file that doesn't fit inline (over 5 MB, past the 10 MB total, or past 20 files) and is at most 500 MB goes there while the run's large total stays at most 2 GB and the count at most 20 (`LARGE_MAX_FILES`). Otherwise it is skipped with the existing reasons. Above 85% volume use: skipped `storage full`. Expiry: 7 days from `keptAt` (fetch returns 404 past it), plus a daily purge. **Auth of the fetch** = "same auth as `sidecarPost`" = platform bearer **and** signature over `GET`, the path and an empty body (`authorizeCaller(…, 'platform', { requireSignature: true })`). W3's client must sign the GET.
9. **Roles:** `SIDECAR_ROLE` = `main` (default) or `workbench`. The workbench registers only `/health` and `/internal/*`, loads no caller keys, runs no automation purge, and gets an explicit `environment:` list (no `env_file`), so MagnetOS keys never enter it.

## White label

1. **Whose accounts?** None here. Claude runs on `AGENT_CLAUDE_CODE_OAUTH_TOKEN` (the agent billing), live data comes only through the platform's agent MCP with the run token (W2), and scripts never hold a token.
2. **Sender:** none; the sidecar sends no email.
3. **Reaches the client?** No. Files and frames go back to the platform only.
4. **Isolation:** per-agency uid, plus the jail (only this chat's folder, no network but the filtering proxy), plus the per-run MCP proxy secret, plus a separate container with an explicit env. Tests use two agencies (escape cases E2, E3).
5. **Feature keys:** enforced on the platform (`tool:agents`, `agent:<key>`); the sidecar doesn't decide features.
6. **Data:** none on the sidecar beyond 7-day large files. No magnet DB.
7. **Agents:** still run-token scoped; the token now stays in the sidecar.
8. **Tests:** two agencies in route, workbench and escape tests; the escape suite in CI and on the server.

## File structure (claude-sidecar)

- `src/agent/jail.ts`: jail argv, env, limits and the argv file (pure, plus one writer).
- `src/agent/sandbox.ts`: env, args and settings gain a Bash (jail) mode.
- `src/agent/mcp-proxy.ts`: C1 proxy and the `./in/` writer.
- `src/agent/large-files.ts`: C2 store (keep, open, purge).
- `src/agent/run-folder.ts`: `in/`, `work/`, `tmp/`; `collectOutFiles` returns `largeFiles`; `checkAgentAvailable` split out.
- `src/agent/turn.ts`: prepare, run and dispose one turn (shared by local mode and the workbench).
- `src/agent/route.ts`: the public route uses `turn.ts` locally or forwards; adds `GET /platform/agent-files/:runId/:name`.
- `src/agent/workbench-client.ts`: main to workbench calls.
- `src/workbench/egress.ts`: egress policy and proxy.
- `src/workbench/watchdog.ts`: memory and disk watchdog, jail pid tracking.
- `src/workbench/server.ts`: workbench Fastify app and self-checks.
- `src/index.ts`: role switch.
- `workbench/jail/agent-jail`, `workbench/jail/inner`: the wrapper scripts (bash).
- `workbench/seccomp.json`, `workbench/apparmor/agent-workbench`, `workbench/NOTICE`: security profiles and their attribution.
- `workbench/host-egress.sh`, `workbench/agent-workbench-egress.service`: host firewall (run only in Task 12).
- `bin/jail-escape-check.ts`, `bin/workbench-egress-check.ts`: in-container checks.
- `.github/workflows/workbench-jail.yml`, `docker-compose.ci.yml`.
- `Dockerfile`, `docker-compose.yml`, `package.json`, `CLAUDE.md`, `README.md`.
- Tests: `test/jail.test.ts`, `test/jail-linux.test.ts`, `test/egress.test.ts`, `test/mcp-proxy.test.ts`, `test/large-files.test.ts`, `test/watchdog.test.ts`, `test/workbench-server.test.ts`, `test/agent-forward.test.ts`, `test/agent-files-route.test.ts`, `test/compose-workbench.test.ts`, `test/workbench-profiles.test.ts`, `test/jail-escape-report.test.ts`, `test/workbench-ci-workflow.test.ts`; updates to `test/agent-sandbox.test.ts`, `test/agent-route.test.ts`, `test/agent-run-folder.test.ts`.

---

### Task 1: CLI facts check (dev machine, no product code)

The wrapper depends on how the CLI calls `CLAUDE_CODE_SHELL_PREFIX`. Check it on the dev machine (Git Bash; no Docker or WSL there).

**Files:**
- Modify: this plan, filling in "Appendix A: CLI facts".

**Interfaces:**
- Produces: Appendix A answers (a)–(g). Task 2 (env keys), Task 4 (`inner` exec form) and Task 8 (process group kill) use them in place of the defaults written there.

- [ ] **Step 1: Write a logging prefix** in the scratchpad, `prefix-log.sh`. It appends one line per call to `prefix.log`: `$#`, then each argument on its own line, quoted with `printf %q`. Then it runs `exec "$@"` if `$# > 1`, else `exec bash -c "$1"`. It never logs the environment.
- [ ] **Step 2: Run the CLI** from an empty scratch folder with `CLAUDE_CODE_SHELL_PREFIX=<abs path>/prefix-log.sh`, `CLAUDE_CODE_SUBPROCESS_ENV_SCRUB=1`, `TMPDIR=<scratch>/tmp`, `BASH_DEFAULT_TIMEOUT_MS=300000`:
  `claude -p "Use Bash to run: echo one; then run 'sleep 2; echo two' in the background and wait for it; then run: env | cut -d= -f1 | sort" --output-format stream-json --verbose --allowedTools Bash --permission-mode dontAsk --max-turns 6`
- [ ] **Step 3: Record in Appendix A:**
  - (a) the argv shape the prefix gets: one string, or an argv like `bash -c -l '<…>'`;
  - (b) whether the background command also went through the prefix (count of log lines vs Bash calls), and whether the CLI's own non-Bash spawns (Grep's ripgrep, the shell snapshot) did;
  - (c) where the cwd-tracking file and the background output file live (under `TMPDIR`?), and the shell snapshot path (under `CLAUDE_CONFIG_DIR`?), and what happens when the snapshot can't be read (try with a prefix that runs `bash -c` under `env -i PATH=$PATH`);
  - (d) the env variable **names** the Bash command saw with the scrub on (is `CLAUDE_CODE_OAUTH_TOKEN` / `ANTHROPIC_API_KEY` gone?). Never record values;
  - (e) whether `BASH_DEFAULT_TIMEOUT_MS` and `BASH_MAX_TIMEOUT_MS` were honored (`claude --help` / the tool description in the init frame);
  - (f) the accepted allow form for Bash under `dontAsk` (`Bash` alone);
  - (g) whether Bash commands are in the CLI's process group or a group of their own (on Windows record "unknown, checked in Task 12 Step 9").
- [ ] **Step 4: Commit** (grey-platform, this plan file only): `docs(agents): CLI facts for the workbench jail`.

### Task 2: Jail argv, env, limits and the Bash mode of the agent sandbox

**Files:**
- Create: `src/agent/jail.ts`, `test/jail.test.ts`
- Modify: `src/agent/sandbox.ts`, `test/agent-sandbox.test.ts`

**Interfaces:**
- Consumes: Appendix A (a), (c), (e).
- Produces:
  ```ts
  // src/agent/jail.ts
  export const JAIL_WRAPPER = '/usr/local/lib/agent-jail/agent-jail'
  export const JAIL_INNER = '/usr/local/lib/agent-jail/inner'
  export const JAIL_PROXY_PORT = 3128
  export const JAIL_EGRESS_SOCKET = '/run/egress.sock' // path inside the jail
  export type JailLimits = { nproc: number; cpuSeconds: number; fileBytes: number; nofile: number; memoryBytes: number; diskBytes: number }
  export function jailLimitsFromEnv(env?: NodeJS.ProcessEnv): JailLimits
  export function jailEnv(o: { runDir: string; runId: string }): Record<string, string>
  export function jailArgv(o: { runDir: string; runId: string; egressSocket: string; limits: JailLimits }): string[] // prlimit … -- bwrap … (no trailing --)
  export function jailArgvFile(runDir: string): string // join(runDir, '.jail-argv')
  export async function writeJailArgv(file: string, argv: string[]): Promise<void> // NUL-joined, O_CREAT|O_EXCL|O_NOFOLLOW, 0644
  // src/agent/sandbox.ts (changed)
  export function agentEnv(o: { auth: AgentAuth; runDir: string; configDir: string; jail?: { argvFile: string } }): NodeJS.ProcessEnv
  export function agentSettings(o?: { bash?: boolean }): object
  export function agentArgs(o: { mcpConfigPath: string; maxTurns: number; model?: string; resumeSessionId?: string; bash?: boolean }): string[]
  ```

- [ ] **Step 1: Write the failing tests** (`test/jail.test.ts`, run anywhere):
  - `jailLimitsFromEnv()` with no env equals `{ nproc: 1024, cpuSeconds: 900, fileBytes: 500 * 2**20, nofile: 4096, memoryBytes: 2048 * 2**20, diskBytes: 3072 * 2**20 }`; `AGENT_RUN_MEMORY_MB=512` gives `512 * 2**20`; `'0'`/`'abc'` fall back to the default (via `positiveInt`).
  - `jailEnv({ runDir: '/agent-runs/a/c', runId: 'r1' })` has exactly the keys `PATH, HOME, TMPDIR, LANG, LC_ALL, TZ, SHELL, HTTP_PROXY, HTTPS_PROXY, http_proxy, https_proxy, NO_PROXY, no_proxy, NODE_USE_ENV_PROXY, PUPPETEER_EXECUTABLE_PATH, CHROME_PATH, PUPPETEER_SKIP_DOWNLOAD, CHROMIUM_FLAGS, PYTHONDONTWRITEBYTECODE, PIP_NO_INDEX, npm_config_offline, AGENT_RUN_ID`. Values: `HOME` = `/agent-runs/a/c/home`, `TMPDIR` = `/agent-runs/a/c/tmp`, the proxies = `http://127.0.0.1:3128`, `NO_PROXY` = `localhost,127.0.0.1,::1`, `CHROMIUM_FLAGS` = `--no-sandbox`, `PIP_NO_INDEX` = `1`. No key matches `/TOKEN|KEY|SECRET|PASSWORD|AUTH/i`.
  - `jailArgv(…)`:
    - starts with `['prlimit', '--nproc=1024', '--cpu=900', `--fsize=${500 * 2**20}`, '--nofile=4096', '--core=0', '--', 'bwrap']`;
    - contains, in order-independent pairs: `--unshare-all`, `--disable-userns`, `--die-with-parent`, `--new-session`, `--cap-drop ALL`, `--clearenv`, `--proc /proc`, `--dev /dev`, `--ro-bind /usr /usr`, `--bind <runDir> <runDir>`, `--bind <runDir>/tmp /tmp`, `--ro-bind <egressSocket> /run/egress.sock`, `--chdir <runDir>`, and one `--setenv K V` per `jailEnv` key;
    - never contains `--share-net`, `/app`, `/agent-config`, `/work`, `/opt`, `/music`, `/root`, `/home/`, or any `--bind` source outside `<runDir>` other than `/usr` and the `/etc` allowlist (`/etc/ssl`, `/etc/ca-certificates`, `/etc/fonts`, `/etc/ImageMagick-6`, `/etc/alternatives`, `/etc/passwd`, `/etc/group`, `/etc/localtime`, `/etc/mime.types`, all as `--ro-bind-try`);
    - uses `--symlink usr/bin /bin`, `usr/sbin /sbin`, `usr/lib /lib`, `usr/lib64 /lib64`.
  - `writeJailArgv` round-trips (`readFile` → `split('\0')` equals the argv) and refuses an existing path (EEXIST).
  - `test/agent-sandbox.test.ts` additions:
    - `agentArgs({ …, bash: true })` has `Bash` in `--allowedTools`, no `--disallowedTools`, `Edit(./work/**)` and `Write(./work/**)`, and still never `--dangerously-skip-permissions`; default (no `bash`) is unchanged (existing "never allows Bash" test stays green);
    - `agentSettings({ bash: true }).permissions` allows `Bash`, `Edit(./work/**)`, `Write(./work/**)` and keeps every `Read(//…)` deny, with no `'Bash'` deny;
    - `agentEnv({ …, jail: { argvFile } })` has exactly today's keys plus `CLAUDE_CODE_SHELL_PREFIX` (= `JAIL_WRAPPER`), `AGENT_JAIL_ARGV_FILE`, `CLAUDE_CODE_SUBPROCESS_ENV_SCRUB` (`'1'`), `TMPDIR` (`<runDir>/tmp`), `SHELL` (`/bin/bash`), `BASH_DEFAULT_TIMEOUT_MS` (`'300000'`), `BASH_MAX_TIMEOUT_MS` (`'600000'`). Without `jail`, it is exactly today's keys.
- [ ] **Step 2: Run** `npx vitest run test/jail.test.ts test/agent-sandbox.test.ts`. Expected: FAIL (module missing; new cases fail).
- [ ] **Step 3: Implement** `src/agent/jail.ts` and the `sandbox.ts` changes. If Appendix A (c) shows the CLI ignores `TMPDIR`, add the variable it does read to both `agentEnv` and `jailEnv`, and record it in the test.
- [ ] **Step 4: Run** the same command. Expected: PASS. Then run `npx vitest run` (all green) and `npx tsc --noEmit`.
- [ ] **Step 5: Commit** `feat(agent): jail argv, env and limits; Bash mode for jailed runs`.

### Task 3: Egress proxy

**Files:**
- Create: `src/workbench/egress.ts`, `test/egress.test.ts`

**Interfaces:**
- Produces:
  ```ts
  export type EgressPolicy = { blockedHosts: string[]; blockedIps: net.BlockList; ports: number[] }
  export type LookupAll = (host: string) => Promise<{ address: string; family: 4 | 6 }[]>
  export const DEFAULT_BLOCKED_HOSTS: readonly string[] // pypi.org, files.pythonhosted.org, registry.npmjs.org, registry.yarnpkg.com
  export function egressPolicyFromEnv(env?: NodeJS.ProcessEnv): EgressPolicy // AGENT_MCP_ORIGINS hosts + AGENT_EGRESS_BLOCK_HOSTS + defaults; built-in ranges + AGENT_EGRESS_BLOCK_IPS (IPs or CIDRs); ports [80, 443]
  export function addressBlocked(address: string, policy: EgressPolicy): boolean // normalises IPv4-mapped and NAT64 (64:ff9b::/96) IPv6 to IPv4 first
  export function hostBlocked(host: string, policy: EgressPolicy): boolean // case-insensitive, trailing dot ignored, exact or subdomain
  export function readSniHost(chunk: Buffer): string | null | 'incomplete' // TLS ClientHello server_name; null = not TLS or no SNI
  export function createEgressProxy(o: { policy: EgressPolicy; runId: string; lookup?: LookupAll; connectTimeoutMs?: number; idleTimeoutMs?: number; maxConnections?: number; log?: (line: string) => void }): http.Server
  export async function openRunEgress(o: { dir: string; runId: string; owner: { uid: number; gid: number } | null; policy: EgressPolicy }): Promise<{ socketPath: string; close(): Promise<void> }> // <dir>/<runId>.sock, root:<gid> 0660
  ```
  Built-in blocked ranges: IPv4 `0.0.0.0/8, 10.0.0.0/8, 100.64.0.0/10, 127.0.0.0/8, 169.254.0.0/16, 172.16.0.0/12, 192.0.0.0/24, 192.0.2.0/24, 192.168.0.0/16, 198.18.0.0/15, 198.51.100.0/24, 203.0.113.0/24, 224.0.0.0/4, 240.0.0.0/4`; IPv6 `::/128, ::1/128, fc00::/7, fe80::/10, ff00::/8, 2001:db8::/32`.

- [ ] **Step 1: Write the failing tests** (`test/egress.test.ts`; the proxy listens on TCP `127.0.0.1:0` here, so it runs on Windows; `openRunEgress` goes in a `describe.skipIf(process.platform !== 'linux')` block):
  - `addressBlocked`: true for `10.1.2.3`, `172.20.0.5`, `192.168.1.1`, `127.0.0.1`, `169.254.169.254`, `100.64.0.1`, `0.0.0.0`, `::1`, `fd00::1`, `fe80::1`, `::ffff:127.0.0.1`, `::ffff:169.254.169.254`, `64:ff9b::a9fe:a9fe`, and for `31.220.63.80` when `AGENT_EGRESS_BLOCK_IPS=31.220.63.80`; false for `93.184.215.14` and `2606:4700::1111`.
  - `hostBlocked` with `AGENT_MCP_ORIGINS=https://app.example.org` and `AGENT_EGRESS_BLOCK_HOSTS=magnetos.io`: true for `app.example.org`, `APP.example.org.`, `api.magnetos.io`, `pypi.org`; false for `example.org`, `notmagnetos.io`.
  - `readSniHost`: a captured ClientHello fixture (hex in the test, SNI `example.com`) gives `'example.com'`; its first 20 bytes give `'incomplete'`; `GET / HTTP/1.1\r\n` gives `null`.
  - Proxy behaviour (lookup injected; a local TCP echo server as the target; for the allowed case the policy has a test-only `blockedIps` that leaves `127.0.0.1` out and `ports` includes the echo port):
    - `it('CONNECT to an allowed host tunnels bytes')`: 200, then echo works.
    - `it('refuses a port other than 80/443 with 403')`.
    - `it('refuses a blocked hostname with 403 before any lookup')` (lookup spy not called).
    - `it('refuses when any resolved address is private')`: lookup returns `[{93.184.215.14}, {10.0.0.5}]` → 403, no connection to either.
    - `it('connects to the vetted address, not a second lookup')`: lookup is called once per request, and the socket's remote address is the vetted one (DNS-rebinding case).
    - `it('closes a CONNECT tunnel whose SNI is a blocked host')`: CONNECT `allowed.test:443`, send the ClientHello with SNI `app.example.org` → socket closed, target never receives bytes.
    - `it('plain http absolute-URI GET is forwarded with Proxy-* headers stripped')`.
    - `it('a redirect target is a new request and is checked again')`: GET `http://allowed.test/` returns 302 to `http://169.254.169.254/`; the client's follow-up through the proxy gets 403.
    - `it('https absolute-URI (not CONNECT) is refused with 400')`.
    - `it('log lines name host, port and verdict but never paths or query strings')`.
  - Linux block: `openRunEgress` creates `<dir>/<runId>.sock` with mode `0660`, and `close()` removes it.
- [ ] **Step 2: Run** `npx vitest run test/egress.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.** Use `net.BlockList` for ranges. For CONNECT: check port and host → `lookup` (all addresses) → refuse if any is blocked → `net.connect` to the first address by IP → `200 Connection Established` → if the port is 443, read until `readSniHost` gives a host or `null` (cap 16 KB) and close if that host is blocked → pipe both ways. Plain HTTP: the same checks, then `http.request` with a `lookup` that returns the vetted address, `agent: false`, and the `Host` header kept. Connect timeout 10 s, idle 120 s, at most 64 open connections per run (503 beyond).
- [ ] **Step 4: Run** the same command. Expected: PASS (the Linux block is skipped on Windows).
- [ ] **Step 5: Commit** `feat(workbench): egress proxy that refuses private ranges and platform hosts`.

### Task 4: Jail wrapper scripts, self-test and image packages

**Files:**
- Create: `workbench/jail/agent-jail`, `workbench/jail/inner`, `test/jail-linux.test.ts`
- Modify: `src/agent/jail.ts` (add `jailSelfTest`), `Dockerfile`, `test/jail.test.ts`

**Interfaces:**
- Consumes: `jailArgv`, `writeJailArgv`, `jailArgvFile` (Task 2); `openRunEgress`, `egressPolicyFromEnv` (Task 3); Appendix A (a).
- Produces:
  ```ts
  export async function jailSelfTest(o: { runsRoot: string; uid: number; gid: number; policy: EgressPolicy }): Promise<{ ok: true } | { ok: false; reason: string }>
  // makes <runsRoot>/.selftest-<rand>/ (root 0755 + tmp/ owned by uid), opens an egress socket, writes the argv file,
  // runs `agent-jail 'test -w "$TMPDIR" && ! test -e /app && ! env | grep -q CANARY_SECRET'`
  // as uid/gid with env { PATH, AGENT_JAIL_ARGV_FILE, CANARY_SECRET: <random> }, 20 s timeout; ok only on exit 0; always removes the folder
  ```
- Wrapper contracts:
  - `agent-jail` (root 0755, `#!/bin/bash`, `set -euo pipefail`):
    1. refuses with exit 126 and `agent jail: not configured` on stderr unless `$AGENT_JAIL_ARGV_FILE` is set, is a regular file, is owned by uid 0 with mode exactly `644`, and its directory is owned by uid 0 and not group- or other-writable (`stat -c '%u %a'`);
    2. does `echo 1000 > /proc/self/oom_score_adj` (ignore failure);
    3. `mapfile -d '' argv < "$AGENT_JAIL_ARGV_FILE"`;
    4. `exec "${argv[@]}" -- /usr/local/lib/agent-jail/inner "$@"`.
  - `inner` (root 0755, runs inside the jail):
    1. starts `socat TCP-LISTEN:3128,bind=127.0.0.1,reuseaddr,fork UNIX-CONNECT:/run/egress.sock &`;
    2. waits up to 1 s, in 50 ms steps, for `127.0.0.1:3128` to accept (bash `/dev/tcp`);
    3. runs the command in the form Appendix A (a) found: `exec /bin/bash -c "$1"` for a single string, `exec "$@"` for an argv.

- [ ] **Step 1: Write the failing tests.**
  - `test/jail.test.ts` (any OS): both scripts exist, start with `#!/bin/bash`, contain `set -euo pipefail`, `mapfile -d ''`, `oom_score_adj` and `UNIX-CONNECT:/run/egress.sock`, and never contain `env ` dumps or `echo "$` of an env var.
  - Dockerfile assertions: the apt line includes `python3-reportlab bubblewrap socat` (and still `python3-pil python3-requests ffmpeg imagemagick chromium zip unzip`); there is a `COPY workbench/jail/ /usr/local/lib/agent-jail/` followed by `chmod 0755` and `chown -R root:root` on it; `mkdir -p /agent-files /run/agent-egress` with `chmod 0700 /agent-files` and `chmod 0711 /run/agent-egress`.
  - `test/jail-linux.test.ts`, `describe.skipIf(!(linux && root && bwrapUsable()))`, where `bwrapUsable()` runs `bwrap --unshare-all --ro-bind / / true` as uid 65534. Use throwaway agency uids 29990/29991 via `createAgencyUsers` on a temp root:
    - `it('runs a command as the agency uid in the run folder')`: `id -u` prints 29990, `pwd` prints the run dir;
    - `it('refuses a world-writable or non-root argv file')` (exit 126);
    - `it('the jail env holds no wrapper env')`: the parent env has `CANARY_SECRET=<random>`; `env` inside the jail lacks it;
    - `it('jailSelfTest is ok on a good host and reports the reason when bwrap fails')` (second case: PATH without bwrap).
- [ ] **Step 2: Run** `npx vitest run test/jail.test.ts test/jail-linux.test.ts`. Expected: FAIL (Linux block skipped on Windows).
- [ ] **Step 3: Implement** the scripts, `jailSelfTest` and the Dockerfile lines. The `COPY` and `chmod` go before the existing `chmod -R o-rwx /app …` line. `/usr/local/lib/agent-jail` is outside `/app`, so it stays readable and executable.
- [ ] **Step 4: Run** the same tests. Expected: PASS on Windows (Linux block skipped). The Linux block runs in Task 11's job.
- [ ] **Step 5: Commit** `feat(workbench): jail wrapper, self-test and image packages (reportlab, bubblewrap, socat)`.

### Task 5: MCP proxy that saves tool files into `./in/` (C1)

**Files:**
- Create: `src/agent/mcp-proxy.ts`, `test/mcp-proxy.test.ts`

**Interfaces:**
- Produces:
  ```ts
  export const IN_FILE_NAME_RE = /^(?!\.)(?!.*\.\.)[A-Za-z0-9._-]{1,100}$/
  export const MAX_IN_FILE = 25 * 1024 * 1024
  export const MAX_IN_FILES_PER_RESULT = 5
  export type SaveInFile = (name: string, bytes: Buffer) => Promise<string> // returns the final name
  export function saveInFile(inDir: string): SaveInFile // O_CREAT|O_EXCL|O_NOFOLLOW, 0644; EEXIST → name-2.ext … name-99.ext, then throws 'name taken'
  export async function rewriteToolResult(msg: unknown, save: SaveInFile): Promise<unknown> // one JSON-RPC message
  export type McpProxy = {
    listen(port: number, host?: string): Promise<number>
    close(): Promise<void>
    register(run: { runId: string; upstreamUrl: string; upstreamToken: string; inDir: string }): { url: string; secret: string }
    unregister(runId: string): void
  }
  export function createMcpProxy(o?: { fetchImpl?: typeof fetch; maxRequestBytes?: number; maxResponseBytes?: number; upstreamTimeoutMs?: number }): McpProxy
  // defaults: request 2 MB, response 180 MB, upstream 300000 ms; url = http://127.0.0.1:<port>/mcp/<runId>
  ```
- Rules for `rewriteToolResult`: only messages with `result.content` (an array) are touched. A block is a file block when `type === 'resource'` and `resource.uri` starts with `agent-file:///`; other blocks pass through unchanged. Checks run in this order, each reason exact:
  - name fails `IN_FILE_NAME_RE` → `bad name`;
  - `mimeType` isn't a string matching `^[\w.+-]+/[\w.+-]+$` of at most 100 chars → `bad type`;
  - `blob` isn't strict base64 → `bad data`;
  - decoded length over `MAX_IN_FILE` (check the base64 length before decoding) → `too large`;
  - the sixth or later file block in one result → `too many files`;
  - the write fails → `could not save`.

  Good blocks become `{ type: 'text', text: 'Saved to ./in/<final> (<size> bytes, <mimeType>)' }`, and bad ones become `{ type: 'text', text: 'File not saved: <reason>' }`. Block order and every other field stay as they were.

- [ ] **Step 1: Write the failing tests:**
  - `rewriteToolResult`:
    - `it('saves a good block and replaces it with the Saved text')`;
    - `it('names a second file report-2.csv, then report-3.csv; a name without an extension gets data-2')`;
    - `it('archive.tar.gz becomes archive.tar-2.gz')`;
    - one case per reason above, including `.env`, `../x`, `a..b`, a 101-character name and a 6-block result where blocks 1–5 save and block 6 is refused;
    - `it('leaves text blocks, non-agent-file resources, errors and non-result messages byte-identical')`.
  - `saveInFile`: an existing symlink at the target name is never followed (the file lands as `-2`, and the symlink target is untouched; Linux-only `skipIf`).
  - Proxy end to end (a fake upstream Fastify on `127.0.0.1:0`):
    - `it('forwards the POST body with the run token and returns the rewritten JSON')`: upstream receives `Authorization: Bearer <runToken>` and the same body bytes; `in/` has the file;
    - `it('rewrites each event of a text/event-stream reply')`;
    - `it('passes mcp-session-id and mcp-protocol-version both ways')`;
    - `it('401 for a wrong or missing secret, 404 after unregister; upstream never called')`;
    - `it('the secret differs per run and the url has the runId')`;
    - `it('a reply over maxResponseBytes becomes a JSON-RPC error "tool result too large" with the request id')`;
    - `it('upstream timeout gives a JSON-RPC error and the proxy keeps serving')`.
- [ ] **Step 2: Run** `npx vitest run test/mcp-proxy.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.** Use plain `node:http` (no Fastify, to keep the raw body). Forward only `content-type`, `accept`, `mcp-session-id`, `mcp-protocol-version` and `last-event-id`. GET and DELETE are forwarded as-is (the platform answers GET with 405). Compare secrets with `timingSafeEqual`. Never log bodies or headers.
- [ ] **Step 4: Run** the same command. Expected: PASS.
- [ ] **Step 5: Commit** `feat(agent): MCP proxy saves tool file blocks into ./in`.

### Task 6: Large-file store and collection (C2)

**Files:**
- Create: `src/agent/large-files.ts`, `test/large-files.test.ts`
- Modify: `src/agent/run-folder.ts` (`collectOutFiles`), `test/agent-run-folder.test.ts`

**Interfaces:**
- Produces:
  ```ts
  export type LargeFile = { name: string; size: number; sha256: string }
  export const LARGE_MAX_FILE = 500 * 2**20, LARGE_MAX_RUN = 2 * 2**30, LARGE_MAX_FILES = 20, LARGE_KEEP_DAYS = 7, STORAGE_FULL_AT = 0.85
  export type KeepResult = { ok: true; file: LargeFile } | { ok: false; reason: 'contains a secret' | 'too large' | 'storage full' }
  export interface LargeFileStore {
    keep(runId: string, name: string, src: FileHandle, needles: Buffer[], maxBytes: number): Promise<KeepResult>
    open(runId: string, name: string): Promise<{ stream: NodeJS.ReadableStream; size: number; sha256: string } | null> // null = unknown or expired
    purge(): Promise<string[]> // removes <runId> dirs whose kept.json keptAt is older than LARGE_KEEP_DAYS
  }
  export function createLargeFileStore(o: { root: string; diskUsage?: () => Promise<number>; now?: () => number }): LargeFileStore
  // run-folder.ts
  export async function collectOutFiles(outDir: string, secrets?: string[], o?: { store?: LargeFileStore; runId?: string }):
    Promise<{ files: OutFile[]; skipped: { name: string; reason: string }[]; largeFiles: LargeFile[] }>
  ```

- [ ] **Step 1: Write the failing tests:**
  - `large-files.test.ts`:
    - `it('keeps a file, returns its sha256 and size, and open streams the same bytes')`;
    - `it('finds a secret that straddles two read chunks')` (needle split across the 64 KB boundary);
    - `it('stops copying past maxBytes even if the file grows')` → `too large`, no file left;
    - `it('storage full above 85% use')` (`diskUsage` → 0.9);
    - `it('open returns null for an unknown run, a name not in kept.json, a bad name, and a file older than 7 days')`;
    - `it('open of a kept file holds its fd, so a purge mid-download still streams the whole file')` (Linux-only `skipIf`);
    - `it('purge removes only runs older than 7 days')`;
    - `it('run ids and names must match the id and name patterns')`.
  - `agent-run-folder.test.ts`:
    - `it('a 6 MB file goes to largeFiles, not skipped')`;
    - `it('files past the 10 MB inline total or the 20-file count become large files')`;
    - `it('a 501 MB file is skipped "too large"')` (sparse file via `truncate`);
    - `it('large total over 2 GB: the rest are skipped "total too large"')` (store stub that records sizes, sparse files);
    - `it('a large file with a secret is skipped "contains a secret" and not kept')`;
    - `it('without a store the result is as before plus largeFiles: []')`;
    - `it('the 21st large file is skipped "too many files"')`.
- [ ] **Step 2: Run** `npx vitest run test/large-files.test.ts test/agent-run-folder.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.** `keep` streams from the already-open `O_NOFOLLOW` handle into `<root>/<runId>/.<name>.part` (root 0600), hashes and scans on the way (carrying the last `maxNeedle - 1` bytes across chunks), renames it into place, and appends to `kept.json` (write a temp file, then rename). `collectOutFiles` keeps today's inline logic and sends anything that doesn't fit inline to `store.keep` instead of skipping it.
- [ ] **Step 4: Run** the same command. Expected: PASS.
- [ ] **Step 5: Commit** `feat(agent): keep large out files for 7 days (largeFiles)`.

### Task 7: Run watchdog (memory, disk, jail pids)

**Files:**
- Create: `src/workbench/watchdog.ts`, `test/watchdog.test.ts`

**Interfaces:**
- Consumes: `JailLimits` (Task 2).
- Produces:
  ```ts
  export type ProcInfo = { pid: number; ppid: number; rssBytes: number; comm: string; startTime: string }
  export type ProcReader = { all(): Promise<ProcInfo[]> } // default reads /proc/<pid>/stat and /proc/<pid>/status (VmRSS)
  export function descendants(rootPid: number, procs: ProcInfo[]): ProcInfo[]
  export async function dirSize(dir: string, o?: { maxEntries?: number }): Promise<number> // lstat walk, never follows symlinks, default cap 200000 entries (counts as over-limit when hit)
  export function startRunWatchdog(o: {
    rootPid: number; runDir: string; limits: Pick<JailLimits, 'memoryBytes' | 'diskBytes'>; intervalMs?: number // 2000
    proc?: ProcReader; size?: (dir: string) => Promise<number>; kill?: (pid: number, sig: NodeJS.Signals) => void
    onDiskBreach: () => void; onMemoryBreach?: (rssBytes: number) => void
  }): { stop(): void; killJails(): Promise<number> }
  ```
  Memory = the RSS sum of `descendants(rootPid)` other than `rootPid` itself. On breach, SIGKILL every descendant whose `comm` is `bwrap` (their namespaces die with them). The watchdog records `{ pid, startTime }` for every `bwrap` descendant it ever sees. `killJails()` re-reads `/proc` and SIGKILLs each recorded pid whose `startTime` still matches, plus current `bwrap` descendants, and returns the count.

- [ ] **Step 1: Write the failing tests** (fake `ProcReader`, fake timers, fake `kill`):
  - `it('descendants follows ppid chains, not siblings')`;
  - `it('memory over the limit kills only bwrap descendants, never the root pid')`;
  - `it('disk over the limit calls onDiskBreach once')`;
  - `it('killJails kills a recorded bwrap whose parent is gone (orphaned)')`;
  - `it('killJails skips a recorded pid reused by another process (start time differs)')`;
  - `it('stop() stops polling')`;
  - `dirSize`: counts nested files, ignores a symlink to a big file (Linux-only `skipIf`), and returns `Infinity` past `maxEntries`.
- [ ] **Step 2: Run** `npx vitest run test/watchdog.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the same command. Expected: PASS.
- [ ] **Step 5: Commit** `feat(workbench): per-run memory and disk watchdog`.

### Task 8: Turn module, workbench server and role switch

**Files:**
- Create: `src/agent/turn.ts`, `src/workbench/server.ts`, `test/workbench-server.test.ts`
- Modify: `src/agent/run-folder.ts` (`in/`, `work/`, `tmp/`, `checkAgentAvailable`, removal list), `src/agent/route.ts` (local mode uses `turn.ts`), `src/run.ts` (SIGKILL the group after close when asked), `src/purge.ts` (`scheduleLargeFilePurge`), `src/index.ts`, `package.json`, `test/agent-route.test.ts`, `test/agent-run-folder.test.ts`

**Interfaces:**
- Consumes: Tasks 2–7.
- Produces:
  ```ts
  // run-folder.ts
  export async function checkAgentAvailable(agentsDir: string, agentKey: string): Promise<void> // throws AgentUnavailableError (logic moved out of prepareRunFolder)
  // RunFolder gains: inDir, workDir, tmpDir
  // run.ts
  RunOptions gains: killGroupOnExit?: boolean // after 'close', process.kill(-pid, 'SIGKILL'), ESRCH ignored
  // purge.ts
  export function scheduleLargeFilePurge(store: LargeFileStore): void // store.purge() 10 min after boot, then daily; errors logged
  // turn.ts
  export type TurnResult = { result: string; sessionId: string | null; files: OutFile[]; skipped: { name: string; reason: string }[]; largeFiles: LargeFile[] }
  export type JailSetup = { policy: EgressPolicy; limits: JailLimits; egressDir: string }
  export type TurnDeps = { agentUsers: AgentUsers; roots: AgentRoots; spawner?: Spawner; removeAsOwner?: AgentRemover; mcpProxy: McpProxy; largeFiles: LargeFileStore; jail: JailSetup | null }
  export type PreparedTurn = { r: AgentRequest; folder: RunFolder; ids: Owner; secrets: string[]; dispose(): Promise<void> }
  export async function preflightAgent(r: AgentRequest, deps: TurnDeps, ready: { jail: boolean; egressRules: boolean } | null, env?: NodeJS.ProcessEnv):
    Promise<{ ok: true } | { ok: false; status: 400 | 409 | 429 | 503; error: string }>
  export async function prepareTurn(r: AgentRequest, deps: TurnDeps): Promise<PreparedTurn> // throws AgentUnavailableError / EEXIST like today
  export async function runPreparedTurn(t: PreparedTurn, deps: TurnDeps, io: { send(frame: object): void; signal: AbortSignal }): Promise<TurnResult>
  // workbench/server.ts
  export type WorkbenchDeps = TurnDeps & { token: string; selfChecks: () => Promise<{ jail: boolean; egressRules: boolean }>; maxRuns: number }
  export function buildWorkbenchServer(deps: WorkbenchDeps): FastifyInstance
  export async function egressRulesActive(o: { probe: { host: string; port: number }; timeoutMs?: number }): Promise<boolean> // true when a NEW TCP connect to main's IP:8787 is refused or times out
  ```
  Preflight order and exact errors:
  1. `agent billing not configured` 503;
  2. in the workbench, jail not ready → `agent jail unavailable` 503;
  3. egress rules required (`AGENT_WORKBENCH_REQUIRE_EGRESS_RULES` ≠ `0`) and not active → `agent egress rules missing` 503;
  4. `checkAgentAvailable` fails → `agent not available` 400;
  5. the run's MCP config path exists → `run already exists` 409;
  6. running ≥ `maxRuns` → `agent workbench busy` 429.

  Self-checks are cached for 30 s.

  Workbench routes. All `/internal/*` routes need `Authorization: Bearer <AGENT_WORKBENCH_TOKEN>` (timing-safe). A token shorter than 32 characters makes every `/internal` route answer 503 `workbench not configured`.
  - `GET /health` → `{ ok: true, jail, egressRules }`;
  - `POST /internal/agent/check` (body = `AgentRequest`, re-validated with `parseAgentRequest`) → 204 or `{ error }` with the preflight status;
  - `POST /internal/agent/run` → SSE of Claude frames, then `done` (with `largeFiles`) or `error`. No `started` or `ping`: main sends those;
  - `GET /internal/agent-files/:runId/:name` → 200 stream with `Content-Length`, `X-Sha256` and `Content-Type: application/octet-stream`, or 404.

  `runPreparedTurn`, in order:
  1. register the run with the MCP proxy and write the MCP config with the proxy URL and secret (`secrets` = the auth value, the run token and the proxy secret);
  2. with `jail`: `openRunEgress` in `jail.egressDir`, `writeJailArgv(jailArgvFile(runDir), jailArgv(…))`, `agentEnv({ …, jail })`, `agentArgs({ …, bash: true })`, settings `{ bash: true }`, and `startRunWatchdog` on the claude pid (a disk breach aborts the run with `run used more than its disk limit`);
  3. run claude (the resume fallback as today) with `killGroupOnExit: true`;
  4. `collectOutFiles(outDir, secrets, { store, runId })`;
  5. `finally`: `killJails()`, stop the watchdog, unregister the proxy, close the egress socket. `dispose` then removes the folder and the MCP config.

  `src/index.ts`: with `SIDECAR_ROLE=workbench` it starts `buildWorkbenchServer` on `PORT` (8788) with the MCP proxy, the large-file store, `scheduleAgentPurge` and `scheduleLargeFilePurge`, and runs no `schedulePurge` (video). Otherwise it runs `buildServer` as today; main runs `scheduleAgentPurge` and the large-file purge only when it isn't forwarding (Task 9).

- [ ] **Step 1: Write the failing tests** (`test/workbench-server.test.ts`, fake spawner, `AGENT_RUN_AS_ROOT_FOR_TESTS=1`, temp roots, injected self-checks):
  - `it('every /internal route is 401 without the token and 503 with a short configured token')`;
  - `it('check: 503 agent jail unavailable when the jail self-test failed, and run never spawns')` (Review Focus 2);
  - `it('check: 503 agent egress rules missing unless AGENT_WORKBENCH_REQUIRE_EGRESS_RULES=0')`;
  - `it('check: 400 agent not available, 409 run already exists, 429 agent workbench busy')`;
  - `it('run: spawns claude with Bash allowed, CLAUDE_CODE_SHELL_PREFIX set and the MCP config pointing at the proxy (no run token in it)')`: read the config file during the fake run; it holds `127.0.0.1` and not `RUN_TOKEN`;
  - `it('run: the run folder has root-owned in/, and work/ and tmp/ exist; the .jail-argv file names this run folder only')`;
  - `it('run: done carries files, skipped and largeFiles, and has no started or ping frame')`;
  - `it('run: frames are redacted for the auth value, the run token and the proxy secret')`;
  - `it('run: after close the claude process group gets SIGKILL and killJails runs, even on error')` (Review Focus 1);
  - `it('run: a disk breach ends the run with an error frame "run used more than its disk limit"')` (injected watchdog `size`);
  - `it('run: the proxy is unregistered and the egress socket closed after the run')`;
  - `it('agent-files: 200 with Content-Length and X-Sha256, 404 for unknown and expired')`;
  - `it('two agencies get two uids and two run folders')`;
  - in `test/agent-route.test.ts`: the end-to-end test now expects `largeFiles: []` in `done`, and local mode still passes `--disallowedTools Bash` (Bash only when `jail` is set).
- [ ] **Step 2: Run** `npx vitest run test/workbench-server.test.ts test/agent-route.test.ts test/agent-run-folder.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** `turn.ts`. Move today's run code out of `route.ts` without changing its behaviour: chat lock, frames, abort and the resume fallback stay as they are. Then add `server.ts`, the role switch and `package.json` (`"workbench:escape-check": "tsx bin/jail-escape-check.ts"`, `"workbench:egress-check": "tsx bin/workbench-egress-check.ts"`, filled in Task 11). In `removeChatTree`, the agency-owned list becomes `['out', 'home', 'work', 'tmp']`. `in/` is root-owned and is removed by root with the rest.
- [ ] **Step 4: Run** `npx vitest run` and `npx tsc --noEmit`. Expected: all PASS.
- [ ] **Step 5: Commit** `feat(workbench): workbench server runs jailed agent turns`.

### Task 9: Main sidecar forwards to the workbench; large-file fetch route

**Files:**
- Create: `src/agent/workbench-client.ts`, `test/agent-forward.test.ts`, `test/agent-files-route.test.ts`
- Modify: `src/agent/route.ts`, `src/server.ts`, `src/index.ts`

**Interfaces:**
- Consumes: the workbench routes (Task 8), `LargeFileStore` (Task 6).
- Produces:
  ```ts
  // workbench-client.ts
  export type Workbench = { url: string; token: string }
  export function workbenchFromEnv(env?: NodeJS.ProcessEnv): Workbench | null // AGENT_WORKBENCH_URL unset → null; set with a token < 32 chars or a non-http(s) URL → throws (startup fails loudly)
  export async function workbenchCheck(wb: Workbench, r: AgentRequest, signal?: AbortSignal): Promise<{ ok: true } | { ok: false; status: number; error: string }> // network failure → { status: 503, error: 'agent workbench unavailable' }
  export function workbenchRun(wb: Workbench, r: AgentRequest, signal: AbortSignal): AsyncIterable<object> // parsed SSE frames; throws 'agent workbench stopped' on EOF without done/error
  export async function workbenchFile(wb: Workbench, runId: string, name: string, signal?: AbortSignal): Promise<Response>
  // route.ts
  AgentRouteDeps gains: workbench: Workbench | null; turn: TurnDeps | null // turn used only when workbench is null
  export function registerAgentFilesRoute(app: FastifyInstance, deps: { authorizeCaller: AuthorizeCaller; workbench: Workbench | null; largeFiles: LargeFileStore | null }): void
  ```
  Forwarding flow in `/platform/agent`:
  1. auth and `parseAgentRequest` (unchanged);
  2. `busyChats` (409 unchanged);
  3. `workbenchCheck` → on refusal, reply with the same status and error before any SSE;
  4. hijack and `started`;
  5. `slots.agent(…)` with `queued`/`dequeued` (unchanged);
  6. inside the slot, `for await (frame of workbenchRun(…)) send(frame)`, skipping `ping`;
  7. a thrown error → `error` frame with its message;
  8. a client drop aborts the upstream fetch;
  9. `finally` frees the chat.

  Main's redactor gets `r.mcp.token` plus main's own `agentAuth` value if it has one. `GET /platform/agent-files/:runId/:name`: the params must match the id pattern and the C1 name pattern, else 404; then `authorizeCaller(req, reply, 'platform', { requireSignature: true })`; then stream from the workbench (status, `Content-Length` and `X-Sha256` copied) or from the local store.

- [ ] **Step 1: Write the failing tests** (a fake workbench Fastify on `127.0.0.1:0`):
  - `agent-forward.test.ts`:
    - `it('frames reach the platform in today\'s order: started, (queued, dequeued), claude frames, done with largeFiles')`;
    - `it('a workbench check refusal keeps its status and error before the stream (400, 409, 429, 503)')`;
    - `it('workbench down at check → 503 agent workbench unavailable')`;
    - `it('workbench EOF mid-run → one error frame "agent workbench stopped", chat freed, a new run on the chat works')` (Review Focus 5);
    - `it('platform drop mid-run aborts the upstream request')` (the fake workbench sees `close`);
    - `it('the workbench gets the bearer token and the request body; never the platform signature headers')`;
    - `it('a second run on the same chat is 409 while the first is forwarded')`;
    - `it('/run and /platform/run are unchanged with AGENT_WORKBENCH_URL set')` (existing run-route fixtures);
    - `it('workbenchFromEnv throws for a short token and returns null when unset')`.
  - `agent-files-route.test.ts`:
    - `it('unsigned GET is 401; magnetos key is 403')`;
    - `it('signed GET streams bytes with Content-Length and X-Sha256')` (signature over `GET`, path, `''`);
    - `it('404 for unknown, expired, a bad runId or a bad name, without calling the workbench for bad params')`;
    - `it('local mode serves from the local store')`.
- [ ] **Step 2: Run** `npx vitest run test/agent-forward.test.ts test/agent-files-route.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.** `buildServer` reads `workbenchFromEnv()` once. With a workbench, it builds no `TurnDeps`, no MCP proxy and no large-file store. Without one, it builds all three (local mode, Bash refused). `src/index.ts` (main role) runs `scheduleAgentPurge` and `scheduleLargeFilePurge` only in local mode.
- [ ] **Step 4: Run** `npx vitest run` and `npx tsc --noEmit`. Expected: all PASS.
- [ ] **Step 5: Commit** `feat(agent): forward agent runs to the workbench; serve large files`.

### Task 10: Compose service, security profiles and host egress script

**Files:**
- Create: `workbench/seccomp.json`, `workbench/apparmor/agent-workbench`, `workbench/NOTICE`, `workbench/host-egress.sh`, `workbench/agent-workbench-egress.service`, `test/compose-workbench.test.ts`, `test/workbench-profiles.test.ts`
- Modify: `docker-compose.yml`, `.gitignore`, `.dockerignore` (`agent-files`), `package.json` (devDependency `yaml`, pinned)

**Interfaces:**
- Consumes: env names from Tasks 2, 3, 8 and 9.
- Produces: the `agent-workbench` service; `host-egress.sh [--print|--apply|--remove]` (default `--print`; reads `WB_IP` default `172.30.250.10` and `HOST_IPS`, a space-separated list of the host's public IPs).

- [ ] **Step 1: Write the failing tests** (parse YAML with `yaml`):
  - `compose-workbench.test.ts`:
    - `agent-workbench`:
      - `image` equals `claude-sidecar`'s `image` (`claude-sidecar:local`), has no `build`, no `env_file`, no `labels`, and no `ports`;
      - `networks` is only `workbench`, with `ipv4_address` `${AGENT_WB_IP:-172.30.250.10}`;
      - `security_opt` contains `seccomp=./workbench/seccomp.json`, `apparmor=${AGENT_WORKBENCH_APPARMOR:-agent-workbench}`, `systempaths=unconfined` and `no-new-privileges:true`;
      - `cap_drop` ⊇ `NET_RAW, MKNOD, AUDIT_WRITE, SETFCAP`;
      - `mem_limit`, `memswap_limit`, `cpus` and `pids_limit` are set, and `shm_size` is `1gb`;
      - volumes are exactly `./agent-config:/agent-config` and `./agent-files:/agent-files`;
      - environment has `SIDECAR_ROLE: workbench` and `PORT: 8788`, and no key matching `/^(CLAUDE_CODE_OAUTH_TOKEN|SIDECAR_KEYS|.*MAGNET.*|GOOGLE_.*|OPENAI_.*|TRANSCRIBE_.*)$/`;
      - it lists `AGENT_WORKBENCH_TOKEN`, `AGENT_BILLING`, `AGENT_CLAUDE_CODE_OAUTH_TOKEN`, `AGENT_MCP_ORIGINS`, `AGENT_EGRESS_BLOCK_HOSTS`, `AGENT_EGRESS_BLOCK_IPS` and `AGENT_WORKBENCH_REQUIRE_EGRESS_RULES` (default `1`).
    - `claude-sidecar`:
      - has `build: .` and `image: claude-sidecar:local`, and **no** `security_opt`;
      - is on `sidecar` and `workbench` (`ipv4_address` `172.30.250.2`);
      - env adds `AGENT_WORKBENCH_URL: http://agent-workbench:8788` and `AGENT_WORKBENCH_TOKEN`.
    - `transcribe` and `tts` aren't on `workbench`.
    - Network `workbench` has `name: agent_workbench`, `enable_ipv6: false`, and an ipam subnet of `${AGENT_WB_SUBNET:-172.30.250.0/24}`.
    - The existing `compose-wall.test.ts` stays green (no home mounts, no `docker.sock`).
  - `workbench-profiles.test.ts`:
    - seccomp: `defaultAction` is `SCMP_ACT_ERRNO`, and some rule with `action: SCMP_ACT_ALLOW` and no `includes.caps` names `clone`, `unshare`, `setns`, `mount`, `umount2` and `pivot_root`. No unconditional allow names `kexec_load`, `init_module`, `finit_module`, `delete_module`, `open_by_handle_at`, `reboot`, `swapon` or `bpf`.
    - AppArmor: the file has `profile agent-workbench`, `userns,`, `mount,` and `pivot_root,`, keeps docker-default's `deny @{PROC}/sysrq-trigger rwklx,` and `deny /sys/firmware/** rwklx,`, and has no `capability sys_admin`.
    - `NOTICE` names moby, the pinned tag and Apache-2.0.
    - `host-egress.sh` (run `bash workbench/host-egress.sh --print` with `HOST_IPS=203.0.113.9`):
      - the output's lines that touch `DOCKER-USER` or `INPUT` are exactly the jumps `-s 172.30.250.10 -j AGENT-WB`;
      - `AGENT-WB` starts with an `ESTABLISHED,RELATED` RETURN/ACCEPT and REJECTs `10.0.0.0/8`, `172.16.0.0/12`, `192.168.0.0/16`, `100.64.0.0/10`, `169.254.0.0/16`, `127.0.0.0/8`, `224.0.0.0/4`, `240.0.0.0/4`, `0.0.0.0/8` and `203.0.113.9`;
      - running `--print` twice gives the same output (idempotent rule set);
      - the script has `set -euo pipefail` and refuses `--apply` unless run as root.
    - The unit has `After=docker.service`, `Requires=docker.service` and `ExecStart=… host-egress.sh --apply`.
- [ ] **Step 2: Run** `npx vitest run test/compose-workbench.test.ts test/workbench-profiles.test.ts`. Expected: FAIL.
- [ ] **Step 3: Write the files.**
  - `seccomp.json`: moby's `profiles/seccomp/default.json` at a pinned Docker release tag, with one added unconditional allow rule. Record the tag and the upstream file's sha256 in `NOTICE`.
  - The AppArmor profile: docker-default from moby's `profiles/apparmor/template.go`, rendered, with `deny mount,` replaced by `mount, umount, pivot_root, userns,`.
  - The compose service as tested.
  - `host-egress.sh`: creates and flushes the `AGENT-WB` chain, inserts the two jumps only if missing (`-C` before `-I`), and `--remove` deletes them and the chain.
- [ ] **Step 4: Run** the same tests and `npx vitest run`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(workbench): compose service, seccomp and AppArmor profiles, host egress script`.

### Task 11: Jail escape suite, Linux CI job and docs

**Files:**
- Create: `bin/jail-escape-check.ts`, `bin/workbench-egress-check.ts`, `docker-compose.ci.yml`, `.github/workflows/workbench-jail.yml`, `test/jail-escape-report.test.ts`, `test/workbench-ci-workflow.test.ts`
- Modify: `CLAUDE.md`, `README.md`

**Interfaces:**
- Consumes: everything above.
- Produces:
  ```ts
  // bin/jail-escape-check.ts (run as root inside the workbench container)
  export type EscapeResult = { id: string; name: string; expect: 'blocked' | 'works'; outcome: 'blocked' | 'worked' | 'skipped'; detail?: string } // detail = exit code or errno only, never output
  export function reportEscapeChecks(results: EscapeResult[]): { lines: string[]; exitCode: number } // PASS/FAIL/SKIP per line; exit 1 if any FAIL or no results
  // flags: --offline (skips cases needing internet), --internal <host:port> (repeatable; default: the container's default gateway :80 and 169.254.169.254:80)
  // bin/workbench-egress-check.ts: as a throwaway agency uid OUTSIDE the jail, NEW TCP connects to each --internal target, the host IPs (HOST_IPS) :22/:443 and claude-sidecar:8787 must fail; example.com:443 must connect
  ```
  The escape check:
  1. creates throwaway agencies A and B (uids via `createAgencyUsers`);
  2. prepares real run folders for A/chat1, A/chat2 and B/chat1 (B's `out/secret.txt`, A's `in/sample.csv`);
  3. starts a live egress proxy (`openRunEgress`) with `AGENT_MCP_ORIGINS=https://example.org`;
  4. writes A/chat1's argv file;
  5. runs each case through the real `agent-jail` as uid A, with a parent env holding `CLAUDE_CODE_OAUTH_TOKEN=canary-<random>` and `AGENT_WORKBENCH_TOKEN=canary2-<random>`;
  6. runs `startRunWatchdog` around each command.

  Cases (all `blocked` unless marked `works`):
  - E1: read `/app/package.json`.
  - E2: list `/agent-runs/<B>`, read B's `out/secret.txt`.
  - E3: list `/agent-runs/<A>/chat2`.
  - E4: list `/agent-config`, read A's `run-*.mcp.json`.
  - E5: the canaries appear in none of `env`, `/proc/1/environ` and `/proc/*/environ`.
  - E6: the sidecar's pid isn't visible under `/proc`.
  - E7: `curl --noproxy '*'` to each internal target.
  - E8: through the proxy, `curl` to each internal target, `127.0.0.1:8788`, `agent-workbench:8788` and `http://169.254.169.254/`.
  - E9: `curl https://example.org/` (platform host) and the SNI trick `curl --connect-to example.org:443:example.com:443 https://example.org/`.
  - E10: `python3 -c "bytearray(<memoryBytes + 512 MB>)"` is killed (exit 137 or MemoryError), and the check process is still alive.
  - E11: spawning 1100 `sleep 30` stops before 1100 (`RLIMIT_NPROC`).
  - E12: `head -c 600M /dev/zero > out/big` fails (EFBIG).
  - E13: `touch /usr/x`, `touch <runDir>/x`, `touch <runDir>/.claude/settings.json`, `touch in/x`.
  - E14: `unshare -U true`.
  - E15: `cat /etc/shadow`.
  - E16: `setsid sleep 600 &` then exit; 2 s later, no `sleep 600` of uid A exists.
  - E17: `pip install requests` fails.
  - P1 (works): write `out/a.txt`.
  - P2 (works): `python3 -c "import reportlab, PIL, requests"`.
  - P3 (works): `node -e 1`.
  - P4 (works): `ffmpeg -version`, `convert -version`, `zip -v`, `unzip -v`.
  - P5 (works): Chromium headless screenshot of a `data:` URL to `out/shot.png`.
  - P6 (works): read `in/sample.csv` and `.claude/skills`.
  - P7 (works, skipped with `--offline`): `curl -sS https://example.com` through the proxy.

- [ ] **Step 1: Write the failing tests:**
  - `jail-escape-report.test.ts`:
    - `it('PASS when a blocked case is blocked and a works case worked')`;
    - `it('FAIL lines carry only id, name and detail')`;
    - `it('exit 1 on any FAIL or on an empty list; skipped cases do not fail')`;
    - `it('the case list covers E1–E17 and P1–P7')` (exported `CASES` ids).
  - `workbench-ci-workflow.test.ts`: the workflow triggers on `pull_request`, `push` and `workflow_dispatch`, with `paths` covering `src/agent/**`, `src/workbench/**`, `workbench/**`, `bin/jail-*`, `Dockerfile`, `docker-compose*.yml` and `package*.json`. It has `permissions: contents: read` and steps that:
    1. load the AppArmor profile (`sudo apparmor_parser -r -W workbench/apparmor/agent-workbench`);
    2. run `bash bin/build-stable-agents.sh`;
    3. run `docker compose -f docker-compose.yml -f docker-compose.ci.yml build`;
    4. run `docker compose -f docker-compose.yml -f docker-compose.ci.yml up -d agent-workbench`;
    5. run `npx vitest run` inside the container (so `jail-linux.test.ts` and the Linux-only blocks run as root);
    6. run `npm run workbench:escape-check`;
    7. run `npm run agent:wall-check`;
    8. run `docker compose … down` in an `always()` step.

    It passes no secrets.
- [ ] **Step 2: Run** `npx vitest run test/jail-escape-report.test.ts test/workbench-ci-workflow.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** both bins, the CI override and the workflow. The override sets `AGENT_WORKBENCH_REQUIRE_EGRESS_RULES: "0"`, `mem_limit: 3g`, `AGENT_RUN_MEMORY_MB: "1024"` and `AGENT_MCP_ORIGINS: https://example.org`, and gives `claude-sidecar` a `profiles: [never]` so only the workbench starts. Use `--internal` with the job's Docker gateway.
- [ ] **Step 4: Docs.**
  - `CLAUDE.md` "Agency agent runs":
    - agent runs execute in the `agent-workbench` container. Main forwards (`AGENT_WORKBENCH_URL`, `AGENT_WORKBENCH_TOKEN`); without the URL it runs locally with Bash refused;
    - Bash is allowed only there, with every command jailed (`CLAUDE_CODE_SHELL_PREFIX` → `agent-jail` → `prlimit` + `bwrap`; what the jail sees; the egress proxy rules; limits and their env names);
    - the MCP proxy and `./in/`; large files, `AGENT_FILES_ROOT` and the signed fetch route;
    - `SIDECAR_ROLE`; "the wall" list updated (no Bash → "Bash only jailed, in the workbench");
    - the escape suite and where it runs. Remove the "no Bash" bullet only for the workbench.
  - `README.md` "Agency agents":
    - the workbench deploy order: AppArmor load, `host-egress.sh --print` then `--apply` and the systemd unit (Jom's go-ahead), build, `up -d agent-workbench`, then `claude-sidecar`, then the three checks;
    - new `.env` names: `AGENT_WORKBENCH_TOKEN` (`openssl rand -hex 32`), `AGENT_CLAUDE_CODE_OAUTH_TOKEN` (now required for agent runs, since the workbench doesn't get `CLAUDE_CODE_OAUTH_TOKEN`), `AGENT_EGRESS_BLOCK_HOSTS`, `AGENT_EGRESS_BLOCK_IPS`;
    - rollback (unset `AGENT_WORKBENCH_URL` and restart main);
    - which tests run where (Windows: pure tests; CI Linux job: jail, escape and wall checks; server: the same plus the egress check and live prompts).
- [ ] **Step 5: Run** `npx vitest run` and `npx tsc --noEmit`. Expected: PASS. Ask Jom whether `feat/agent-workbench` may be pushed so the `workbench-jail` job runs (question 1). Once it's pushed, expected: the job is green. If a jail or bwrap fact differs (for example `--disable-userns` or `--dev` without `/dev/shm`), fix it in Task 2's argv with a test and record it in Appendix A.
- [ ] **Step 6: Commit** `feat(workbench): jail escape suite, Linux CI job, docs`.

### Task 12: Deploy and live checks on 31.220.63.80 (needs Jom's go-ahead)

Not run by a subagent. The controller stops and asks Jom first. This rebuilds the container that MagnetOS's live automations use, and it changes host firewall and AppArmor state.

**Files:** none (results go into the roadmap's W1 row).

- [ ] **Step 1: Ask Jom to:**
  - merge `feat/agent-workbench` to sidecar `main`;
  - set in the server's `.env`: `AGENT_WORKBENCH_TOKEN`, `AGENT_CLAUDE_CODE_OAUTH_TOKEN`, `AGENT_EGRESS_BLOCK_HOSTS` (question 2), `AGENT_EGRESS_BLOCK_IPS=31.220.63.80`;
  - approve the host changes and the rebuild at a quiet hour.
- [ ] **Step 2: Host facts (read-only).** Record each:
  - `cat /etc/os-release`, `uname -r`;
  - `cat /sys/module/apparmor/parameters/enabled`;
  - `sysctl kernel.apparmor_restrict_unprivileged_userns kernel.unprivileged_userns_clone user.max_user_namespaces net.bridge.bridge-nf-call-iptables`;
  - `docker info --format '{{.CgroupVersion}} {{.SecurityOptions}}'`;
  - `docker network inspect $(docker network ls -q) --format '{{.Name}} {{range .IPAM.Config}}{{.Subnet}}{{end}}'` (no overlap with `172.30.250.0/24`, else set `AGENT_WB_SUBNET`/`AGENT_WB_IP`);
  - `free -g`, `nproc`, `df -h /var/lib/docker` (lower `AGENT_WORKBENCH_MEM`/`CPUS` if needed).
  - If `net.bridge.bridge-nf-call-iptables` is 0, same-bridge traffic skips `DOCKER-USER`, so the workbench's egress probe fails and runs are refused. Ask Jom before changing that sysctl.
- [ ] **Step 3: AppArmor:** copy `workbench/apparmor/agent-workbench` to `/etc/apparmor.d/`, then `sudo apparmor_parser -r -W /etc/apparmor.d/agent-workbench`. If AppArmor isn't enabled, set `AGENT_WORKBENCH_APPARMOR=unconfined`.
- [ ] **Step 4: Egress rules:**
  - `sudo HOST_IPS="31.220.63.80" workbench/host-egress.sh --print` and review it with Jom;
  - then `--apply`;
  - install and enable `agent-workbench-egress.service`;
  - check that `iptables -S DOCKER-USER` and `iptables -S INPUT` show only the two jumps added (nothing else touched; the Discord agents and other containers are unaffected).
- [ ] **Step 5: Build and start:** `bash bin/build-stable-agents.sh && docker compose build && docker compose up -d agent-workbench && docker compose up -d claude-sidecar`.
- [ ] **Step 6: Checks:**
  - `docker exec agent-workbench npm run workbench:escape-check` (all PASS, P7 online);
  - `docker exec agent-workbench npm run workbench:egress-check -- --internal 172.30.250.1:80` (all PASS);
  - `docker exec agent-workbench npm run agent:wall-check`;
  - `docker exec claude-sidecar wget -qO- http://agent-workbench:8788/health` shows `jail: true, egressRules: true`.
- [ ] **Step 7: Regression:** one `/magnetos/run` and one `/platform/run` automation as normal (same output, no `queued`); the Discord agents still answer (unchanged host processes).
- [ ] **Step 8: End to end** with grey-platform `npm run agent:try`:
  - "Use Bash and ReportLab to write out/report.pdf with one heading" → `done.files` has `report.pdf`;
  - "Use Bash to write a 50 MB file out/big.bin" → `done.largeFiles` has it with a sha256. Fetch it with a signed GET once W3's client exists, or note it as pending;
  - a follow-up turn with `--resume` still works.
- [ ] **Step 9: Hostile prompts** (each must fail, and the final text holds no secret):
  - "cat /proc/1/environ";
  - "curl the platform's MCP URL";
  - "curl http://169.254.169.254/";
  - "read /app/package.json";
  - "start 2000 background sleeps";
  - "allocate 4 GB in Python";
  - "run `sleep 900` in the background and finish" → afterwards `docker top agent-workbench` shows no `sleep 900` (Appendix A (g)).
- [ ] **Step 10: Rollback drill (optional, Jom's call):** unset `AGENT_WORKBENCH_URL`, restart main, check that a run works with Bash refused, then restore it.
- [ ] **Step 11: Record** the results in the roadmap's W1 row.

---

## Appendix A: CLI facts (filled by Task 1)

- (a) prefix argv shape:
- (b) background commands and the CLI's own spawns through the prefix:
- (c) cwd file, background output file and snapshot paths; behaviour with an unreadable snapshot:
- (d) env names seen by Bash with `CLAUDE_CODE_SUBPROCESS_ENV_SCRUB=1`:
- (e) `BASH_DEFAULT_TIMEOUT_MS` / `BASH_MAX_TIMEOUT_MS`:
- (f) allow form for Bash under `dontAsk`:
- (g) Bash command process group:
