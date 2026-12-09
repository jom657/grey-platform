# Agency agents 4: skill library Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Give the SEO, Content and Ads agents a reviewed, leak-checked skill library in the sidecar repo: a scanner that blocks Magnet data in CI, a skill format with a draft/reviewed gate on the stable channel, a provenance check against Sonic's plugin that runs only on the agent server, an offline eval runner, and the first wave of ported skills.

**Architecture:** Everything lives in the sidecar repo (`jom657/magnetos-claude-sidecar`) under `platform-agents/`. The scanner and deny-list builder are TypeScript scripts in `platform-agents/scan/`, run by `npm run agents:scan` locally and by a new GitHub Actions workflow. Skills are folders under `platform-agents/<agent>/.claude/skills/<name>/` (copied into each run by Plan 3's `prepareRunFolder`), plus `platform-agents/shared/<name>/` for skills more than one agent uses, copied into the run when the agent's `AGENT.md` lists them. Ported skills land as `status: draft`; the edge channel (house agency) uses them, the stable export drops them until a person marks them `reviewed`.

**Tech Stack:** Node 22, TypeScript ESM, tsx, vitest, GitHub Actions, gitleaks (action), `@modelcontextprotocol/sdk` (dev only, for the eval stub), Claude Code CLI 2.1.x.

**Spec:** `docs/superpowers/specs/2026-12-08-agency-agents-design.md` §5.2 (skill library), §5.2.1–5.2.4, §5.8.7 (Magnet's knowledge), §6 item 8, §7 (porting effort, keyword data). Roadmap: `docs/superpowers/plans/2026-12-08-agency-agents-roadmap.md`. Plan 3 (the runner this builds on): `docs/superpowers/plans/2026-12-09-agency-agents-3-sidecar-runner.md`.

## Where this happens

- **Sidecar worktree:** `D:/Magnet Marketing/magnetos/claude-sidecar-skill-library`, new branch `feat/skill-library` cut from `feat/agent-runner` (Plan 3 is not merged to the sidecar's `main` yet; this plan needs its folder layout and `buildAgentArgs`). When Plan 3 merges, rebase or merge `main` in.
- **Platform:** only this plan file and the roadmap/rules docs change (`feat/agency-agents-runner` worktree).
- **Agent server (31.220.63.80, `ssh mm_claude_server`, user `rdpuser`):** read-only source of the skills (`~/shared/skills`, 190 entries; some are folders with `SKILL.md` and `assets/`, some are single `.md` files) and of `~/clients` (159 folders today). Two writes there, both new folders outside anything the Discord agents read: `~/brain-notes/` (Task 7–14) and a throwaway `~/provenance-check/` (Task 5, deleted after).

## Global Constraints

- **What a skill may contain (spec §5.2.1, verbatim):** "Method only: steps, checklists, templates, quality checks, examples written with made-up businesses. Never a client name, domain, login, file path on our servers, email, phone, Drive ID, Discord ID, team member name, or "Magnet". Client facts come at run time from the Brain and tools."
- **Porting process (spec §5.2.2):** copy from `~/shared/skills` (or write fresh) → remove client data, Magnet references, server paths and calls to our accounts (n8n, our HighLevel, `google_data.py`, Vaultwarden, Discord output) → replace tool calls with platform tools → write 2–3 test cases → a person reads the whole skill → (this plan: mark `reviewed`). Client knowledge found while stripping is collected for Magnet's Brains, not thrown away.
- **Scanner fails on (spec §5.2.3):** names and domains on the deny-list; email addresses; phone numbers; Google Drive/Docs IDs; `/home/`, `rdpuser`; "Magnet", "MagnetOS", "Bryce"; Discord IDs and webhook URLs; key-like strings (gitleaks rules). Test files are scanned too.
- **Deny-list (spec §5.2.3):** built from the folder names in `~/clients` on the agent server plus Magnet's client names and domains, stored in the repo as SHA-256 hashes of normalised tokens, so the list itself doesn't spread client names.
- **Provenance rule (spec §5.2.2):** a shared skill whose name or text matches a Sonic plugin skill (e.g. `gpt-image`, `frontend-design`, `humanizer`, `hero-*`) is not ported. "The comparison is done on 31.220.63.80, never by copying plugin text elsewhere." Sonic plugin files never leave that server or enter a repo.
- **Agent tools:** skills call only the platform agent tools (`list_clients`, `get_client`, `get_client_analytics`, `get_rankings`, `list_tasks`, `list_past_work`, `propose_deliverable`, `propose_brain_update`, `propose_task`) plus Read, Write, Edit, Glob, Grep, WebFetch, WebSearch, Skill. **No Bash, no scripts**: a step that ran a script becomes a tool call, a manual instruction for staff, or is dropped.
- **Keyword data (spec §7):** no paid provider (DataForSEO, SEO Utils keyword volumes) at launch. Skills that relied on volumes use Search Console queries from `get_rankings`, `WebSearch`, and say plainly that volumes aren't available.
- **Read or propose only:** a skill never tells the agent to publish, send, post, log in, or change a live site; outputs go to `out/` and `propose_deliverable`.
- **Nothing agency-facing says Magnet, MagnetOS or Sonic** (spec §6 item 8). Skill text is agency-facing.
- **Sonic's layer is not in this plan** (it needs Plan 3b's container). The Sonic first-wave list (§5.2.2) moves to Plan 3b.
- Sidecar repo rules (its `CLAUDE.md`): stage specific files, lowercase commit prefixes, trailer `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`. Never push without Jom's approval. Never read `.env` or token files on the agent server. Never print the Discord bot tokens.

## Decisions this plan makes

1. **"A person reads → commit" becomes "a person reads → mark reviewed".** Subagents can port but can't stand in for the person. Ported skills commit with `status: draft`. Edge (house agency only) uses drafts so Magnet's team tries them; `bin/build-stable-agents.sh` drops drafts from the stable export, so no other agency sees an unread skill. A reviewer flips `status: reviewed` and `reviewedBy: <initials>` in a commit. Cost if wrong: drafts reach Magnet's own chats before review (house agency only).
2. **Shared skills are copied into the run, not at image build.** `AGENT.md` front matter `sharedSkills: [name, ...]`; `prepareRunFolder` copies `platform-agents/shared/<name>/` into the run's `.claude/skills/<name>/` (copy, never a symlink, as §5.2 asks). No separate build step to forget.
3. **Test cases use made-up businesses.** §5.2.2 says test cases come from Magnet's best real outputs with the client facts moved into a test Brain; since tests are scanned, the test Brain is fictional and the real output informs only the expected points.
4. **Eval is offline.** A stub MCP server answers the nine tools from the case's fixture, so a case runs with the real `claude -p` and the real `buildAgentArgs` but no platform. Grading is manual by default; `--grade` adds an LLM check against the expected points (spec §5.2.4 allows manual first).
5. **Brain notes stay on the agent server** in `~/brain-notes/<client-folder>.md`, beside the data they came from. Entering them into Magnet's Brains on the platform (spec §5.8.7: match by name/domain, a person checks each) is a later step once Magnet's clients exist in `platform_prod`; it goes on the roadmap.
6. **Missing sources:** the spec's first-wave list names skills the server doesn't have under that name (`tech-seo-audit`; some are single files like `service-page-content-writing-deb.md`). The porter uses the closest source if one clearly matches, otherwise writes the skill fresh (`source: new`) or drops it, and records which in `platform-agents/PORTING.md`.

## White label

Applies through content, not code paths: skill text is agency-neutral and agency-facing, the scanner keeps Magnet names, client data, team names and server paths out (rule 3, "nothing agency-facing shows Magnet"), and skills reach only the platform tools, which are tenant-scoped (rules 4, 6). No accounts, senders or client email are involved (rules 1–2 don't apply). Tests (rule 8): the scanner fails on a planted client name, email and server path; draft skills never reach the stable channel other agencies use.

## Review Focus

1. **A client name split by formatting slips past the deny-list** (`**Acme** Plumbing`, `Acme-Plumbing`, `Acme's`, a line break between words, a zero-width space): the scanner normalises to a token stream across the whole file and still flags it, reporting the line of the first token. Test in Task 2.
2. **Placeholder contact details in templates block a clean skill** (`info@example.com`, `(555) 010-1234`, `https://www.example.com`): RFC 2606 example domains and 555-01xx numbers pass; anything else fails. Test in Task 1.
3. **A draft or malformed skill reaches stable** (missing front matter, `status` misspelt, invalid YAML): anything not exactly `status: reviewed` counts as draft and is dropped from the stable export. Test in Task 4.
4. **The scanner's own output leaks a name** (CI logs are wider than the repo): deny-list findings print file, line and rule, never the matched text; regex findings print the rule and a masked excerpt. Test in Task 2.
5. **A ported skill quietly needs Bash** (a ```bash block telling the agent to run `python script.py`, or a `scripts/` folder): the layout check rejects script files and fenced shell blocks that instruct running commands. Test in Task 4.

---

### Task 1: Scanner core: normaliser and regex rules

**Files:**
- Create: `platform-agents/scan/normalise.ts`, `platform-agents/scan/rules.ts`, `platform-agents/scan/scan.ts`
- Modify: `tsconfig.json` (add `"platform-agents/scan"` to `include`), `package.json` (script `"agents:scan": "tsx platform-agents/scan/scan.ts"`)
- Test: `test/agents-scan-rules.test.ts`

**Interfaces:**
- Produces:
  - `normaliseText(text: string): string` (NFKC, zero-width characters `\u200B-\u200D\u2060\uFEFF` removed).
  - `type Finding = { file: string; line: number; rule: RuleId; excerpt: string }` where `excerpt` is masked (first and last character kept, the rest `*`).
  - `type RuleId = 'deny-list' | 'email' | 'phone' | 'drive-id' | 'server-path' | 'house-name' | 'discord' | 'key'`
  - `scanText(file: string, text: string, opts: { denyHashes: Set<string>; allow: AllowEntry[] }): Finding[]`
  - `type AllowEntry = { file: string; rule: RuleId; sha256: string; reason: string }` (sha256 of the unmasked matched text; lets one known false positive through without weakening the rule).
  - `scanTree(root: string, opts): Promise<Finding[]>` walks every file under `root` (skips binaries by a NUL-byte check, follows no symlinks).
  - CLI: `npm run agents:scan [-- <root>]`, default root `platform-agents`, exit 1 when there are findings, prints `file:line rule excerpt`.

- [ ] **Step 1: Write the failing tests** (`test/agents-scan-rules.test.ts`), one `it` per rule, each a positive and a negative:
  - email: `ops@acmeplumbing.co` → `email`; `info@example.com`, `a@example.org`, `x@test.example.net` → none.
  - phone: `(512) 555-8812`, `+1 512 555 8812`, `512.555.8812`, `+44 20 7946 0958` → `phone`; `(555) 010-1234`, `555-0199` → none; `2024-12-09` and `1,234,567` → none.
  - drive-id: `https://docs.google.com/document/d/1AbC...xyz/edit`, `drive.google.com/drive/folders/1Abc...`, `?id=1AbCdEfGhIjKlMnOpQrStUvWxYz012345` → `drive-id`.
  - server-path: `/home/rdpuser/clients`, `C:\Users\rdpuser`, `rdpuser` → `server-path`; `/agent-runs/out` → none.
  - house-name: `Magnet`, `MagnetOS`, `magnet marketing`, `Bryce` (case-insensitive, word-boundary) → `house-name`; `magnetic`, `electromagnet` → none.
  - discord: `https://discord.com/api/webhooks/123/abc`, `discordapp.com/api/webhooks/...`, a bare 17–20-digit snowflake `<@123456789012345678>` → `discord`.
  - key: `sk-ant-oat01-...`, `sk-ant-api03-...`, `AKIA` + 16 caps, `ghp_` + 36, `xoxb-...`, `AIza` + 35, `-----BEGIN OPENSSH PRIVATE KEY-----` → `key`.
  - excerpt masking: the finding for `ops@acmeplumbing.co` has excerpt `o*****************o` and never contains `acmeplumbing`.
  - allow entry: an allow entry with the matched text's sha256 for that file and rule suppresses exactly that finding, not the same text in another file.
  - zero-width: `Mag\u200Bnet` → `house-name`.
- [ ] **Step 2: Run** `npx vitest run test/agents-scan-rules.test.ts`. Expected: FAIL (module missing).
- [ ] **Step 3: Implement** `normalise.ts`, `rules.ts` (one exported regex or matcher per rule; key patterns follow gitleaks' rule set for Anthropic, AWS, GitHub, Slack, Google API and private keys) and `scan.ts` (`scanText`, `scanTree`, CLI with `denyHashes` empty until Task 2 loads them).
- [ ] **Step 4: Run** the test file. Expected: PASS. Run `npx tsc --noEmit`. Expected: clean.
- [ ] **Step 5: Run** `npm run agents:scan`. Expected: exit 0 on today's skeletons (`seo|content|ads/AGENT.md`, `README.md`).
- [ ] **Step 6: Commit** `feat(agents): skill scanner rules`.

### Task 2: Deny-list: builder, hashed matching, first real build

**Files:**
- Create: `platform-agents/scan/deny-list.ts`, `platform-agents/scan/build-deny-list.ts`, `platform-agents/scan/deny-list.json`, `platform-agents/scan/allow.json` (`[]`)
- Modify: `platform-agents/scan/scan.ts` (load `deny-list.json` and `allow.json` by default), `package.json` (script `"agents:deny-list": "tsx platform-agents/scan/build-deny-list.ts"`)
- Test: `test/agents-deny-list.test.ts`

**Interfaces:**
- Produces:
  - `normaliseToken(s: string): string`: `normaliseText`, lowercase, strip a trailing `'s`, keep `[a-z0-9]` only.
  - `denyEntriesFor(name: string): string[]`: the normalised forms of one source line: the whole line joined (`Acme Plumbing & Drain` → `acmeplumbingdrain`), the line without a trailing `llc|inc|co|ltd|pllc` word, and for domain-like input the stem without TLD and `www` (`www.acme-plumbing.com` → `acmeplumbing`, `acmeplumbingcom`).
  - `hashToken(t: string): string` = hex SHA-256 of the normalised token.
  - `buildDenyList(lines: string[], o: { minLength: number; stoplist: Set<string> }): { hashes: string[]; dropped: number }`: entries shorter than `minLength` (5) or on the stoplist (generic trade words and places: `plumbing`, `roofing`, `dental`, `hvac`, `electric`, `texas`, `austin`, `services`, `test`, `demo`, `example`; kept in `deny-list.ts`) are dropped and counted, never printed.
  - `deny-list.json`: `{ "version": 1, "builtAt": "<ISO date>", "sources": ["clients-folders", "names-file"], "hashes": ["<hex>", ...] }`, hashes sorted.
  - Matching in `scanText`: tokenise the normalised file into words (split on anything outside `[a-z0-9]`, across lines), and for every window of 1 to 6 consecutive words hash the concatenation; a hit is a `deny-list` finding at the line of the window's first word.
  - CLI: `npm run agents:deny-list -- --out platform-agents/scan/deny-list.json [--merge]` reads names from stdin, one per line; prints only counts (`read N, kept K, dropped D`).

- [ ] **Step 1: Write the failing tests** (`test/agents-deny-list.test.ts`), using a test deny-list built in the test from the fictional names `Zebulon Pipeworks` and `quillfeather-roofing.com`:
  - `**Zebulon** Pipeworks`, `Zebulon-Pipeworks`, `Zebulon\nPipeworks`, `Zebulon Pipeworks's`, `Zebu\u200Blon Pipeworks`, `quillfeatherroofing`, `www.quillfeather-roofing.com/about` → one `deny-list` finding each, at the right line.
  - `Zebulon` alone and `Pipeworks` alone → none.
  - Every finding's `excerpt` is `[deny-list]` (the matched text never appears in output); the CLI's printed lines contain neither name (spawn the CLI on a temp tree, capture stdout).
  - `buildDenyList(['Acme', 'Plumbing', 'Zebulon Pipeworks'], ...)` → keeps 1, drops 2; the result object contains no plaintext.
  - Round trip: `build-deny-list.ts` fed `Zebulon Pipeworks\n` on stdin writes a JSON file whose `hashes` includes `hashToken('zebulonpipeworks')` and prints `read 1, kept 1, dropped 0`.
- [ ] **Step 2: Run** the test file. Expected: FAIL.
- [ ] **Step 3: Implement** `deny-list.ts`, `build-deny-list.ts`, and the window matching in `scan.ts`.
- [ ] **Step 4: Run** the tests. Expected: PASS.
- [ ] **Step 5: Build the real list.** From the sidecar worktree (names pass through the pipe only, nothing written in plaintext):
  ```bash
  ssh -o BatchMode=yes mm_claude_server 'ls -1 ~/clients' | npm run -s agents:deny-list -- --out platform-agents/scan/deny-list.json
  ```
  Expected: `read 159, kept K, dropped D` (K > 120). Then ask the controller for the second source: a names file Jom provides (Magnet's client display names, domains and team member first and last names) passed with `--merge`. If none is available yet, record that in the report; the controller adds it before Task 7.
- [ ] **Step 6: Run** `npm run agents:scan`. Expected: exit 0 on the skeletons. Confirm `deny-list.json` contains only hex strings (`grep -vE '^\s*"[0-9a-f]{64}",?$|[{}\[\]]|"version"|"builtAt"|"sources"|"hashes"' platform-agents/scan/deny-list.json` prints nothing).
- [ ] **Step 7: Commit** `feat(agents): hashed client deny-list for the skill scanner`.

### Task 3: CI gate

**Files:**
- Create: `.github/workflows/platform-agents.yml`
- Modify: `README.md` (a "Skill library" section: run `npm run agents:scan` before committing; CI blocks merges), sidecar `CLAUDE.md` (one paragraph: what `platform-agents/` may contain, the scanner, draft/reviewed)

**Interfaces:**
- Produces: workflow `platform-agents` on `push` and `pull_request` (all branches) with jobs:
  - `scan`: checkout, setup-node 22 with npm cache, `npm ci`, `npm run agents:scan`.
  - `test`: `npm ci`, `npx tsc --noEmit`, `npx vitest run` (the whole suite; it runs in seconds; Linux-only tests run here as a non-root user and skip their root-only parts).
  - `gitleaks`: `gitleaks/gitleaks-action@v2` with `fetch-depth: 0` (free for personal-account repos; `GITHUB_TOKEN` only).
  - Permissions `contents: read`. No secrets used.

- [ ] **Step 1: Write** `test/agents-ci-workflow.test.ts`: parse the YAML as text and assert it names the three jobs, runs `npm run agents:scan`, uses `gitleaks/gitleaks-action@v2`, and declares `permissions: contents: read`; and that `package.json` has `agents:scan` and `agents:deny-list` scripts. (Plain string checks; no YAML dependency.)
- [ ] **Step 2: Run** it. Expected: FAIL.
- [ ] **Step 3: Write** the workflow and docs.
- [ ] **Step 4: Run** the test and `npx vitest run`. Expected: PASS. Note in the report: the workflow first runs on GitHub when Jom pushes the branch; it can't run locally. It will also be the first Linux run of Plan 3's win32-skipped tests (symlinks, modes, FIFO); if one fails there, that is a Plan 3 bug to fix on this branch, not a reason to skip it.
- [ ] **Step 5: Commit** `ci(agents): scan, test and gitleaks gate for platform-agents`.

### Task 4: Skill format, layout check, shared skills, stable drops drafts

**Files:**
- Create: `platform-agents/scan/skills.ts`, `platform-agents/shared/.gitkeep`, `platform-agents/PORTING.md` (table header only: `| Agent | Skill | Source | Status | Notes |`), `platform-agents/scan/provenance.json` (`{}`)
- Modify: `src/agent/run-folder.ts` (shared-skill copy), `bin/build-stable-agents.sh` (drop drafts), `platform-agents/README.md`, `package.json` (script `"agents:check": "tsx platform-agents/scan/skills.ts"`)
- Test: `test/agents-skill-layout.test.ts`, `test/agent-run-folder.test.ts` (extend), `test/agents-stable-export.test.ts`

**Interfaces:**
- Produces:
  - Skill front matter (required): `name` (equals the folder name, `[a-z0-9-]+`), `description` (≤ 300 chars, says when to use it), `status` (`draft` | `reviewed`), `source` (origin skill name on the agent server, or `new`), `reviewedBy` (required when `reviewed`). Unknown keys are refused (the source skills' `trigger:` and `model:` are dropped when porting).
  - `type SkillInfo = { agent: string; name: string; dir: string; status: 'draft' | 'reviewed'; problems: string[] }`
  - `readSkillStatus(skillMd: string): 'draft' | 'reviewed'`: exactly `status: reviewed` in valid front matter → `reviewed`; anything else (missing, misspelt, bad YAML) → `draft`.
  - `checkLibrary(root: string): Promise<SkillInfo[]>` problems, any of which fails `npm run agents:check`:
    - front matter invalid or `name` ≠ folder;
    - any symlink; any file with extension `.py .sh .js .ts .mjs .cjs .ps1 .bat .exe`; a `scripts/` folder;
    - a fenced block tagged `bash`, `sh`, `shell`, `zsh`, `powershell`, `console` or `python` (skills can't run commands);
    - a file over 64 KiB; a skill folder over 256 KiB;
    - a `reviewed` skill without 2–3 test cases at `platform-agents/<agent>/tests/<name>/*.md`;
    - a skill with no `provenance.json` entry `"clear"` (Task 5 fills it), or one marked `"excluded"`;
    - an `AGENT.md` inside `shared/`; an `AGENT.md` `sharedSkills` name with no `shared/<name>/SKILL.md`.
  - Test case format (`platform-agents/<agent>/tests/<skill>/<case>.md`): front matter `skill`, `client` (a fixture object: a fictional business's `get_client` result, Brain sections by key) and optional `analytics` / `rankings` fixtures; body sections `## Prompt` (what staff type) and `## Expected` (a bullet list of points a good answer has).
  - `AGENT.md` front matter gains optional `sharedSkills: [name, ...]`.
  - `prepareRunFolder` copies `<agentsDir>/shared/<name>/` to `<runDir>/.claude/skills/<name>/` for each listed name (same `cp` + no-symlink filter as agent skills; an agent skill of the same name wins; a missing shared skill throws `AgentUnavailableError`).
  - `build-stable-agents.sh`: after the `git archive` export, runs `npx tsx platform-agents/scan/skills.ts --drop-drafts build/platform-agents-stable` which deletes every draft skill folder (agent and shared) from the export and prints `dropped draft: <agent>/<name>` per skill.

- [ ] **Step 1: Write the failing tests:**
  - `test/agents-skill-layout.test.ts` on temp trees: a valid draft skill → no problems; `name` mismatch, `scripts/run.py`, a ```bash fence, a 70 KiB file, a symlink, a `reviewed` skill with 1 test case, `reviewed` without `reviewedBy`, a missing provenance entry, `AGENT.md` in `shared/`, `sharedSkills: [nope]` → one problem each. `readSkillStatus` on: no front matter, `status: Reviewed`, `status: reviewd`, `status: reviewed` inside invalid YAML → `draft`; valid `status: reviewed` → `reviewed`.
  - `test/agent-run-folder.test.ts`: an agent with `sharedSkills: [brand-voice]` gets `.claude/skills/brand-voice/SKILL.md` in the run; an agent skill named `brand-voice` overrides the shared one; `sharedSkills: [missing]` throws `AgentUnavailableError`; a symlink inside a shared skill isn't copied.
  - `test/agents-stable-export.test.ts`: `--drop-drafts` on a temp export with one reviewed and two draft skills (one with broken front matter) leaves only the reviewed one and prints two `dropped draft:` lines.
- [ ] **Step 2: Run** the three files. Expected: FAIL.
- [ ] **Step 3: Implement** `skills.ts` (front matter parsed with a small hand-rolled parser for `key: value` and inline `[a, b]` lists, the same style the platform side uses for `brainSections`; no YAML dependency), the run-folder change, the script change, README.
- [ ] **Step 4: Run** the three files, then `npx vitest run` and `npx tsc --noEmit`. Expected: all pass.
- [ ] **Step 5: Run** `npm run agents:check` and `npm run agents:scan`. Expected: exit 0. Add `npm run agents:check` to the CI `scan` job and to `test/agents-ci-workflow.test.ts`.
- [ ] **Step 6: Commit** `feat(agents): skill format, layout check, shared skills, drafts stay off stable`.

### Task 5: Provenance check on the agent server

**Files:**
- Create: `platform-agents/scan/provenance.ts`
- Modify: `platform-agents/scan/provenance.json` (filled), `package.json` (script `"agents:provenance": "tsx platform-agents/scan/provenance.ts"`)
- Test: `test/agents-provenance.test.ts`

**Interfaces:**
- Produces:
  - `shingles(text: string, n = 5): Set<string>`: hashes of every 5-word window of the normalised text (`normaliseToken` per word).
  - `similarity(a: Set<string>, b: Set<string>): number`: Jaccard.
  - `compare(candidates: Map<string, string>, plugin: Map<string, string>): { name: string; verdict: 'clear' | 'excluded'; reason?: 'name' | 'text' }[]`: `excluded` when the candidate name equals a plugin skill name, matches a plugin name prefix family (`hero-*`), or `similarity ≥ 0.20` against any plugin skill. Output carries only candidate names, verdicts and the reason word, never plugin names or text.
  - CLI `provenance.ts --candidates <dir> --plugin <dir> [--only <name,name,...>]` (a candidate is a folder with `SKILL.md` or a single `<name>.md` file; `--only` limits which candidates are read) prints JSON `{ "<candidate>": "clear" | "excluded" }`.
  - `provenance.json`: `{ "<agent>/<skill>": "clear" | "excluded", ... }`, plus `"_checkedAt"` and `"_pluginVersion"` (the version string from the plugin's `package.json` `version` field only).

- [ ] **Step 1: Write the failing tests** with fixture text in temp dirs: identical text → `excluded/text`; a candidate named `hero-banner` against plugin `hero-section` → `excluded/name`; a 40%-rewritten text → `excluded`; unrelated text → `clear`; output JSON contains no plugin skill name and no plugin sentence.
- [ ] **Step 2: Run.** Expected: FAIL. **Step 3: Implement.** **Step 4: Run.** Expected: PASS.
- [ ] **Step 5: Run the check on the server, never copying plugin text off it.** Find the plugin's skills folder: `ssh mm_claude_server 'find ~ -maxdepth 7 -type d -name skills -path "*sonic*" 2>/dev/null'` (call it `<plugin-skills>`). Only our scanner code goes **to** the server; it runs there in a throwaway container with everything mounted read-only, and only the verdict JSON comes back:
  ```bash
  ssh mm_claude_server 'mkdir -p ~/provenance-check'
  scp -r platform-agents/scan mm_claude_server:provenance-check/
  ssh mm_claude_server 'docker run --rm -v ~/provenance-check:/w:ro -v ~/shared/skills:/c:ro -v <plugin-skills>:/p:ro -w /w node:22-bookworm-slim npx -y tsx scan/provenance.ts --candidates /c --plugin /p --only <comma list>'
  ssh mm_claude_server 'rm -r ~/provenance-check'
  ```
  Here the candidates are the **first-wave sources** in `~/shared/skills`, limited by `--only` to the names in Tasks 7–14 (single-file sources like `keyword-research-local-seo` count as one skill each). Write the verdicts into `provenance.json` keyed `<agent>/<skill>`. Expected: `gpt-image` comes back `excluded`; list any other exclusion in the report. Porting tasks run the same command with our ported skills: `scp -r` the task's `platform-agents/<agent>/.claude/skills` into `~/provenance-check/cands` too and point `--candidates` at `/w/cands`.
- [ ] **Step 6: Commit** `feat(agents): provenance check against the licensed web agent, run on the server`. Each porting task re-runs Step 5 for its own ported skills (text can drift while rewriting) and updates `provenance.json`.

### Task 6: Offline eval runner

**Files:**
- Create: `bin/agent-eval.ts`, `bin/agent-eval-mcp-stub.ts`
- Modify: `package.json` (dev dependency `@modelcontextprotocol/sdk`; script `"agents:eval": "tsx bin/agent-eval.ts"`), `.gitignore` (`/eval-out/`)
- Test: `test/agent-eval.test.ts`

**Interfaces:**
- Consumes: `buildAgentArgs` and `agentSettings` (`src/agent/sandbox.ts`, Plan 3), the test case format (Task 4).
- Produces:
  - `bin/agent-eval-mcp-stub.ts`: an MCP **stdio** server named `agency-agents` exposing the nine tool names with the same input shapes as `/api/agent-mcp` (`docs/MCP-REFERENCE.md` in grey-platform). It reads the case fixture from the path in `EVAL_CASE`. `list_clients` → the one fixture client; `get_client` → the fixture; `get_client_analytics` / `get_rankings` → the fixture's `analytics` / `rankings` or `{ state: "unavailable", reason: "not connected" }`; `list_tasks`, `list_past_work` → empty lists; the three `propose_*` tools append their arguments as JSON lines to `$EVAL_OUT/proposals.jsonl` and return `{ ok: true }`. A client id other than the fixture's gets the platform's scope text "That client isn't available to this chat."
  - `bin/agent-eval.ts <agent>/<skill>/<case> [--grade] [--model <m>]`: makes `eval-out/<agent>/<skill>/<case>/` with `CLAUDE.md` (the agent's `AGENT.md`), `.claude/skills` (the agent's skills plus its `sharedSkills`, drafts included), `.claude/settings.json` (`agentSettings()`), `out/`, and an MCP config pointing at the stub (`command: npx, args: [tsx, bin/agent-eval-mcp-stub.ts]`); runs `claude` with `buildAgentArgs` (same allowlist, `--permission-mode dontAsk`, prompt on stdin, `--max-turns 40`) from that folder using the developer's own CLI login; saves `transcript.jsonl`, `result.md`. With `--grade`, a second `claude -p` call (no tools) gets the case's `## Expected` points and `result.md` and returns JSON `{ points: [{ point, met: boolean, why }], score }` into `grade.json`.
  - Exit 0 when the run finishes (grading never changes the exit code).

- [ ] **Step 1: Write the failing tests** (`test/agent-eval.test.ts`), no real CLI: the stub answers `get_client` with the fixture, refuses another id with the scope text, appends a `propose_deliverable` call to `proposals.jsonl`; `agent-eval.ts` with an injected spawner builds the folder (files above present, draft skills included, shared skills copied), passes args that contain `--permission-mode dontAsk` and no `Bash`, and writes the prompt from `## Prompt` to stdin.
- [ ] **Step 2: Run.** Expected: FAIL. **Step 3: Implement.** **Step 4: Run** the file, `npx vitest run`, `npx tsc --noEmit`. Expected: PASS.
- [ ] **Step 5: Smoke run (costs one small subscription run on the developer's CLI):** write `platform-agents/seo/tests/_smoke/basic.md` (a fictional plumber; prompt "List this client's services and service areas."; expected: names the fixture's services and areas, invents none) and run `npm run agents:eval -- seo/_smoke/basic`. Expected: `result.md` lists the fixture's services; the transcript shows `mcp__agency-agents__get_client` was called. Keep the smoke case (it is fictional and scanned).
- [ ] **Step 6: Commit** `feat(agents): offline eval runner with a stub agent MCP`.

### Porting tasks (Tasks 7–14): the common procedure

Every porting task follows the same procedure for each skill in its list. Its own section only names the skills and anything specific.

1. **Read the source on the server** (`ssh mm_claude_server 'cat ~/shared/skills/<name>/SKILL.md'`, its `assets/`, or the single `<name>.md` file). Don't save raw copies anywhere on the dev machine or in the repo.
2. **Decide:** port, write fresh (no usable source, or the source is mostly client data), or drop (Magnet operations, needs a shell or a paid API with no fallback, duplicate of another skill). Record it in `platform-agents/PORTING.md`.
3. **Write** `platform-agents/<agent>/.claude/skills/<name>/SKILL.md` (and `assets/*.md` if needed) in agency-neutral language: front matter per Task 4 (`status: draft`, `source: <name>` or `new`); method, steps, checklists, templates; examples only with made-up businesses; tool calls mapped to the platform tools (Global Constraints); keyword volumes replaced per §7; every output written to `out/` and finished with `propose_deliverable`; no step that publishes, sends, logs in or touches a live site; no person names (the source's "Natasha uploads it. Bryce approves" becomes "staff review it").
4. **Collect client knowledge** found in the source (services, areas, voice rules, do's and don'ts, competitors) into `~/brain-notes/<client-folder>.md` on the server, appending a dated section headed by the skill name (`ssh mm_claude_server 'mkdir -p ~/brain-notes && cat >> ~/brain-notes/<client>.md'` with the text on stdin). Never credentials: if a source holds a login, note "login found in <skill>; belongs in Vaultwarden" and nothing else.
5. **Write 2 test cases** per skill (`platform-agents/<agent>/tests/<name>/case-1.md`, `case-2.md`) with fictional businesses; expected points drawn from what a strong real output looked like.
6. **Run** `npm run agents:scan`, `npm run agents:check`, re-run Task 5 Step 5 for the task's skills and update `provenance.json`. Fix until all pass. Never add an `allow.json` entry for a `deny-list` finding; rewrite the text.
7. **Eval one case per skill** with `npm run agents:eval -- <agent>/<name>/case-1 --grade`; note the score in the report (no threshold; the human reviewer reads the outputs).
8. **Commit** per task: `feat(agents): port <agent> skills: <names>`, with `PORTING.md`, `provenance.json`, skills and tests staged by path.

The report for each porting task lists, per skill: decision, source used, tool mappings made, steps dropped and why, the eval score, and the brain-notes files appended (client folder names only appear in the report file, which stays out of the repo).

### Task 7: Port SEO skills, batch A

`keyword-research-local-seo` (single-file source), `page-keyword-mapping`, `kw-weakness-finder`, `onpage-seo-audit`, `tech-seo-audit` (no source under that name: write fresh from `onpage-seo-audit`'s technical parts and `monthly-web-audit` if it fits). Keyword skills follow the §7 rule (Search Console queries from `get_rankings`, `WebSearch`, no volumes).

### Task 8: Port SEO skills, batch B

`serp-competitor-audit`, `competitor-link-audit`, `gbp-audit` (has `assets/audit-checklist.md`), `gbp-optimize`, `nap-audit`. Competitors come from the Brain's `competitorList`; GBP facts from `get_client` and `WebFetch` of the public profile. No step logs into GBP.

### Task 9: Port SEO skills, batch C

`citation-finder`, `seo-roadmap-generator`, `seo-audit-growth-plan`, `gsc-ctr-analysis`, `content-decay-finder`. Analytics-based skills read `get_client_analytics` (windows `7d`, `30d`, `mtd`) and `get_rankings`, and stop with "not connected" when a source isn't linked.

### Task 10: Port SEO skills, batch D, and the SEO AGENT.md

`internal-link-optimizer` (merge anything useful from `internal-linking-optimization-deb`), `topic-cluster-planner`, `ai-overview-tracker`, `aeo-optimize`, `seo-weekly-pulse`. Then add a `## Skills` section to `platform-agents/seo/AGENT.md`: one line per ported skill saying when to use it. Update `test/agent-skeleton.test.ts` if its expectations change.

### Task 11: Port Content skills, batch A

`content-generator`, `content-writing-human-style` (single-file source), `service-page-content-writing` (source `service-page-content-writing-deb.md`), `location-page-content-writing` (single file), `ai-overview-content-writing`, `repurpose-blog`. If two of these teach the same voice rules, move those rules into one shared skill `platform-agents/shared/brand-voice/` and list it in `sharedSkills` of the agents that use it.

### Task 12: Port Content skills, batch B, and the Content AGENT.md

`press-release`, `email-newsletter`, `social-media-manager`, `review-replies`. `gpt-image`: drop if Task 5 excluded it (expected); image generation is Plan 5's `generate_image` tool, so no image skill ships now. Then the `## Skills` section in `platform-agents/content/AGENT.md`.

### Task 13: Port Ads skills, batch A

`ads-offer`, `ads-copy`, `text-ads`, `ads-competitor`, `ads-build` (plan only: the skill produces a campaign plan document, never builds or changes a campaign). Platform character limits stay; "Natasha uploads, Bryce approves" becomes "staff review and upload".

### Task 14: Port Ads skills, batch B, and the Ads AGENT.md

`meta-ads-audit`, `ads-client-report`, `ads-weekly-update`, `youtube-ads` (script only). Ads data comes from `get_client_analytics` (the agency's own Ads/Meta connections as stored in `analytics_*`); when not connected the skill asks staff for an export instead of guessing. Then the `## Skills` section in `platform-agents/ads/AGENT.md`.

### Task 15: Review handoff and docs

**Files:**
- Create: `platform-agents/REVIEW.md`
- Modify: `platform-agents/README.md`, `platform-agents/PORTING.md`; in grey-platform: `docs/superpowers/plans/2026-12-08-agency-agents-roadmap.md`, `.claude/rules/agency-agents.md`

- [ ] **Step 1: Write** `platform-agents/REVIEW.md`: the reviewer's checklist per skill (read the whole skill and its tests; nothing from §5.2.1's never-list; no step that publishes, sends or logs in; tool names exist; read the eval output in `eval-out/`; then set `status: reviewed`, `reviewedBy: <initials>` and commit `review(agents): <agent>/<skill>`), and the list of every draft skill to review, grouped by agent.
- [ ] **Step 2: Update** the roadmap: Plan 4 status built (drafts awaiting review); carries: (a) the Sonic layer's first-wave skills move to Plan 3b; (b) enter `~/brain-notes/` into Magnet's Brains once Magnet's clients exist in `platform_prod` (spec §5.8.7: match by name/domain, a person checks each, logins go to Vaultwarden, never into Brains); (c) sweep `~/clients/<slug>/` notes into `~/brain-notes/` the same way; (d) promote `agents-stable` only after review and Magnet's use. Update the rules file's "Sidecar runner (Plan 3)" section with one paragraph on the skill library (where skills live, draft/reviewed, the scanner).
- [ ] **Step 3: Run** `npx vitest run`, `npx tsc --noEmit`, `npm run agents:scan`, `npm run agents:check` in the sidecar worktree. Expected: all pass.
- [ ] **Step 4: Commit** in each repo: `docs(agents): skill review checklist and porting record` (sidecar), `docs(agents): plan 4 status and carries` (platform).
