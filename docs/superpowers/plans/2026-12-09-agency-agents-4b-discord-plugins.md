# Agency agents 4b: one skill library for the Discord agents (Content first) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Magnet's Discord Content agent uses the same Content skills as the platform's Content agent, installed as a standard Claude Code plugin, without changing how the team talks to it in Discord.

**Architecture:** The platform skill library (`platform-agents/` in the sidecar repo) stays the one source. A build script packages it, unchanged, as a local Claude Code plugin marketplace (`agency-agents`), one plugin per agent (`content`, later `seo` and `ads`). A second, Discord-only plugin (`discord-bridge`) holds a small MCP server that answers the platform's tool names (`get_client`, `list_past_work`, …) from Bryce's `~/clients` folders and the existing `google_data.py` script. The marketplace is copied to the agent server and installed into the Content agent's folder only. The platform side (sidecar runner, stable channel, `/api/agent-mcp`) does not change.

**Tech Stack:** TypeScript (Node 22 on the agent server, `/usr/bin/node` v22.23.1), `@modelcontextprotocol/sdk` ^1.32.2, `zod` ^4.6.7, `esbuild` (bundle), vitest 2, bash, Claude Code 2.1.340 plugins (`claude plugin marketplace add`, `claude plugin install --scope project`).

**Spec:** No separate spec. Decisions below are Jom's (2026-12-09, this session) plus the agency agents roadmap `docs/superpowers/plans/2026-12-08-agency-agents-roadmap.md` and Plan 4 `docs/superpowers/plans/2026-12-09-agency-agents-4-skill-library.md` (in the `agency-agents-runner` worktree, merged to staging).

**Repos:** code goes in the sidecar repo (`D:/Magnet Marketing/magnetos/claude-sidecar-qa`, branch `main`, local only), on a new branch `feat/discord-plugins` in its own worktree. This plan file and the roadmap edit live in grey-platform.

## Decisions (Jom, 2026-12-09)

1. **One library.** The skills are written once, in `platform-agents/`. No second copy to keep in sync, no drift check. Discord gets them by installing a build of that folder.
2. **Discord access stays separate and unchanged.** Same tmux sessions, same `--channels plugin:discord@claude-plugins-official` launch, same `~/shared/skills`, same MCP servers, same cron jobs, same Sonic.
3. **Bryce's client brain (`~/clients`) is Discord-only.** The platform never reads it, copies it or imports it. The bridge reads it only on the agent server, for Discord agents.
4. **Same skills and tool names on both sides.** The bridge's tools carry the platform's tool names and input fields, so a skill reads the same everywhere.
5. **Opt-in first (Jom, 2026-12-09).** The new skills run only when a team member asks for one by name; the Content agent otherwise works exactly as before. A skill becomes the default for its job only after it proves better in the trial.
6. **Start with the Content agent, one agent at a time.** SEO and Ads follow in a later plan once Content has run cleanly in Discord.
7. **Backup first.** Done: `D:/Magnet Marketing/backups/agent-server-2026-12-09/` (see its `RESTORE.md`).

## White label

Doesn't apply to agencies: this is Magnet's internal Discord setup on Magnet's own agent server. Nothing here reaches the platform, an agency, a client or a portal. The skills shipped are the platform's own, which already follow the grey-label rules (no Magnet branding, draft-only, no client names). The bridge plugin and its proposals folder stay on the agent server.

## Global Constraints

- The agent server is `ssh mm_claude_server` (user rdpuser). Every step on it before Task 5 is read-only. Task 5 changes it only after Jom says go in chat.
- Never touch: other agents' folders and settings (`mm_claude_agents`, `seo-agent`, `ads-agent`, `ops-agent`, `personal`), `~/shared/skills`, `~/.claude/skills`, the crontab, `start-agents.sh`, `start-bots.sh`, `watchdog.sh`, any Sonic file, `~/.claude.json`.
- Never write into `~/clients`. The bridge only reads it. Proposals go to `~/agent-proposals/<slug>/proposals.jsonl`.
- The bridge never returns credentials. It reads only `INDEX.md` and `_CLIENT.md` (never `*.env`, `secrets/`, `security/`, `wp-credentials.json`), returns only allowlisted `_CLIENT.md` sections, and drops any line matching `/(password|passwd|\bpw\b|api[ _-]?key|token|secret|\bpin\b)/i`.
- Never print real client names in tests, fixtures, commits or chat. Fixtures use invented clients (`acme-plumbing`, `bolt-roofing`).
- Never copy Sonic files off the server or into the repo.
- Skills are copied byte-for-byte from `platform-agents/`. The build never edits a SKILL.md.
- Plugin build output is scanned with `platform-agents/scan/scan.ts` and must pass (deny-list), as `bin/build-stable-agents.sh` does.
- Marketplace name `agency-agents`; plugin names `content` and `discord-bridge`; MCP server key `agency-agents` (same as `AGENT_MCP_SERVER` in `src/agent/sandbox.ts`).
- On the server: marketplace folder `/home/rdpuser/agent-plugins`, proposals folder `/home/rdpuser/agent-proposals`. `.mcp.json` runs `node` from PATH (on the server the agent shell resolves it to `/usr/bin/node` v22.23.1), so the same build also runs locally.
- Commits: lowercase prefixes (`feat(discord):`, `docs:`), trailer `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`. Stage specific files. No push without Jom's approval.

