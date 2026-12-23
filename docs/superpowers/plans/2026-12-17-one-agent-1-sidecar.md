# One agent, plan 1 of 3: the sidecar

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The sidecar can run one `assistant` agent with every SEO, Content and Ads skill, at two access levels that never share files, with one run place always left for agencies.

**Architecture:** `platform-agents/assistant/` holds instructions only and borrows its skills with `skillsFrom`. A request carries `access`; `TEAM` runs use a separate folder and system user (`<agencyId>-team`) and a lower run limit. The old `seo`, `content` and `ads` keys keep working exactly as today, so this deploys before the platform changes.

**Tech Stack:** Node 22, TypeScript (ESM), Fastify, vitest. Repo: `claude-sidecar` (not this one).

**Spec:** `grey-platform/docs/superpowers/specs/2026-12-17-one-agent-two-access-levels-design.md` (sections 4, 5.4, 7.2)

## Global Constraints

- Branch `feat/one-agent` in a new worktree cut from `origin/main`. The normal checkout is on an old branch: don't build there.
- Commit on the feature branch only. Never push, tag or deploy without Jom's explicit go-ahead. Don't touch the live server.
- Never copy, read or name Sonic or its files. No client names, team names, "Magnet" or "MagnetOS" in `platform-agents/`.
- Skill folders don't move and no skill file changes. The Discord plugins read the same folders.
- A request with an old agent key and no `access` behaves exactly as before.
- `AGENCY` access may never use the `edge` channel.
- No new dependencies. Writing style in agent files: short, plain, no em dashes.

## Review Focus

- A `TEAM` run waiting for a place must not hold up agency runs queued behind it (Task 5).
- An agency id that already ends in `-team` must not land in another agency's team folder (Task 4).
- A draft skill dropped from the stable version must also vanish from the assistant's list, or agents look for a skill that isn't there (Task 1).
- An agent folder with no `access/` folder (the old three) must still run (Task 2).
- With a limit of 1 run, `TEAM` runs must still be possible (Task 5).

---

### Task 1: `skillsFrom` in the library checks

**Files:**
- Modify: `src/agent/front-matter.ts`
- Create: `src/agent/agent-skills.ts`
- Modify: `platform-agents/scan/skills.ts` (`checkLibrary`, `dropDrafts`)
- Test: `test/agent-skills-from.test.ts` (new), `test/agents-stable-export.test.ts`

**Interfaces:**
- Produces:
  - `readSkillsFrom(agentMd: string): string[]` in `front-matter.ts` (`[]` when absent or invalid, like `readSharedSkills`).
  - `agentSkillDirs(agentsDir: string, agentKey: string, agentMd: string): Promise<{ name: string; dir: string }[]>` in `agent-skills.ts`: the agent's own skills, then each `skillsFrom` agent's skills, then `sharedSkills`. An earlier name wins over a shared one, as today.

- [ ] **Step 1: Write the failing tests** (temp folders, like `agents-stable-export.test.ts`)

```ts
it('lists own, borrowed and shared skills in that order')          // names: ['own', 'a', 'b', 'client-voice-rules']
it('check: fails when skillsFrom names a missing agent')           // 'skillsFrom names "nope" but nope/AGENT.md does not exist'
it('check: fails when skillsFrom names itself, shared or scan')    // 'skillsFrom cannot name "shared"'
it('check: fails when a borrowed agent has skillsFrom itself')     // 'skillsFrom names "x", which borrows skills itself'
it('check: fails when two sources have the same skill name')       // 'skill "a" is in seo and ads'
it('check: fails when skillsFrom is not a list')                   // 'skillsFrom must be a [list]'
it('dropDrafts: removes a dropped borrowed skill from the body of the agent that borrows it')
// seo/.claude/skills/{good(reviewed),bad(draft)}; assistant/AGENT.md lists both as bullets
// after dropDrafts: assistant/AGENT.md contains "`good`" and not "`bad`"
```

- [ ] **Step 2:** Run `npx vitest run test/agent-skills-from.test.ts`. Expected: FAIL, `readSkillsFrom` not exported.
- [ ] **Step 3: Implement.** Problems are reported on the agent's `AGENT.md` entry with the exact texts above. In `dropDrafts`, an agent's removed names are its own dropped skills plus those dropped from every agent in its `skillsFrom`.
- [ ] **Step 4:** Run `npx vitest run test/agent-skills-from.test.ts test/agents-stable-export.test.ts && npm run agents:check`. Expected: PASS, and the check passes on the real library.
- [ ] **Step 5: Commit** `feat(agents): an agent can borrow other agents' skills`

### Task 2: The run folder and the test runner use it

**Files:**
- Modify: `src/agent/run-folder.ts` (`loadAgent`, `checkAgentAvailable`, `prepareRunFolder`), `bin/agent-eval.ts` (the copy near line 272)
- Test: `test/agent-run-folder.test.ts` (the existing run folder test file)