## Review Focus

1. **A `_CLIENT.md` with a password or key inside an allowed section** (for example a login pasted under Notes or Basics): `get_client` must drop that line. The test is in Task 1 (`drops credential lines inside allowed sections`).
2. **A path-like or unknown slug** (`../shared`, `acme-plumbing/../../`, `ACME`, a slug with no folder): it must be refused without reading anything. The test is in Task 1 (`refuses slugs outside the clients folder`).
3. **A client with no domain, or a domain `google_data.py` can't find**: `get_client_analytics` and `get_rankings` must answer `not_connected` with the script's reason, never zeros and never a crash. The test is in Task 2 (`reports not_connected when the script finds no property`).
4. **A 15,000-line `memory/LOG.md`**: `list_past_work` must stay small (the last 40 dated entries, titles only, at most 8 KB). The test is in Task 1 (`caps past work from a very long log`).
5. **The platform's tools change later** (a field is added or renamed): the bridge must fail a test, not drift silently. The test is in Task 2 (`matches the platform tool names and inputs`).

---

### Task 1: Bridge: read the client registry and client files

**Files:**
- Create: `discord-bridge/package.json`, `discord-bridge/tsconfig.json`, `discord-bridge/vitest.config.ts` (copy the shape of `vault-bridge/`; dependencies `@modelcontextprotocol/sdk` ^1.32.2 and `zod` ^4.6.7, devDependencies `esbuild` ^0.25, `typescript`, `vitest` ^2.1.0, `@types/node` ^22)
- Create: `discord-bridge/src/clients.ts`
- Create: `discord-bridge/test/fixtures/clients/INDEX.md`, `discord-bridge/test/fixtures/clients/acme-plumbing/_CLIENT.md`, `discord-bridge/test/fixtures/clients/acme-plumbing/memory/LOG.md`, `discord-bridge/test/fixtures/clients/bolt-roofing/_CLIENT.md`
- Test: `discord-bridge/test/clients.test.ts`

**Interfaces:**
- Produces:
  - `type ClientRow = { id: string; name: string; status: string; website: string | null; services: string[] }`
  - `listClients(clientsDir: string): Promise<ClientRow[]>`
  - `resolveClientDir(clientsDir: string, slug: string): Promise<string | null>`. It returns the real path only when `slug` matches `^[a-z0-9][a-z0-9-]{0,62}$` and the folder exists directly under `clientsDir`; otherwise `null`.
  - `readClient(clientsDir: string, slug: string): Promise<ClientView | null>`, where `ClientView = { client: ClientRow; brain: Partial<Record<BrainKey, string>>; contextText: string; missing: BrainKey[] }`
  - `type BrainKey = 'businessSnapshot' | 'services' | 'serviceAreas' | 'voiceTone' | 'writingSamples' | 'audience' | 'offers' | 'differentiators' | 'targetKeywords' | 'priorityPages' | 'dosDonts'`. These are the content `brainSections` in `platform-agents/content/AGENT.md`.
  - `listPastWork(clientsDir: string, slug: string): Promise<{ entries: { date: string; title: string }[] } | null>`

Facts from the server (2026-12-09) that the code must handle:
- `INDEX.md` is a markdown table with the header `| Slug | Name | Status | Domain | Services | Client Sheet | Package |`. Find columns by header name, not position.
- Status values: active, cancelled, hosting, demo, onboarding, paused, webbuild, white-label build, domainlost, movedoff, internal.
- `_CLIENT.md` sections are `## ` headings.
- `memory/LOG.md` entries are `## YYYY-MM-DD …` or `### YYYY-MM-DD …` headings, sometimes `## YYYY-MM-DD | title`.

- [ ] **Step 1: Write the fixtures and failing tests**

Fixtures:
- `INDEX.md`: 4 rows, using the real header.
  - `acme-plumbing`: active, `acmeplumbing.example`, services `seo, social`.
  - `bolt-roofing`: paused, no domain.
  - `gone-co`: cancelled.
  - `old-demo`: demo.
- `acme-plumbing/_CLIENT.md` has these sections:
  - `## Basics`
  - `## Services They Provide (their services to their customers)`
  - `## Services We Provide`
  - `## Service Area`
  - `## Voice & Tone`
  - `## Do / Don't`
  - `## Reviews & Trust`
  - `## Notes`
  - `## Hosting & Tech`, containing `WP admin password: hunter2`
  - `## GHL`
  - `## Billing`

  It also has one line `Login token: abc123` under `## Basics`.
- `acme-plumbing/memory/LOG.md`: 50 dated `## 2026-MM-DD | Entry N` headings with body text, plus one undated `## Overview` heading.

```ts
// discord-bridge/test/clients.test.ts
const dir = path.join(__dirname, 'fixtures/clients')

test('lists clients that are not cancelled, demo, domainlost or movedoff', async () => {
  const rows = await listClients(dir)
  expect(rows.map((r) => r.id)).toEqual(['acme-plumbing', 'bolt-roofing'])
  expect(rows[0]).toEqual({ id: 'acme-plumbing', name: 'Acme Plumbing', status: 'active', website: 'acmeplumbing.example', services: ['seo', 'social'] })
  expect(rows[1].website).toBeNull()
})

test('refuses slugs outside the clients folder', async () => {
  for (const bad of ['../shared', 'acme-plumbing/../../x', 'ACME', '', 'nope', '.hidden', 'a'.repeat(70)]) {
    expect(await resolveClientDir(dir, bad)).toBeNull()
    expect(await readClient(dir, bad)).toBeNull()
  }
})

test('maps allowlisted sections to brain keys', async () => {
  const v = await readClient(dir, 'acme-plumbing')
  expect(Object.keys(v!.brain).sort()).toEqual(['businessSnapshot', 'differentiators', 'dosDonts', 'serviceAreas', 'services', 'voiceTone'])
  expect(v!.missing).toEqual(['writingSamples', 'audience', 'offers', 'targetKeywords', 'priorityPages'])
})

test('never returns agency-scope, hosting, GHL, billing or notes sections', async () => {
  const v = await readClient(dir, 'acme-plumbing')
  const all = JSON.stringify(v)
  for (const s of ['Services We Provide', 'Hosting', 'GHL', 'Billing', 'Notes']) expect(all).not.toContain(s)
})

test('drops credential lines inside allowed sections', async () => {
  const all = JSON.stringify(await readClient(dir, 'acme-plumbing'))
  expect(all).not.toMatch(/hunter2|abc123|token/i)
})

test('caps past work from a very long log', async () => {
  const w = await listPastWork(dir, 'acme-plumbing')
  expect(w!.entries).toHaveLength(40)
  expect(w!.entries[0]).toEqual({ date: '2026-12-31', title: 'Entry 50' }) // newest first
  expect(JSON.stringify(w).length).toBeLessThanOrEqual(8192)
})
```

Put the 50 log dates in increasing order, ending at `2026-12-31` for Entry 50.

- [ ] **Step 2: Run the tests and see them fail**

Run: `cd discord-bridge && npm install && npx vitest run test/clients.test.ts`
Expected: FAIL. The functions are not defined.

- [ ] **Step 3: Implement `discord-bridge/src/clients.ts`**

Excluded statuses: `cancelled`, `canceled`, `demo`, `domainlost`, `movedoff`, `internal`. Normalise status by lower-casing and removing spaces.

Heading match: normalise each heading by lower-casing it, deleting apostrophes, turning every other non-letter into a space, collapsing spaces and trimming (`Do / Don't` → `do dont`, `Voice & Tone` → `voice tone`). Map by first match:

| Normalised heading starts with | Brain key |
|---|---|
| `basics`, `snapshot`, `business snapshot` | `businessSnapshot` |
| `services they provide`, `services` (exactly) | `services` |
| `service area` | `serviceAreas` |
| `voice` | `voiceTone` |
| `writing samples` | `writingSamples` |
| `audience`, `ideal customer` | `audience` |
| `offers`, `promotions` | `offers` |
| `reviews`, `trust signals`, `differentiators`, `proof` | `differentiators` |
| `target keywords`, `keywords` | `targetKeywords` |
| `priority pages` | `priorityPages` |
| `do dont`, `dos and donts` | `dosDonts` |

Any other heading is skipped, including `services we provide…`, hosting, GHL, billing, notes, drive, MagnetOS and client sheet.

- Drop credential lines with the regex in Global Constraints.
- Cap each section at 4,000 characters.
- `contextText` is the kept sections joined as `## <original heading>\n<text>`.
- Read files with `fs.readFile` only after `resolveClientDir` passes.

- [ ] **Step 4: Run the tests and see them pass**

Run: `cd discord-bridge && npx vitest run test/clients.test.ts && npx tsc --noEmit -p .`
Expected: 6 passed, no type errors.

- [ ] **Step 5: Commit**

```bash
git add discord-bridge/package.json discord-bridge/package-lock.json discord-bridge/tsconfig.json discord-bridge/vitest.config.ts discord-bridge/src/clients.ts discord-bridge/test
git commit -m "feat(discord): bridge reads the client registry and client files"
```

---

### Task 2: Bridge: MCP server with the platform's tool names

**Files:**
- Create: `discord-bridge/src/google-data.ts`, `discord-bridge/src/proposals.ts`, `discord-bridge/src/server.ts`, `discord-bridge/src/index.ts`
- Modify: `bin/agent-eval-mcp-stub.ts`, to export `WINDOWS` (today it is a local `const`)
- Test: `discord-bridge/test/server.test.ts`, `test/discord-bridge-parity.test.ts` (root, so it can import the stub)