**Interfaces:**
- Consumes: `agentSkillDirs`, `readSkillsFrom` (Task 1).
- Produces:
  - `export type AgentAccess = 'AGENCY' | 'TEAM'` in `src/agent/request.ts`.
  - `checkAgentAvailable(agentsDir: string, agentKey: string, access?: AgentAccess): Promise<void>`
  - `prepareRunFolder({ ..., access?: AgentAccess })`

- [ ] **Step 1: Write the failing tests**

```ts
it('copies borrowed skills into .claude/skills')                    // seo + ads skills are both there
it('adds access/agency.md to CLAUDE.md for AGENCY, access/team.md for TEAM')
// CLAUDE.md === `${agentMd}\n\n${accessMd}`
it('an agent with an access folder and no matching file is not available')
it('an agent with an access folder is not available without an access level')
it('an agent without an access folder runs as before, with or without access')
it('a borrowed agent that is missing makes the agent unavailable, and nothing is created')
it('skips symlinks inside borrowed skills')
```

- [ ] **Step 2:** Run the file. Expected: FAIL on the new cases only.
- [ ] **Step 3: Implement.** Unavailable means `AgentUnavailableError`, thrown before anything is created. `agent-eval.ts` copies from `agentSkillDirs` and adds `access/agency.md` when the agent has one, so tests see what an agency sees.
- [ ] **Step 4:** Run `npx vitest run && npx tsc --noEmit`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(agents): run folders hold borrowed skills and the access text`

### Task 3: The `assistant` agent

**Files:**
- Create: `platform-agents/assistant/AGENT.md`, `platform-agents/assistant/access/agency.md`, `platform-agents/assistant/access/team.md`, `platform-agents/assistant/tests/_smoke/basic.md`
- Modify: `test/agents-brain-sections.test.ts`, `test/agent-skeleton.test.ts`, `platform-agents/README.md`

- [ ] **Step 1: Extend the tests first**
  - `PLATFORM_AGENT_BRAIN_SECTIONS.assistant = ['businessSnapshot', 'services', 'serviceAreas', 'voiceTone', 'writingSamples', 'audience', 'offers', 'differentiators', 'targetKeywords', 'priorityPages', 'competitorList', 'conversionGoals', 'dosDonts']` (the platform's copy, plan 2 Task 1, must match).
  - Add `assistant` to the skeleton test, and allow a `skillsFrom` line in its front matter pattern.
  - New case: every skill in `seo`, `content` and `ads` is named in backticks in `assistant/AGENT.md`, and nothing else is listed as a skill.
  - New case: both access files are agency-neutral (the same `BAD` pattern).
- [ ] **Step 2:** Run both files. Expected: FAIL, `assistant/AGENT.md` missing.
- [ ] **Step 3: Write `AGENT.md`.** Front matter exactly:

```
---
brainSections: [businessSnapshot, services, serviceAreas, voiceTone, writingSamples, audience, offers, differentiators, targetKeywords, priorityPages, competitorList, conversionGoals, dosDonts]
skillsFrom: [seo, content, ads]
sharedSkills: [client-voice-rules]
---
```

  Body: title `# AI agent`, then one opening line (works for the agency's staff on SEO, content and ads for local-service clients), then the four sections of `seo/AGENT.md` ("Who the chat is about", "Facts come from tools", "Saving your work", "Hard rules") merged with the lines only `content` and `ads` have. Identical lines appear once. Then `## Skills` with three sub-headings (SEO, Content, Ads) holding the three agents' skill bullets unchanged, and the `client-voice-rules` sentence from `content/AGENT.md`.

- [ ] **Step 4: Write the access files.** Exact text:

`access/agency.md`
```
## What this chat can do
You are working for an agency's staff. You can audit, research, plan, write, make single pages and posts, and propose changes for them to approve.

You can't build a full website. A full website is a new site, a redesign of a whole site, or a set of pages that together make one. This holds when it is asked for page by page too. When someone asks for one, say: "Full website builds are a separate service. I can prepare a request for your account manager." If they agree, propose a `website_request` action with a short summary and the pages they want. If that kind isn't available, tell them to contact their account manager.

Don't write website files (.html, .css, .js, .php or .zip). They aren't saved.

If a tool says a monthly limit is reached, say so plainly. Don't look for another way to do the same thing.
```

`access/team.md`
```
## What this chat can do
You are working for the platform's own team. The agency can't see this chat. It sees only a change that went live, and files saved to the client's Drive.

Some of your skills are drafts that nobody has reviewed yet. Name the skill you used, so the team can check it.

You can't build a full website here yet. Say so, and offer the parts you can do: the site plan, the keyword map and the page copy.
```

- [ ] **Step 5:** `tests/_smoke/basic.md`: copy `seo/tests/_smoke/basic.md`.
- [ ] **Step 6:** Run `npx vitest run && npm run agents:scan && npm run agents:check`. Expected: PASS.
- [ ] **Step 7: Commit** `feat(agents): the assistant agent`

### Task 4: `access` on the request, and separate folders

**Files:**
- Modify: `src/agent/request.ts`, `src/agent/turn.ts`, `src/agent/route.ts` (only if it uses the folder id), `src/agent/workbench-client.ts` (forwards the body it builds)
- Test: `test/agent-request.test.ts`, `test/agent-route.test.ts`, `test/agent-forward.test.ts`

**Interfaces:**
- Produces:
  - `AgentKey = 'assistant' | 'seo' | 'content' | 'ads'`, `AgentRequest.access?: AgentAccess`
  - `folderIdFor(r: Pick<AgentRequest, 'agencyId' | 'access'>): string` in `request.ts`: `${agencyId}-team` for `TEAM`, else `agencyId`.

- [ ] **Step 1: Write the failing tests**

```ts
it('assistant without access is refused')                     // 400 'invalid access'
it('access must be AGENCY or TEAM')                           // 400 'invalid access'
it('AGENCY access with the edge channel is refused')          // 400 'invalid channel'
it('seo without access still parses, on edge and stable')
it('an agencyId ending in -team is refused')                  // 400 'invalid agencyId'
it('an agencyId over 59 characters is refused for TEAM')      // 400 'invalid agencyId'
it('TEAM and AGENCY runs of one agency use different uids, config folders and run folders')
it('the workbench gets access in the forwarded body')
```

- [ ] **Step 2:** Run the three files. Expected: FAIL on the new cases.
- [ ] **Step 3: Implement.** Use `folderIdFor` everywhere `turn.ts` builds a path or asks for a user (`agentUsers.ensure`, `mcpConfigPathFor`, `runDirFor`, `prepareRunFolder`'s `agencyId`). Logs and the platform's frames keep the real `agencyId`. Pass `r.access` to `checkAgentAvailable` and `prepareRunFolder`.
- [ ] **Step 4:** Run `npx vitest run && npx tsc --noEmit`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(agents): team runs get their own folder and user`

### Task 5: Always one place for agencies

**Files:**
- Modify: `src/agent/slots.ts`, `src/agent/route.ts`, `src/server.ts`, `src/workbench/server.ts`, `docker-compose.yml`
- Test: `test/agent-slots.test.ts`, `test/workbench-server.test.ts`, `test/compose-workbench.test.ts`

**Interfaces:**
- Produces:
  - `teamMaxFor(agentMax: number): number` = `Math.max(1, agentMax - 1)`, in `slots.ts`
  - `createSlotScheduler({ totalSlots, agentMax, teamMax?, queueTimeoutMs })`; `agent(fn, { team?: boolean, ...existing })`. `teamMax` defaults to `teamMaxFor(agentMax)`.

- [ ] **Step 1: Write the failing tests**

```ts
it('at most teamMax team runs at once')                       // agentMax 3: third team run waits
it('an agency run passes a waiting team run')                 // 2 team running, 1 team waiting, agency starts at once
it('agency runs keep their order among themselves')
it('a finished team run starts the next waiting team run')
it('agentMax 1 still runs a team run')
it('workbench: a team run past its limit is 503 busy, an agency run is admitted')
```

- [ ] **Step 2:** Run them. Expected: FAIL.
- [ ] **Step 3: Implement.** The queue stays first come, first served, but `pump` starts the first waiter that is allowed to start instead of stopping at the head. The start-at-once rule becomes "no waiter ahead that could start now". `access === 'TEAM'` is the team flag. The workbench counts team runs next to `running`, reserved and released in the same steps.
- [ ] **Step 4:** Keep `SIDECAR_AGENT_MAX` at `2` in `docker-compose.yml` (so 1 team run at most). Add a comment: 3 needs `mem_limit` raised from 4g, because each run may use `AGENT_RUN_MEMORY_MB` (2048), and the platform's `AGENT_MAX_CONCURRENT` must never be higher than this number.
- [ ] **Step 5:** Run `npx vitest run && npx tsc --noEmit`. Expected: PASS.
- [ ] **Step 6: Commit** `feat(agents): keep one run place for agencies`

### Task 6: Docs, full check, and the deploy steps for Jom

**Files:**
- Modify: `CLAUDE.md` ("Agency agent runs" section), `platform-agents/README.md`

- [ ] **Step 1:** Document `assistant`, `skillsFrom`, `access`, the `-team` folder and user, and the team limit. In the `uids` line, note that an agency can now use two users out of the 2,000 built into the image.
- [ ] **Step 2:** Run `npx vitest run && npx tsc --noEmit && npm run agents:scan && npm run agents:check`. Expected: all PASS. Report the counts.
- [ ] **Step 3: Commit** `docs: one agent and its access levels`
- [ ] **Step 4: Stop.** Give Jom the push and the server commands as separate paste blocks, and wait for his go-ahead. Old keys still work, so this can go live before plan 2. After the deploy, confirm one existing `seo` chat still answers.