**Interfaces:**
- Consumes: Task 1's `listClients`, `readClient`, `listPastWork`, `resolveClientDir`.
- Produces:
  - `type BridgeConfig = { clientsDir: string; proposalsDir: string; googleData: { python: string; script: string } ; agentName: string }`
  - `buildBridge(cfg: BridgeConfig, run?: RunScript): McpServer`. Here `RunScript = (args: string[]) => Promise<{ stdout: string; code: number }>` and is injectable for tests.
  - `configFromEnv(env: NodeJS.ProcessEnv): BridgeConfig` has these defaults:
    - `clientsDir` = `$HOME/clients`
    - `proposalsDir` = `$HOME/agent-proposals`
    - python = `/usr/bin/python3`
    - script = `$HOME/shared/bin/google_data.py`
    - `agentName` = basename of `process.cwd()`
    - Env overrides: `CLIENTS_DIR`, `PROPOSALS_DIR`, `GOOGLE_DATA_PYTHON`, `GOOGLE_DATA_SCRIPT`.
  - `discord-bridge/src/index.ts` connects `buildBridge(configFromEnv(process.env))` to a `StdioServerTransport`.

Tools, with the same names and input fields as `buildStub` in `bin/agent-eval-mcp-stub.ts`. `clientAccountId` is the slug.

| Tool | Answer |
|---|---|
| `list_clients` | `{ clients: ClientRow[] }` |
| `get_client` | `ClientView` plus `playbook: null`, or the refusal below |
| `get_client_analytics` | `{ window, ga4: { status: 'ok', text } \| { status: 'not_connected', reason }, gsc: same }` |
| `get_rankings` | `{ mapGrid: { status: 'not_connected', reason: 'Map rank grids are not available in Discord.' }, gsc: same shape as above }` |
| `list_tasks` | `{ status: 'not_connected', reason: 'The task board is not available in Discord.' }` |
| `list_past_work` | `listPastWork` result plus `deliverables`: the titles from this client's `proposals.jsonl` where `tool` is `propose_deliverable` |
| `propose_deliverable`, `propose_brain_update`, `propose_task` | Append `{ at: ISO time, agent: agentName, tool, args }` as one line to `<proposalsDir>/<slug>/proposals.jsonl`, then answer `{ ok: true, savedTo, note: 'Saved as a suggestion only. Nothing was changed. Tell the team in Discord.' }` |

- Refusal for an unknown slug: the text `Unknown client "<slug>". Call list_clients for the slugs.` with `isError: true`.
- Script calls (no shell, `execFile`, 60 s timeout, 1 MB max output):
  - `gsc <domain> <days>`
  - `ga4 <domain> <days>`
  - Days: `7d` → 7, `30d` → 30, `mtd` → today's day of the month. `get_rankings` uses 28 days.
- A client with no domain, or a domain failing `^[a-z0-9.-]+\.[a-z]{2,}$`, gets `not_connected` with the reason `No domain in INDEX.md.`
- Output starting `No GSC property found` or `No GA4 property` becomes `not_connected` with that line as the reason.
- A non-zero exit becomes `not_connected` with reason `Google data script failed.`. Never pass on stderr.
- Proposal arguments over 200,000 characters are refused.

- [ ] **Step 1: Write the failing tests**

```ts
// test/discord-bridge-parity.test.ts
test('matches the platform tool names and inputs', async () => {
  const names = async (server: McpServer) => { /* connect an in-memory Client (InMemoryTransport.createLinkedPair), listTools, map to { name, inputKeys: Object.keys(inputSchema.properties ?? {}).sort() }, sort by name */ }
  expect(await names(buildBridge(fixtureCfg))).toEqual(await names(buildStub(fixtureCase, tmpOut, [])))
})
```

```ts
// discord-bridge/test/server.test.ts  (in-memory client; the fixtures from Task 1; tmp proposalsDir)
test('get_client returns the fixture view and refuses an unknown slug')
test('reports not_connected when the script finds no property')       // run stub prints 'No GSC property found for acmeplumbing.example (needs …)'
test('reports not_connected without a domain and never calls the script') // bolt-roofing; run spy not called
test('passes the domain and days as separate arguments')              // run spy called with ['gsc', 'acmeplumbing.example', '30'] for window 30d
test('a failing script gives not_connected without stderr')            // run returns code 1
test('proposals append one line and change nothing in clients')       // propose_brain_update twice → 2 lines; fixture _CLIENT.md bytes unchanged
test('list_past_work includes proposed deliverable titles')
test('refuses a proposal body over 200000 characters')
```

The parity test is the one place both servers are compared. The bridge test checks each answer's content, with the values in the table above.

- [ ] **Step 2: Run the tests and see them fail**

Run: `cd discord-bridge && npx vitest run test/server.test.ts`, then from the repo root `npx vitest run test/discord-bridge-parity.test.ts`
Expected: FAIL. `buildBridge` is not defined.

- [ ] **Step 3: Implement `google-data.ts`, `proposals.ts`, `server.ts`, `index.ts`, and export `WINDOWS` from the stub**

Use `McpServer.tool(name, description, shape, handler)` like the stub. Copy each tool description from the stub, so a skill reads the same help text on both sides.

- [ ] **Step 4: Run all tests and see them pass**

Run: `cd discord-bridge && npx vitest run && npx tsc --noEmit -p .`, then from the root `npx vitest run test/discord-bridge-parity.test.ts test/agent-eval.test.ts`
Expected: all pass. The eval tests prove the `WINDOWS` export broke nothing.

- [ ] **Step 5: Commit**

```bash
git add discord-bridge/src discord-bridge/test/server.test.ts test/discord-bridge-parity.test.ts bin/agent-eval-mcp-stub.ts
git commit -m "feat(discord): bridge MCP server answers the platform tool names"
```

---

### Task 3: Build the plugin marketplace

**Files:**
- Create: `bin/build-discord-plugins.ts` (assembles the marketplace from an exported `platform-agents` folder)
- Create: `bin/build-discord-plugins.sh` (export a ref, drop drafts unless told, scan, bundle the bridge, assemble, scan again)
- Modify: `.gitignore` (add `build/discord-plugins/`, `discord-bridge/dist/`)
- Modify: `package.json` (script `"agents:discord-plugins": "bash bin/build-discord-plugins.sh"`)
- Test: `test/discord-plugins-build.test.ts`

**Interfaces:**
- Consumes: the `discord-bridge` bundle from `npx esbuild discord-bridge/src/index.ts --bundle --platform=node --target=node22 --format=esm --outfile=discord-bridge/dist/bridge.mjs`. The `.sh` runs this.
- Produces: `assembleMarketplace(o: { from: string; out: string; agents: string[]; version: string; bridgeBundle: string }): Promise<void>`. It writes:

```
<out>/.claude-plugin/marketplace.json
  { "name": "agency-agents", "owner": { "name": "Agency team" },
    "plugins": [ { "name": "content", "source": "./plugins/content", "version": "<version>", "description": "Content specialist skills" },
                 { "name": "discord-bridge", "source": "./plugins/discord-bridge", "version": "<version>", "description": "Client tools for the Discord agents" } ] }
<out>/plugins/content/.claude-plugin/plugin.json   { "name": "content", "version": "<version>", "description": "Content specialist skills" }
<out>/plugins/content/skills/<skill>/…             byte copy of <from>/content/.claude/skills/<skill>/
<out>/plugins/content/skills/client-voice-rules/…  byte copy of <from>/shared/client-voice-rules/ (every name in AGENT.md sharedSkills)
<out>/plugins/discord-bridge/.claude-plugin/plugin.json
<out>/plugins/discord-bridge/bridge.mjs             the bundle
<out>/plugins/discord-bridge/.mcp.json              { "mcpServers": { "agency-agents": { "command": "node", "args": ["${CLAUDE_PLUGIN_ROOT}/bridge.mjs"] } } }
<out>/BUILD.json                                     { "ref": "<ref>", "commit": "<sha>", "includeDrafts": <bool>, "builtAt": "<ISO>" }
```

- The description for SEO is `SEO specialist skills` and for Ads `Ads specialist skills`. Only `content` is built in this plan; `agents` lets a later plan add the others.
- Version is `0.1.<git rev-list --count <ref>>`, so it always goes up.
- `bin/build-discord-plugins.sh <ref> [--include-drafts] [--agents content]` runs these steps:
  1. `git archive <ref> platform-agents` into a temp folder.
  2. Without `--include-drafts`, `npx tsx platform-agents/scan/skills.ts --drop-drafts <tmp>`.
  3. `scan.ts <tmp>` and `skills.ts <tmp>`.
  4. Bundle the bridge.
  5. `npx tsx bin/build-discord-plugins.ts …` to `build/discord-plugins`.
  6. `scan.ts build/discord-plugins/plugins/content`.

  `set -euo pipefail`. It refuses an out folder of `""`, `/`, `.` or `..`, like `build-stable-agents.sh`.

- [ ] **Step 1: Write the failing test**

```ts
// test/discord-plugins-build.test.ts (uses a tmp copy of platform-agents/ as `from`, and a 1-line fake bundle)
test('copies every content skill and the shared skill byte for byte')    // compare file lists + sha256 of each file
test('writes marketplace and plugin manifests with the given version')
test('points the bridge MCP server at the bundled file under the plugin root')  // .mcp.json args[0] === '${CLAUDE_PLUGIN_ROOT}/bridge.mjs', key 'agency-agents'
test('leaves out agents that were not asked for')                         // no plugins/seo, plugins/ads
test('fails when an AGENT.md shared skill is missing')                    // remove shared/client-voice-rules from the tmp copy → rejects
```

- [ ] **Step 2: Run the test and see it fail**

Run: `npx vitest run test/discord-plugins-build.test.ts`
Expected: FAIL. `assembleMarketplace` is not defined.

- [ ] **Step 3: Implement `bin/build-discord-plugins.ts`, `bin/build-discord-plugins.sh` and the `.gitignore` and `package.json` lines**

- [ ] **Step 4: Run the tests and a real build**

Run: `npx vitest run test/discord-plugins-build.test.ts`, then `bash bin/build-discord-plugins.sh HEAD --include-drafts`
Expected:
- The tests pass.
- The build prints the scan pass for the content plugin.
- `build/discord-plugins/plugins/content/skills` holds 11 folders: 10 content skills plus `client-voice-rules`.

- [ ] **Step 5: Validate the marketplace with Claude Code**

Run: `claude plugin validate build/discord-plugins`. If this CLI has no `validate`, use `claude plugin marketplace add ./build/discord-plugins --scope local` in a temp folder, then `claude plugin details content@agency-agents`.
Expected: no errors; 11 skills listed for `content`.

- [ ] **Step 6: Commit**

```bash
git add bin/build-discord-plugins.ts bin/build-discord-plugins.sh test/discord-plugins-build.test.ts .gitignore package.json
git commit -m "feat(discord): build the skill library as a Claude Code plugin marketplace"
```

---

### Task 4: Local end-to-end run with invented clients

Proves the skills, the bridge and the plugin wiring work together in a real `claude -p`, before anything touches the server.

**Files:**
- Create: `bin/discord-plugins-smoke.sh`
- Create: `discord-bridge/README.md`: what the bridge is, the env defaults, how to build, install and roll back. Keep it under 60 lines.

**Interfaces:**
- Consumes: Task 3's `build/discord-plugins`, and Task 1's fixtures as `CLIENTS_DIR`.

- [ ] **Step 1: Write `bin/discord-plugins-smoke.sh`**

The script:
1. Makes a temp folder with a CLAUDE.md that says only "Use the content: skills. Write files to ./out/."
2. Sets `CLIENTS_DIR` to the Task 1 fixtures and `PROPOSALS_DIR` to a temp folder. It stubs google_data with a script that prints `No GSC property found for x`.
3. Runs `claude -p "Write a short blog post for acme-plumbing about water heater repair using /content:content-generator" --plugin-dir build/discord-plugins/plugins/content --plugin-dir build/discord-plugins/plugins/discord-bridge --permission-mode dontAsk --allowedTools "Read(./**)" "Write(./out/**)" "Skill" "mcp__plugin_discord-bridge_agency-agents" --max-turns 30 --output-format stream-json --verbose`. It strips the `CLAUDECODE` and `CLAUDE_CODE_*` env vars, as `bin/agent-eval.ts` does.
4. Checks three things:
   - the stream shows calls to `get_client` and `list_past_work`;
   - `out/` holds one `blog-*.md`;
   - `PROPOSALS_DIR/acme-plumbing/proposals.jsonl` has one `propose_deliverable` line.

   It prints `SMOKE PASS` or the first failed check. The bridge takes these from Task 2's env overrides.

- [ ] **Step 2: Run it**

Run: `bash bin/discord-plugins-smoke.sh`
Expected: `SMOKE PASS`.

If the MCP tool prefix differs from `mcp__plugin_discord-bridge_agency-agents`, read the real prefix from the stream's `init` event. Then fix it in the script and in Task 5's CLAUDE.md block.

- [ ] **Step 3: Commit**

```bash
git add bin/discord-plugins-smoke.sh discord-bridge/README.md
git commit -m "test(discord): end-to-end smoke run of the content plugin with the bridge"
```

---

### Task 5: Install on the Discord Content agent (needs Jom's go-ahead)

**Stop before Step 2 and ask Jom in chat:** "Ready to install the content plugin on the Discord Content agent and restart its session. Go?" Do nothing on the server until he says yes.

**Files (on the server only):**
- Create: `/home/rdpuser/agent-plugins/` (the marketplace) and `/home/rdpuser/agent-proposals/`
- Modify: `/home/rdpuser/content-agent/.claude/settings.json` (`claude plugin marketplace add --scope project` adds `agency-agents` to `extraKnownMarketplaces`, `claude plugin install --scope project` adds to `enabledPlugins`; nothing else)
- Modify: `/home/rdpuser/content-agent/CLAUDE.md` (append one block)
- Backup first: `content-agent/.claude/settings.json.bak-20261209-plugins`, `content-agent/CLAUDE.md.bak-20261209-plugins`

- [ ] **Step 1: Build the release bundle**

Run: `bash bin/build-discord-plugins.sh HEAD --include-drafts`. The content skills are still `status: draft`; the Discord trial is how the team reviews them (Task 6).
Expected: the scan passes. Note `BUILD.json`'s commit.

- [ ] **Step 2: Copy the marketplace to the server**

`tar czf - -C build/discord-plugins . | ssh mm_claude_server 'set -e; rm -rf ~/agent-plugins.new; mkdir -p ~/agent-plugins.new ~/agent-proposals; tar xzf - -C ~/agent-plugins.new; [ -d ~/agent-plugins ] && rm -rf ~/agent-plugins.prev && mv ~/agent-plugins ~/agent-plugins.prev; mv ~/agent-plugins.new ~/agent-plugins; cat ~/agent-plugins/BUILD.json'`

Expected: BUILD.json shows the commit from Step 1.

- [ ] **Step 3: Check the bridge runs on the server before installing**

`ssh mm_claude_server 'cd ~/content-agent && printf "%s\n" "{\"jsonrpc\":\"2.0\",\"id\":1,\"method\":\"initialize\",\"params\":{\"protocolVersion\":\"2025-06-18\",\"capabilities\":{},\"clientInfo\":{\"name\":\"check\",\"version\":\"0\"}}}" "{\"jsonrpc\":\"2.0\",\"method\":\"notifications/initialized\"}" "{\"jsonrpc\":\"2.0\",\"id\":2,\"method\":\"tools/list\"}" | timeout 10 /usr/bin/node ~/agent-plugins/plugins/discord-bridge/bridge.mjs | grep -o "\"name\":\"[a-z_]*\"" | sort -u | wc -l'`

Expected: `9`, the nine tool names. Print the count only, no client data.

Two more read-only checks (print no client data):

1. Which `node` the agent's launch environment finds. The plugin's `.mcp.json` runs plain `node` from `PATH`, not `/usr/bin/node`. First read how the watchdog starts an agent: `ssh mm_claude_server 'sed -n "/start_agent()/,/^}/p" ~/watchdog.sh'`. Then run `bash -c 'command -v node; node --version'` the same way `start_agent` launches `claude` (same tmux server, same shell, same profile or env it sources). If it starts a plain tmux session, that is:
   `ssh mm_claude_server 'tmux new-session -d -s node-check "bash -c \"command -v node; node --version\" > ~/node-check.txt 2>&1"; sleep 2; cat ~/node-check.txt; rm -f ~/node-check.txt'`
   Expected: a node path and `v22` or newer (the bundle targets node22). No path: stop, the bridge can't start under the agent.
2. That `list_clients` sees the client registry: send a `tools/call` for `list_clients` after `tools/list` in the same JSON-RPC pipe and print only the counts:

```bash
ssh mm_claude_server bash -s <<'EOF'
cd ~/content-agent
printf '%s\n' \
  '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18","capabilities":{},"clientInfo":{"name":"check","version":"0"}}}' \
  '{"jsonrpc":"2.0","method":"notifications/initialized"}' \
  '{"jsonrpc":"2.0","id":2,"method":"tools/list"}' \
  '{"jsonrpc":"2.0","id":3,"method":"tools/call","params":{"name":"list_clients","arguments":{}}}' \
| timeout 10 node ~/agent-plugins/plugins/discord-bridge/bridge.mjs \
| python3 -c '
import json, sys
for line in sys.stdin:
    try:
        m = json.loads(line)
    except ValueError:
        continue
    if m.get("id") == 2:
        print("tools", len(m["result"]["tools"]))
    if m.get("id") == 3:
        print("clients", len(json.loads(m["result"]["content"][0]["text"])["clients"]))
'
EOF
```

Expected: `tools 9` and `clients N` with N greater than 0. Never print the names. (Rehearsed locally against the fixture clients: `tools 9`, `clients 2`.)

- [ ] **Step 4: Back up the two files, add the marketplace, install for the Content agent only**

`claude plugin marketplace add` defaults to user scope, so it takes `--scope project` too.

```bash
ssh mm_claude_server 'set -e; cd ~/content-agent
cp -p .claude/settings.json .claude/settings.json.bak-20261209-plugins
cp -p CLAUDE.md CLAUDE.md.bak-20261209-plugins
claude plugin marketplace add /home/rdpuser/agent-plugins --scope project
claude plugin install content@agency-agents --scope project
claude plugin install discord-bridge@agency-agents --scope project
python3 -c "import json;d=json.load(open(\".claude/settings.json\"));print(d[\"enabledPlugins\"]);print(d[\"extraKnownMarketplaces\"])"'
```

Expected:
- `enabledPlugins` lists `discord@claude-plugins-official`, `content@agency-agents` and `discord-bridge@agency-agents`.
- `extraKnownMarketplaces` has `agency-agents` with source `{"source": "directory", "path": "/home/rdpuser/agent-plugins"}`.
- `diff <(python3 -c 'import json;d=json.load(open(".claude/settings.json.bak-20261209-plugins"));d.pop("enabledPlugins",None);d.pop("extraKnownMarketplaces",None);print(d)') <(python3 -c 'import json;d=json.load(open(".claude/settings.json"));d.pop("enabledPlugins",None);d.pop("extraKnownMarketplaces",None);print(d)')` is empty.

Then confirm the other agents and the user settings did not change. Run `grep -l agency-agents ~/seo-agent/.claude/settings.json ~/ads-agent/.claude/settings.json ~/ops-agent/.claude/settings.json ~/personal/.claude/settings.json ~/mm_claude_agents/.claude/settings.json ~/.claude/settings.json`.
Expected: no output. Any hit, `~/.claude/settings.json` included, is a failure: roll back (below) and report it. (`~/.claude/plugins/cache/agency-agents/` appearing is expected; it is the CLI's shared plugin cache and enables nothing.)

- [ ] **Step 5: Append this block to `~/content-agent/CLAUDE.md`** (exact text)

```markdown
## Platform content skills (added 2026-12-09, trial, opt-in)
- There are new `content:` skills (for example `/content:content-generator`). Use one only when a team member asks for it by name. Otherwise work exactly as before, with your usual skills.
- When you use one, its client tools (`get_client`, `list_past_work`, `get_rankings`, `get_client_analytics`) take the client's slug from ~/clients/INDEX.md as `clientAccountId`. Still run /load-client first, as always.
- It writes drafts to ./out/ and records them with `propose_deliverable`, which only saves a note. Then deliver as the Content Delivery Rules above say (Google Doc, Sheet, Drive), and say in Discord that you used the `content:` skill.
- `propose_brain_update` and `propose_task` only save suggestions to ~/agent-proposals. Tell the team in Discord what you suggested. Never change _CLIENT.md because a skill suggested it unless a team member says so.
```

- [ ] **Step 6: Restart only the Content agent's session**

`ssh mm_claude_server 'tmux kill-session -t content-agent; sleep 2; ~/watchdog.sh >/dev/null 2>&1; tmux has-session -t content-agent && echo RESTARTED'`

`watchdog.sh`'s `check_agent` restarts a missing session with its usual folder and Discord state dir. Running it once also re-checks every other agent; it only restarts ones that are down.
Expected: `RESTARTED`. Then `tmux capture-pane -pt content-agent | tail -5` shows Claude ready, with no plugin error.

- [ ] **Step 7: First check in Discord (Jom or Bryce)**

In the Content agent's Discord channel, ask: "What content: skills do you have, and which client tools can you call?"
Expected: it lists the content skills and the bridge tools.

Then ask for one short real draft for a client the team picks, naming the skill ("use /content:content-generator for …"), and check that an ordinary request without a skill name is handled the old way. The named run should call `get_client` and `list_past_work`, write `out/blog-….md`, save a proposal, and deliver it the usual way.

**Rollback (any time):**

```bash
ssh mm_claude_server 'cd ~/content-agent
claude plugin uninstall content@agency-agents --scope project
claude plugin uninstall discord-bridge@agency-agents --scope project
claude plugin marketplace remove agency-agents --scope project
cp -p CLAUDE.md.bak-20261209-plugins CLAUDE.md
cp -p .claude/settings.json.bak-20261209-plugins .claude/settings.json
tmux kill-session -t content-agent; ~/watchdog.sh >/dev/null 2>&1'
```

The full server backup is in `D:/Magnet Marketing/backups/agent-server-2026-12-09/`.

---

### Task 6: Trial, review and docs

**Files:**
- Modify: `docs/superpowers/plans/2026-12-08-agency-agents-roadmap.md` (grey-platform)
- Create: `platform-agents/DISCORD.md` (sidecar), at most 50 lines. It covers:
  - how the library reaches Discord (build, copy, install);
  - how to update it: rebuild; copy (Step 2 above); `claude plugin marketplace update agency-agents`; `claude plugin update content@agency-agents --scope project` in `~/content-agent`; restart the session;
  - rollback;
  - what never moves to the platform (`~/clients`, `~/agent-proposals`).

- [ ] **Step 1: Correct the roadmap**

Rewrite carries (b) and (c): Bryce's `~/brain-notes` and `~/clients` notes stay on the Discord side and are **not** imported into platform Brains (Jom, 2026-12-09). Add a "Plan 4b" status line: Content plugin live on Discord as a trial from commit `<sha>`. Add a next step: SEO and Ads plugins after the Content trial.

- [ ] **Step 2: Write `platform-agents/DISCORD.md`**

- [ ] **Step 3: Run the trial (about a week)**

The team uses the Content agent as usual. For each `content:` skill used, Bryce or Jom notes whether the draft was usable as-is, usable with edits, or not usable. Record each result as one line under a `## Discord trial` heading in `platform-agents/REVIEW.md` (date, skill, verdict, one-line reason; no client names).

A skill that is usable as-is or with light edits twice gets `status: reviewed` in its SKILL.md, in a sidecar commit `docs(agents): mark <skill> reviewed after the Discord trial`. This is the same review that later lets the skill reach the platform's stable channel. A skill that fails gets an issue line in `platform-agents/REVIEW.md` and is fixed in `platform-agents/`, never in the plugin copy.

- [ ] **Step 4: Commit the docs**

```bash
# sidecar
git add platform-agents/DISCORD.md && git commit -m "docs(agents): how the skill library reaches the Discord agents"
# grey-platform
git add docs/superpowers/plans/2026-12-08-agency-agents-roadmap.md docs/superpowers/plans/2026-12-09-agency-agents-4b-discord-plugins.md
git commit -m "docs(agents): plan 4b and roadmap: client brain stays on Discord"
```
