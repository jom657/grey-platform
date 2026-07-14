# Claude Code Skill Sidecar — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let internal team members trigger a Claude Code skill (`gbp-post-writer`) from the MagnetOS UI; it runs headlessly on a VPS sidecar via the `claude` CLI (billed against our Max subscription) and streams progress back into the UI live.

**Architecture:** A new standalone Fastify sidecar on the VPS exposes one bearer-authed `POST /run` endpoint that spawns `claude -p --output-format stream-json` and relays the CLI's JSONL as SSE. MagnetOS gets a new `CLAUDE_CODE` skill type whose executor branch POSTs to the sidecar, consuming the SSE and re-broadcasting each frame to the browser over a new in-memory run broadcaster. Reuses the existing `skill-run` BullMQ queue/worker/Redis-fallback and `SkillRun` persistence untouched.

**Tech Stack:** Sidecar — Node 20+, TypeScript, Fastify, Vitest. MagnetOS — Next.js 16, React 19, Prisma 7, Jest, existing agents/skills infra.

**Spec:** [`docs/superpowers/specs/2026-07-09-claude-code-skill-sidecar-design.md`](../specs/2026-07-09-claude-code-skill-sidecar-design.md)

## Global Constraints

- **Internal-team use only.** Never wire this skill into a client-facing surface — subscription OAuth tokens are ToS-restricted to Claude Code / claude.ai.
- **CLI, not Agent SDK.** Only `claude` CLI + `CLAUDE_CODE_OAUTH_TOKEN` bills against the subscription. Never introduce `@anthropic-ai/claude-agent-sdk` for this path.
- **Single Railway instance.** The run broadcaster is in-memory; worker and SSE route must share one process. Do not add a second replica.
- **Sidecar is dumb.** No DB, no MagnetOS models, no business logic beyond auth + spawn + stream.
- **Sidecar repo doubles as the skills repo.** The sidecar repo root contains both the Fastify service and `.claude/skills/` + a `CLAUDE.md` context file; `claude` runs with `cwd` = repo root. (Resolves spec open-Q4.)
- **Existing symbols to reuse (exact):** `fillTemplate` from `@/lib/agents/security/sandbox`; `executeSkill` in `src/lib/agents/skills/executor.ts` (persists status/output itself — new branch returns the result string only); `SkillOutput = { success, result?, error?, durationMs }`; `runSkill({ skillId, clientId, agentId?, conversationId?, input }) → { skillRunId }` in `src/actions/agents/skills.ts`; `getClients()` in `src/actions/agents/clients.ts`; `SkillVariable = { name, type: 'string'|'number'|'boolean'|'url'|'file', required, description?, acceptedMimeTypes? }`; `RunStatus` values `QUEUED|RUNNING|COMPLETED|FAILED|CANCELLED|TIMEOUT`; `SkillType` values `BUILT_IN|PROMPT_ONLY|HTTP|CHAIN` (adding `CLAUDE_CODE`).
- **Commits:** lowercase `feat(scope):` prefixes; include trailer `Co-Authored-By: Claude Opus 4.8 <noreply@anthropic.com>`. **Never push** without explicit approval.

---

## File Structure

**Sidecar (new repo `claude-sidecar/`, deployed to VPS `31.220.63.80`, fronted by `api.magnetos.io`):**
- `package.json`, `tsconfig.json`, `vitest.config.ts` — project config
- `src/auth.ts` — constant-time bearer check
- `src/jsonl.ts` — pure JSONL line-buffer + frame parser
- `src/run.ts` — `runClaudeSkill()`: spawn `claude`, stream frames, capture final result
- `src/server.ts` — `buildServer(deps)`: Fastify app with `GET /health` + `POST /run` (SSE)
- `src/index.ts` — boot (`buildServer().listen`)
- `.claude/skills/gbp-post-writer/SKILL.md` — the Claude Code skill
- `CLAUDE.md` — context loaded when `claude` runs in this repo
- `.env.example`, `README.md` — config + deploy (setup-token, cloudflared, pm2)
- `test/*.test.ts` — vitest suites

**MagnetOS (existing repo):**
- `prisma/schema.prisma` — Modify: `SkillType += CLAUDE_CODE`, `Skill.claudeCodeSkillName String?`
- `src/lib/agents/skills/run-broadcaster.ts` — Create: in-memory runId→controllers push registry
- `src/lib/agents/skills/sidecar.ts` — Create: `executeClaudeCodeSkill()` + `parseSseFrames()`
- `src/lib/agents/skills/executor.ts` — Modify: add `CLAUDE_CODE` branch
- `src/app/api/agents/skills/runs/[runId]/events/route.ts` — Create: SSE subscribe route
- `src/actions/agents/skills.ts` — Modify: `skillSchema` + create/update persist `claudeCodeSkillName`
- `src/components/agents/SkillBuilder.tsx` — Modify: `CLAUDE_CODE` type option + field
- `src/components/agents/SkillLiveRunPanel.tsx` — Create: client picker + form + live SSE output
- `src/app/(dashboard)/agents/skills/[skillId]/edit/page.tsx` — Modify: mount live-run panel for `CLAUDE_CODE`
- `scripts/seed-gbp-skill.ts` — Create: idempotent seed of the GBP `Skill` row
- Tests under `src/lib/agents/skills/__tests__/`

---

# Phase A — Sidecar service

### Task A1: Scaffold sidecar + health endpoint

**Files:**
- Create: `claude-sidecar/package.json`, `claude-sidecar/tsconfig.json`, `claude-sidecar/vitest.config.ts`
- Create: `claude-sidecar/src/server.ts`, `claude-sidecar/src/index.ts`
- Test: `claude-sidecar/test/health.test.ts`

**Interfaces:**
- Produces: `buildServer(deps?: { spawner?: Spawner }) => FastifyInstance` (deps expanded in later tasks); `GET /health → { ok: true }`.

- [ ] **Step 1: Init project + deps**

```bash
mkdir claude-sidecar && cd claude-sidecar
npm init -y
npm i fastify
npm i -D typescript vitest @types/node tsx
```

- [ ] **Step 2: Add `tsconfig.json`**

```json
{
  "compilerOptions": {
    "target": "ES2022",
    "module": "NodeNext",
    "moduleResolution": "NodeNext",
    "strict": true,
    "esModuleInterop": true,
    "skipLibCheck": true,
    "outDir": "dist"
  },
  "include": ["src", "test"]
}
```

- [ ] **Step 3: Add `vitest.config.ts` and package scripts**

`vitest.config.ts`:
```ts
import { defineConfig } from 'vitest/config'
export default defineConfig({ test: { environment: 'node' } })
```
Add to `package.json` `"scripts"`: `"test": "vitest run"`, `"dev": "tsx watch src/index.ts"`, `"start": "tsx src/index.ts"`.

- [ ] **Step 4: Write the failing test** — `test/health.test.ts`

```ts
import { describe, it, expect } from 'vitest'
import { buildServer } from '../src/server'

describe('GET /health', () => {
  it('returns ok', async () => {
    const app = buildServer()
    const res = await app.inject({ method: 'GET', url: '/health' })
    expect(res.statusCode).toBe(200)
    expect(res.json()).toEqual({ ok: true })
    await app.close()
  })
})
```

- [ ] **Step 5: Run test to verify it fails**

Run: `npm test`
Expected: FAIL — cannot find module `../src/server`.

- [ ] **Step 6: Write minimal `src/server.ts`**

```ts
import Fastify, { type FastifyInstance } from 'fastify'

export interface ServerDeps {
  // extended in later tasks (spawner injection for tests)
}

export function buildServer(_deps: ServerDeps = {}): FastifyInstance {
  const app = Fastify({ logger: false })
  app.get('/health', async () => ({ ok: true }))
  return app
}
```

- [ ] **Step 7: Write `src/index.ts`**

```ts
import { buildServer } from './server'

const port = Number(process.env.PORT ?? 8787)
buildServer()
  .listen({ port, host: '0.0.0.0' })
  .then(() => console.log(`[sidecar] listening on ${port}`))
  .catch((err) => { console.error(err); process.exit(1) })
```

- [ ] **Step 8: Run test to verify it passes**

Run: `npm test`
Expected: PASS.

- [ ] **Step 9: Commit**

```bash
git init && git add -A
git commit -m "feat(sidecar): scaffold fastify service with health endpoint"
```

---

### Task A2: Constant-time bearer auth

**Files:**
- Create: `claude-sidecar/src/auth.ts`
- Test: `claude-sidecar/test/auth.test.ts`

**Interfaces:**
- Produces: `checkBearer(header: string | undefined, expected: string | undefined): boolean` — true only when `header` is `Bearer <expected>` and `expected` is set. Constant-time compare.

- [ ] **Step 1: Write the failing test** — `test/auth.test.ts`

```ts
import { describe, it, expect } from 'vitest'
import { checkBearer } from '../src/auth'

describe('checkBearer', () => {
  it('accepts a matching token', () => {
    expect(checkBearer('Bearer secret123', 'secret123')).toBe(true)
  })
  it('rejects a wrong token', () => {
    expect(checkBearer('Bearer nope', 'secret123')).toBe(false)
  })
  it('rejects missing header', () => {
    expect(checkBearer(undefined, 'secret123')).toBe(false)
  })
  it('rejects when expected is unset', () => {
    expect(checkBearer('Bearer secret123', undefined)).toBe(false)
  })
  it('rejects non-bearer scheme', () => {
    expect(checkBearer('Basic secret123', 'secret123')).toBe(false)
  })
})
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npm test`
Expected: FAIL — cannot find `../src/auth`.

- [ ] **Step 3: Write `src/auth.ts`** (mirrors MagnetOS `checkInboxApiToken`)

```ts
import crypto from 'node:crypto'

export function checkBearer(header: string | undefined, expected: string | undefined): boolean {
  if (!expected) return false
  if (!header || !header.toLowerCase().startsWith('bearer ')) return false
  const provided = header.slice(7).trim()
  const a = Buffer.from(provided)
  const b = Buffer.from(expected)
  if (a.length !== b.length) return false
  return crypto.timingSafeEqual(a, b)
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npm test`
Expected: PASS (5 tests).

- [ ] **Step 5: Commit**

```bash
git add -A && git commit -m "feat(sidecar): constant-time bearer auth"
```

---

### Task A3: JSONL line parser

**Files:**
- Create: `claude-sidecar/src/jsonl.ts`
- Test: `claude-sidecar/test/jsonl.test.ts`

**Interfaces:**
- Produces: `class LineBuffer { push(chunk: string): object[]; flush(): object[] }` — accumulates partial data, returns one parsed object per complete newline-terminated JSON line; silently drops unparseable lines.

- [ ] **Step 1: Write the failing test** — `test/jsonl.test.ts`

```ts
import { describe, it, expect } from 'vitest'
import { LineBuffer } from '../src/jsonl'

describe('LineBuffer', () => {
  it('parses whole lines', () => {
    const lb = new LineBuffer()
    expect(lb.push('{"a":1}\n{"b":2}\n')).toEqual([{ a: 1 }, { b: 2 }])
  })
  it('buffers a partial line across pushes', () => {
    const lb = new LineBuffer()
    expect(lb.push('{"a":')).toEqual([])
    expect(lb.push('1}\n')).toEqual([{ a: 1 }])
  })
  it('skips malformed lines', () => {
    const lb = new LineBuffer()
    expect(lb.push('not json\n{"ok":true}\n')).toEqual([{ ok: true }])
  })
  it('flush parses a trailing unterminated line', () => {
    const lb = new LineBuffer()
    lb.push('{"a":1}')
    expect(lb.flush()).toEqual([{ a: 1 }])
  })
})
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npm test`
Expected: FAIL — cannot find `../src/jsonl`.

- [ ] **Step 3: Write `src/jsonl.ts`**

```ts
export class LineBuffer {
  private buf = ''

  push(chunk: string): object[] {
    this.buf += chunk
    const out: object[] = []
    let idx: number
    while ((idx = this.buf.indexOf('\n')) >= 0) {
      const line = this.buf.slice(0, idx).trim()
      this.buf = this.buf.slice(idx + 1)
      if (line) {
        try { out.push(JSON.parse(line)) } catch { /* drop malformed */ }
      }
    }
    return out
  }

  flush(): object[] {
    const line = this.buf.trim()
    this.buf = ''
    if (!line) return []
    try { return [JSON.parse(line)] } catch { return [] }
  }
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npm test`
Expected: PASS (4 tests).

- [ ] **Step 5: Commit**

```bash
git add -A && git commit -m "feat(sidecar): jsonl line buffer/parser"
```

---

### Task A4: Run handler (spawn claude, stream frames, capture result)

**Files:**
- Create: `claude-sidecar/src/run.ts`
- Test: `claude-sidecar/test/run.test.ts`

**Interfaces:**
- Produces:
  - `type Spawner = (cmd: string, args: string[], opts: { cwd?: string; env?: NodeJS.ProcessEnv }) => ChildLike`
  - `interface ChildLike { stdout: EventEmitter; stderr: EventEmitter; on(ev: 'close', cb: (code: number|null) => void): void; kill(): void }`
  - `runClaudeSkill(opts: { prompt: string; cwd: string; oauthToken: string; timeoutMs: number; onFrame: (f: object) => void; spawner?: Spawner }) => Promise<{ result: string }>` — resolves with the final `result` text from the CLI's `type:"result"` frame; rejects on non-zero exit, timeout, or missing result.

- [ ] **Step 1: Write the failing test** — `test/run.test.ts`

```ts
import { describe, it, expect, vi } from 'vitest'
import { EventEmitter } from 'node:events'
import { runClaudeSkill, type Spawner } from '../src/run'

function fakeSpawner(lines: string[], exitCode = 0): { spawner: Spawner; child: any } {
  const stdout = new EventEmitter()
  const stderr = new EventEmitter()
  const child: any = new EventEmitter()
  child.stdout = stdout
  child.stderr = stderr
  child.kill = vi.fn()
  const spawner: Spawner = () => {
    setImmediate(() => {
      for (const l of lines) stdout.emit('data', Buffer.from(l))
      child.emit('close', exitCode)
    })
    return child
  }
  return { spawner, child }
}

describe('runClaudeSkill', () => {
  it('forwards frames and returns the final result text', async () => {
    const frames: object[] = []
    const { spawner } = fakeSpawner([
      '{"type":"system","subtype":"init"}\n',
      '{"type":"assistant","message":{"text":"working"}}\n',
      '{"type":"result","subtype":"success","result":"FINAL POST"}\n',
    ])
    const out = await runClaudeSkill({
      prompt: 'hi', cwd: '/tmp', oauthToken: 't', timeoutMs: 1000,
      onFrame: (f) => frames.push(f), spawner,
    })
    expect(out.result).toBe('FINAL POST')
    expect(frames).toHaveLength(3)
  })

  it('rejects on non-zero exit', async () => {
    const { spawner } = fakeSpawner(['{"type":"system"}\n'], 1)
    await expect(runClaudeSkill({
      prompt: 'hi', cwd: '/tmp', oauthToken: 't', timeoutMs: 1000,
      onFrame: () => {}, spawner,
    })).rejects.toThrow(/exited with code 1/)
  })

  it('rejects on timeout and kills the child', async () => {
    const child: any = new EventEmitter()
    child.stdout = new EventEmitter(); child.stderr = new EventEmitter(); child.kill = vi.fn()
    const spawner: Spawner = () => child // never closes
    await expect(runClaudeSkill({
      prompt: 'hi', cwd: '/tmp', oauthToken: 't', timeoutMs: 20,
      onFrame: () => {}, spawner,
    })).rejects.toThrow(/timed out/)
    expect(child.kill).toHaveBeenCalled()
  })
})
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npm test`
Expected: FAIL — cannot find `../src/run`.

- [ ] **Step 3: Write `src/run.ts`**

```ts
import { spawn } from 'node:child_process'
import type { EventEmitter } from 'node:events'
import { LineBuffer } from './jsonl'

export interface ChildLike {
  stdout: EventEmitter
  stderr: EventEmitter
  on(ev: 'close', cb: (code: number | null) => void): void
  kill(): void
}

export type Spawner = (
  cmd: string,
  args: string[],
  opts: { cwd?: string; env?: NodeJS.ProcessEnv },
) => ChildLike

const defaultSpawner: Spawner = (cmd, args, opts) =>
  spawn(cmd, args, opts) as unknown as ChildLike

export interface RunOptions {
  prompt: string
  cwd: string
  oauthToken: string
  timeoutMs: number
  onFrame: (frame: object) => void
  spawner?: Spawner
}

export function runClaudeSkill(opts: RunOptions): Promise<{ result: string }> {
  const spawner = opts.spawner ?? defaultSpawner
  return new Promise((resolve, reject) => {
    const child = spawner(
      'claude',
      ['-p', opts.prompt, '--output-format', 'stream-json', '--verbose'],
      { cwd: opts.cwd, env: { ...process.env, CLAUDE_CODE_OAUTH_TOKEN: opts.oauthToken } },
    )

    const lb = new LineBuffer()
    let result: string | null = null
    let settled = false

    const timer = setTimeout(() => {
      if (settled) return
      settled = true
      try { child.kill() } catch { /* noop */ }
      reject(new Error(`claude run timed out after ${opts.timeoutMs}ms`))
    }, opts.timeoutMs)

    const handleFrames = (frames: object[]) => {
      for (const f of frames) {
        opts.onFrame(f)
        const rec = f as { type?: string; result?: unknown }
        if (rec.type === 'result' && typeof rec.result === 'string') result = rec.result
      }
    }

    child.stdout.on('data', (d: Buffer) => handleFrames(lb.push(d.toString())))
    child.stderr.on('data', () => { /* forwarded via CLI frames; ignore raw */ })

    child.on('close', (code) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      handleFrames(lb.flush())
      if (code !== 0 && code !== null) {
        reject(new Error(`claude exited with code ${code}`))
        return
      }
      if (result === null) {
        reject(new Error('claude produced no result frame'))
        return
      }
      resolve({ result })
    })
  })
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npm test`
Expected: PASS (3 tests).

- [ ] **Step 5: Commit**

```bash
git add -A && git commit -m "feat(sidecar): claude run handler with injectable spawner"
```

---

### Task A5: `POST /run` SSE route

**Files:**
- Modify: `claude-sidecar/src/server.ts`
- Test: `claude-sidecar/test/run-route.test.ts`

**Interfaces:**
- Consumes: `checkBearer` (A2), `runClaudeSkill`/`Spawner` (A4).
- Produces: `POST /run` — body `{ runId, skillName, prompt }`; 401 without valid bearer; on success streams `text/event-stream` frames: `started`, each CLI frame, then `done` (`{ type:'done', runId, result }`); on failure a single `error` frame. Reads config from env: `SIDECAR_BEARER_TOKEN`, `CLAUDE_CODE_OAUTH_TOKEN`, `SKILLS_REPO_DIR`, `RUN_TIMEOUT_MS` (default 120000). `buildServer({ spawner })` injects the spawner for tests.

- [ ] **Step 1: Write the failing test** — `test/run-route.test.ts`

```ts
import { describe, it, expect, beforeEach } from 'vitest'
import { EventEmitter } from 'node:events'
import { buildServer } from '../src/server'
import type { Spawner } from '../src/run'

function cannedSpawner(lines: string[]): Spawner {
  return () => {
    const stdout = new EventEmitter()
    const child: any = new EventEmitter()
    child.stdout = stdout; child.stderr = new EventEmitter(); child.kill = () => {}
    setImmediate(() => {
      for (const l of lines) stdout.emit('data', Buffer.from(l))
      child.emit('close', 0)
    })
    return child
  }
}

beforeEach(() => {
  process.env.SIDECAR_BEARER_TOKEN = 'secret'
  process.env.CLAUDE_CODE_OAUTH_TOKEN = 'oauth'
  process.env.SKILLS_REPO_DIR = '/tmp'
})

describe('POST /run', () => {
  it('401s without a valid bearer', async () => {
    const app = buildServer({ spawner: cannedSpawner([]) })
    const res = await app.inject({ method: 'POST', url: '/run', payload: { runId: 'r1', skillName: 's', prompt: 'p' } })
    expect(res.statusCode).toBe(401)
    await app.close()
  })

  it('streams started + frames + done', async () => {
    const app = buildServer({ spawner: cannedSpawner([
      '{"type":"assistant","message":{"text":"hi"}}\n',
      '{"type":"result","subtype":"success","result":"POST BODY"}\n',
    ]) })
    const res = await app.inject({
      method: 'POST', url: '/run',
      headers: { authorization: 'Bearer secret' },
      payload: { runId: 'r1', skillName: 'gbp-post-writer', prompt: 'p' },
    })
    expect(res.statusCode).toBe(200)
    expect(res.headers['content-type']).toContain('text/event-stream')
    expect(res.body).toContain('"type":"started"')
    expect(res.body).toContain('"type":"result"')
    expect(res.body).toContain('"type":"done"')
    expect(res.body).toContain('POST BODY')
    await app.close()
  })
})
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npm test`
Expected: FAIL — `/run` returns 404 (route not defined).

- [ ] **Step 3: Extend `src/server.ts`**

```ts
import Fastify, { type FastifyInstance } from 'fastify'
import { checkBearer } from './auth'
import { runClaudeSkill, type Spawner } from './run'

export interface ServerDeps {
  spawner?: Spawner
}

interface RunBody { runId: string; skillName: string; prompt: string }

export function buildServer(deps: ServerDeps = {}): FastifyInstance {
  const app = Fastify({ logger: false })

  app.get('/health', async () => ({ ok: true }))

  app.post('/run', async (req, reply) => {
    if (!checkBearer(req.headers.authorization, process.env.SIDECAR_BEARER_TOKEN)) {
      reply.code(401).send({ error: 'unauthorized' })
      return
    }
    const { runId, skillName, prompt } = (req.body ?? {}) as Partial<RunBody>
    if (!runId || !prompt) {
      reply.code(400).send({ error: 'runId and prompt are required' })
      return
    }

    reply.raw.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache',
      Connection: 'keep-alive',
    })
    const send = (frame: object) => {
      try { reply.raw.write(`data: ${JSON.stringify(frame)}\n\n`) } catch { /* client gone */ }
    }

    send({ type: 'started', runId, skillName })
    try {
      const { result } = await runClaudeSkill({
        prompt,
        cwd: process.env.SKILLS_REPO_DIR ?? process.cwd(),
        oauthToken: process.env.CLAUDE_CODE_OAUTH_TOKEN ?? '',
        timeoutMs: Number(process.env.RUN_TIMEOUT_MS ?? 120000),
        onFrame: send,
        spawner: deps.spawner,
      })
      send({ type: 'done', runId, result })
    } catch (err) {
      send({ type: 'error', runId, message: err instanceof Error ? err.message : String(err) })
    } finally {
      reply.raw.end()
    }
  })

  return app
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npm test`
Expected: PASS (both run-route tests + prior suites green).

- [ ] **Step 5: Commit**

```bash
git add -A && git commit -m "feat(sidecar): POST /run streaming endpoint"
```

---

### Task A6: GBP skill definition + config + deploy docs

**Files:**
- Create: `claude-sidecar/.claude/skills/gbp-post-writer/SKILL.md`
- Create: `claude-sidecar/CLAUDE.md`, `claude-sidecar/.env.example`, `claude-sidecar/README.md`
- Test: `claude-sidecar/test/skill-file.test.ts`

**Interfaces:**
- Produces: on-disk `gbp-post-writer` skill discoverable by `claude` when run with `cwd` = repo root.

- [ ] **Step 1: Write the failing test** — `test/skill-file.test.ts`

```ts
import { describe, it, expect } from 'vitest'
import { readFileSync, existsSync } from 'node:fs'

describe('gbp-post-writer skill', () => {
  const path = '.claude/skills/gbp-post-writer/SKILL.md'
  it('exists', () => { expect(existsSync(path)).toBe(true) })
  it('has YAML frontmatter with name + description', () => {
    const txt = readFileSync(path, 'utf8')
    expect(txt).toMatch(/^---[\s\S]*name:\s*gbp-post-writer[\s\S]*description:[\s\S]*---/)
  })
  it('encodes the 1500-char GBP limit', () => {
    expect(readFileSync(path, 'utf8')).toContain('1,500')
  })
})
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npm test`
Expected: FAIL — file does not exist.

- [ ] **Step 3: Write `.claude/skills/gbp-post-writer/SKILL.md`**

```markdown
---
name: gbp-post-writer
description: Write a publish-ready Google Business Profile post (update, offer, or event) for a local business, following GBP length, tone, and policy rules.
---

# GBP Post Writer

Write one Google Business Profile post ready to publish. Follow every rule.

## Rules
- **Length:** ≤ 1,500 characters. Aim for 150–300 words. Put the hook in the first ~100 characters (GBP truncates the preview).
- **Structure:** hook → the value/detail → one clear call-to-action.
- **CTA button:** recommend exactly one of Google's button types that fits the intent: Learn more / Call now / Book / Order online / Buy / Sign up.
- **Local SEO:** weave the business's service + location keywords in naturally. Never keyword-stuff.
- **Policy hygiene:** no phone numbers in the body (Google rejects them), minimal emojis, no ALL-CAPS shouting, no unverifiable claims.
- **Post type:**
  - `update` — a "What's New" post.
  - `offer` — include a short validity/terms line.
  - `event` — include date/time framing.

## Output format
Return exactly:

1. The post body.
2. A line: `Suggested CTA button: <type>`
3. A line: `Character count: <n>`

No preamble, no explanation.
```

- [ ] **Step 4: Write `CLAUDE.md`, `.env.example`, `README.md`**

`CLAUDE.md`:
```markdown
# Claude Sidecar — skills runtime

This repo is the working directory for headless `claude -p` runs triggered by MagnetOS.
Skills live in `.claude/skills/`. When asked to use a skill, follow its SKILL.md exactly and return only the requested output.
```

`.env.example`:
```env
PORT=8787
SIDECAR_BEARER_TOKEN=change-me-shared-with-magnetos
CLAUDE_CODE_OAUTH_TOKEN=paste-from-claude-setup-token
SKILLS_REPO_DIR=/opt/claude-sidecar
RUN_TIMEOUT_MS=120000
```

`README.md` (deploy checklist):
```markdown
# Claude Sidecar

## One-time VPS setup (31.220.63.80)
1. `npm i -g @anthropic-ai/claude-code`
2. `claude setup-token` → paste into `.env` as CLAUDE_CODE_OAUTH_TOKEN (⚠️ expires in ~1 year — set a calendar reminder to re-run).
3. Clone this repo to `/opt/claude-sidecar`; `npm ci`.
4. Copy `.env.example` → `.env`; set SIDECAR_BEARER_TOKEN (must equal MagnetOS `CLAUDE_SIDECAR_TOKEN`).
5. Run under pm2: `pm2 start "npm start" --name claude-sidecar`.

## Expose at api.magnetos.io (no inbound port)
- Cloudflare Tunnel: `cloudflared tunnel create magnetos-sidecar`, route `api.magnetos.io` → `http://localhost:8787`, `cloudflared tunnel run`.
- Fallback (DNS not on Cloudflare): Caddy reverse proxy with auto-TLS, A record api.magnetos.io → 31.220.63.80.

## Smoke test
`curl -N -H "Authorization: Bearer $SIDECAR_BEARER_TOKEN" -H "Content-Type: application/json" -d '{"runId":"t","skillName":"gbp-post-writer","prompt":"Use the gbp-post-writer skill to write an update post for Acme Plumbing about a new water-heater service."}' https://api.magnetos.io/run`
```

- [ ] **Step 5: Run test to verify it passes**

Run: `npm test`
Expected: PASS (all suites).

- [ ] **Step 6: Commit**

```bash
git add -A && git commit -m "feat(sidecar): gbp-post-writer skill + deploy docs"
```

---

# Phase B — MagnetOS backend

### Task B1: Prisma migration — new skill type + column

**Files:**
- Modify: `prisma/schema.prisma` (`SkillType` enum ~line 1308; `Skill` model ~line 1324)

**Interfaces:**
- Produces: `SkillType.CLAUDE_CODE`; `Skill.claudeCodeSkillName: string | null` available on the generated client.

- [ ] **Step 1: Edit the enum**

In `prisma/schema.prisma`, change:
```prisma
enum SkillType {
  BUILT_IN
  PROMPT_ONLY
  HTTP
  CHAIN
  CLAUDE_CODE
}
```

- [ ] **Step 2: Add the column** to `model Skill` (next to the other type-specific fields like `httpUrlTemplate`):
```prisma
  claudeCodeSkillName String?
```

- [ ] **Step 3: Create + apply the migration**

Run: `npx prisma migrate dev --name add_claude_code_skill_type`
Expected: migration created under `prisma/migrations/…_add_claude_code_skill_type/` and applied to the shadow + dev DB; client regenerated.

- [ ] **Step 4: Verify types compile**

Run: `npx tsc --noEmit`
Expected: no errors referencing `SkillType` or `claudeCodeSkillName`.

- [ ] **Step 5: Commit**

```bash
git add prisma/schema.prisma prisma/migrations
git commit -m "feat(skills): add CLAUDE_CODE skill type + claudeCodeSkillName column"
```

---

### Task B2: Run broadcaster

**Files:**
- Create: `src/lib/agents/skills/run-broadcaster.ts`
- Test: `src/lib/agents/skills/__tests__/run-broadcaster.test.ts`

**Interfaces:**
- Produces:
  - `type RunSink = { enqueue: (chunk: Uint8Array) => void }`
  - `subscribeRun(runId: string, sink: RunSink): void`
  - `unsubscribeRun(runId: string, sink: RunSink): void`
  - `broadcastRunEvent(runId: string, event: unknown): void` — encodes `data: <json>\n\n` to every live sink for that runId; a throwing sink is auto-removed.

- [ ] **Step 1: Write the failing test**

```ts
import { subscribeRun, unsubscribeRun, broadcastRunEvent, type RunSink } from '../run-broadcaster'

const decode = (u: Uint8Array) => new TextDecoder().decode(u)

describe('run-broadcaster', () => {
  it('delivers events to subscribers of a runId', () => {
    const got: string[] = []
    const sink: RunSink = { enqueue: (c) => got.push(decode(c)) }
    subscribeRun('r1', sink)
    broadcastRunEvent('r1', { type: 'started' })
    expect(got).toHaveLength(1)
    expect(got[0]).toBe('data: {"type":"started"}\n\n')
    unsubscribeRun('r1', sink)
  })

  it('does not deliver to other runIds', () => {
    const got: string[] = []
    subscribeRun('r1', { enqueue: (c) => got.push(decode(c)) })
    broadcastRunEvent('r2', { type: 'x' })
    expect(got).toHaveLength(0)
  })

  it('drops a sink that throws', () => {
    const bad: RunSink = { enqueue: () => { throw new Error('closed') } }
    subscribeRun('r3', bad)
    expect(() => broadcastRunEvent('r3', { a: 1 })).not.toThrow()
    // second broadcast reaches nobody (sink was removed) — no throw either
    expect(() => broadcastRunEvent('r3', { a: 2 })).not.toThrow()
  })
})
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx jest src/lib/agents/skills/__tests__/run-broadcaster.test.ts`
Expected: FAIL — cannot find `../run-broadcaster`.

- [ ] **Step 3: Write `src/lib/agents/skills/run-broadcaster.ts`**

```ts
export type RunSink = { enqueue: (chunk: Uint8Array) => void }

const channels = new Map<string, Set<RunSink>>()
const encoder = new TextEncoder()

export function subscribeRun(runId: string, sink: RunSink): void {
  let set = channels.get(runId)
  if (!set) { set = new Set(); channels.set(runId, set) }
  set.add(sink)
}

export function unsubscribeRun(runId: string, sink: RunSink): void {
  const set = channels.get(runId)
  if (!set) return
  set.delete(sink)
  if (set.size === 0) channels.delete(runId)
}

export function broadcastRunEvent(runId: string, event: unknown): void {
  const set = channels.get(runId)
  if (!set) return
  const chunk = encoder.encode(`data: ${JSON.stringify(event)}\n\n`)
  for (const sink of [...set]) {
    try { sink.enqueue(chunk) } catch { set.delete(sink) }
  }
  if (set.size === 0) channels.delete(runId)
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npx jest src/lib/agents/skills/__tests__/run-broadcaster.test.ts`
Expected: PASS (3 tests).

- [ ] **Step 5: Commit**

```bash
git add src/lib/agents/skills/run-broadcaster.ts src/lib/agents/skills/__tests__/run-broadcaster.test.ts
git commit -m "feat(skills): in-memory run event broadcaster"
```

---

### Task B3: Sidecar client + executor branch

**Files:**
- Create: `src/lib/agents/skills/sidecar.ts`
- Modify: `src/lib/agents/skills/executor.ts` (add branch at ~line 70)
- Test: `src/lib/agents/skills/__tests__/sidecar.test.ts`

**Interfaces:**
- Consumes: `broadcastRunEvent` (B2); `fillTemplate` from `@/lib/agents/security/sandbox`; `SkillRunWithRelations` type (executor).
- Produces:
  - `parseSseFrames(buffer: string): { frames: object[]; rest: string }` — pulls complete `data: …\n\n` events out of an accumulating buffer.
  - `executeClaudeCodeSkill(run: SkillRunWithRelations, input: SkillInput): Promise<string>` — fills the prompt, POSTs to the sidecar, streams frames to `broadcastRunEvent(run.id, …)`, returns the `done` frame's `result`; throws on missing config / non-2xx / `error` frame / no result.

- [ ] **Step 1: Write the failing test** — `src/lib/agents/skills/__tests__/sidecar.test.ts`

```ts
import { parseSseFrames, executeClaudeCodeSkill } from '../sidecar'

const broadcasts: Array<{ runId: string; event: unknown }> = []
jest.mock('../run-broadcaster', () => ({
  broadcastRunEvent: (runId: string, event: unknown) => broadcasts.push({ runId, event }),
}))

function sseResponse(frames: object[]): Response {
  const body = frames.map((f) => `data: ${JSON.stringify(f)}\n\n`).join('')
  const stream = new ReadableStream<Uint8Array>({
    start(c) { c.enqueue(new TextEncoder().encode(body)); c.close() },
  })
  return new Response(stream, { status: 200 })
}

const run = {
  id: 'run1',
  skill: { claudeCodeSkillName: 'gbp-post-writer', promptTemplate: 'Write for {{businessName}}' },
} as any

describe('parseSseFrames', () => {
  it('extracts complete frames and keeps the remainder', () => {
    const { frames, rest } = parseSseFrames('data: {"a":1}\n\ndata: {"b":2')
    expect(frames).toEqual([{ a: 1 }])
    expect(rest).toBe('data: {"b":2')
  })
})

describe('executeClaudeCodeSkill', () => {
  beforeEach(() => { broadcasts.length = 0; process.env.CLAUDE_SIDECAR_URL = 'https://api.magnetos.io'; process.env.CLAUDE_SIDECAR_TOKEN = 'tok' })

  it('returns the done result and broadcasts frames', async () => {
    global.fetch = jest.fn().mockResolvedValue(sseResponse([
      { type: 'started', runId: 'run1' },
      { type: 'result', subtype: 'success', result: 'POST' },
      { type: 'done', runId: 'run1', result: 'POST' },
    ])) as any
    const out = await executeClaudeCodeSkill(run, { businessName: 'Acme' })
    expect(out).toBe('POST')
    expect(broadcasts.length).toBe(3)
    const body = JSON.parse((global.fetch as jest.Mock).mock.calls[0][1].body)
    expect(body.prompt).toBe('Write for Acme')
    expect(body.skillName).toBe('gbp-post-writer')
  })

  it('throws on an error frame', async () => {
    global.fetch = jest.fn().mockResolvedValue(sseResponse([
      { type: 'error', runId: 'run1', message: 'credit exhausted' },
    ])) as any
    await expect(executeClaudeCodeSkill(run, {})).rejects.toThrow(/credit exhausted/)
  })

  it('throws when the sidecar is not configured', async () => {
    delete process.env.CLAUDE_SIDECAR_URL
    await expect(executeClaudeCodeSkill(run, {})).rejects.toThrow(/not configured/)
  })
})
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx jest src/lib/agents/skills/__tests__/sidecar.test.ts`
Expected: FAIL — cannot find `../sidecar`.

- [ ] **Step 3: Write `src/lib/agents/skills/sidecar.ts`**

```ts
import { fillTemplate } from '@/lib/agents/security/sandbox'
import { broadcastRunEvent } from './run-broadcaster'
import type { Prisma } from '@prisma/client'

type SkillRunWithRelations = Prisma.SkillRunGetPayload<{ include: { skill: true; agent: true } }>
type SkillInput = Record<string, unknown>

export function parseSseFrames(buffer: string): { frames: object[]; rest: string } {
  const frames: object[] = []
  let rest = buffer
  let idx: number
  while ((idx = rest.indexOf('\n\n')) >= 0) {
    const block = rest.slice(0, idx)
    rest = rest.slice(idx + 2)
    const line = block.split('\n').find((l) => l.startsWith('data:'))
    if (!line) continue
    const json = line.slice(line.indexOf('data:') + 5).trim()
    if (!json) continue
    try { frames.push(JSON.parse(json)) } catch { /* skip */ }
  }
  return { frames, rest }
}

export async function executeClaudeCodeSkill(
  run: SkillRunWithRelations,
  input: SkillInput,
): Promise<string> {
  const skill = run.skill
  if (!skill) throw new Error('CLAUDE_CODE run has no skill')
  if (!skill.claudeCodeSkillName) throw new Error('CLAUDE_CODE skill has no claudeCodeSkillName')
  if (!skill.promptTemplate) throw new Error('CLAUDE_CODE skill has no promptTemplate')

  const url = process.env.CLAUDE_SIDECAR_URL
  const token = process.env.CLAUDE_SIDECAR_TOKEN
  if (!url || !token) {
    throw new Error('Claude Code sidecar not configured (set CLAUDE_SIDECAR_URL and CLAUDE_SIDECAR_TOKEN)')
  }

  const prompt = fillTemplate(skill.promptTemplate, input)

  const res = await fetch(`${url.replace(/\/$/, '')}/run`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({ runId: run.id, skillName: skill.claudeCodeSkillName, prompt }),
  })
  if (!res.ok || !res.body) {
    throw new Error(`Sidecar responded ${res.status} ${res.statusText}`)
  }

  const reader = res.body.getReader()
  const decoder = new TextDecoder()
  let buffer = ''
  let result: string | null = null
  let errorMessage: string | null = null

  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    buffer += decoder.decode(value, { stream: true })
    const parsed = parseSseFrames(buffer)
    buffer = parsed.rest
    for (const frame of parsed.frames) {
      broadcastRunEvent(run.id, frame)
      const rec = frame as { type?: string; result?: unknown; message?: unknown }
      if (rec.type === 'done' && typeof rec.result === 'string') result = rec.result
      if (rec.type === 'error') errorMessage = typeof rec.message === 'string' ? rec.message : 'sidecar error'
    }
  }

  if (errorMessage) throw new Error(errorMessage)
  if (result === null) throw new Error('Sidecar stream ended without a result')
  return result
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npx jest src/lib/agents/skills/__tests__/sidecar.test.ts`
Expected: PASS (5 tests).

- [ ] **Step 5: Add the executor branch** — in `src/lib/agents/skills/executor.ts`, inside `executeSkill`'s type dispatch (after the `CHAIN` branch, before the `else` that throws):

```ts
    } else if (run.skill?.skillType === 'CLAUDE_CODE') {
      const { executeClaudeCodeSkill } = await import('./sidecar')
      result = await executeClaudeCodeSkill(run, input)
```

- [ ] **Step 6: Verify types + full skills suite**

Run: `npx tsc --noEmit && npx jest src/lib/agents/skills`
Expected: no type errors; all skills tests pass.

- [ ] **Step 7: Commit**

```bash
git add src/lib/agents/skills/sidecar.ts src/lib/agents/skills/executor.ts src/lib/agents/skills/__tests__/sidecar.test.ts
git commit -m "feat(skills): CLAUDE_CODE executor branch + sidecar client"
```

---

### Task B4: SSE route for live run events

**Files:**
- Create: `src/app/api/agents/skills/runs/[runId]/events/route.ts`
- Test: `src/app/api/agents/skills/runs/[runId]/events/__tests__/route.test.ts`

**Interfaces:**
- Consumes: `subscribeRun`/`unsubscribeRun` (B2); `auth()` from `@/lib/auth` (or the app's auth export used by other routes).
- Produces: `GET` handler — 403 for non-ADMIN/MANAGER; otherwise a `text/event-stream` response whose `ReadableStream` subscribes the controller to the runId channel and unsubscribes on cancel.

- [ ] **Step 1: Write the failing test** — mock `auth` and assert gating + content type.

```ts
import { GET } from '../route'

jest.mock('@/lib/auth', () => ({ auth: jest.fn() }))
import { auth } from '@/lib/auth'

const ctx = (runId: string) => ({ params: Promise.resolve({ runId }) })

describe('GET /api/agents/skills/runs/[runId]/events', () => {
  it('403s for non-admin', async () => {
    ;(auth as jest.Mock).mockResolvedValue({ user: { id: 'u', role: 'MEMBER' } })
    const res = await GET(new Request('http://x'), ctx('r1') as any)
    expect(res.status).toBe(403)
  })

  it('streams for admin', async () => {
    ;(auth as jest.Mock).mockResolvedValue({ user: { id: 'u', role: 'ADMIN' } })
    const res = await GET(new Request('http://x'), ctx('r1') as any)
    expect(res.status).toBe(200)
    expect(res.headers.get('content-type')).toContain('text/event-stream')
    await res.body?.cancel()
  })
})
```

> Note: confirm the auth import path/shape against a sibling route (e.g. `src/app/api/agents/queue/events/route.ts`). If that route imports `auth` from a different module, match it and update the mock target accordingly.

- [ ] **Step 2: Run test to verify it fails**

Run: `npx jest src/app/api/agents/skills/runs`
Expected: FAIL — cannot find `../route`.

- [ ] **Step 3: Write the route**

```ts
import { auth } from '@/lib/auth'
import { subscribeRun, unsubscribeRun, type RunSink } from '@/lib/agents/skills/run-broadcaster'

export const dynamic = 'force-dynamic'

export async function GET(_req: Request, ctx: { params: Promise<{ runId: string }> }) {
  const session = await auth()
  const role = (session?.user as { role?: string } | undefined)?.role
  if (!session?.user?.id || (role !== 'ADMIN' && role !== 'MANAGER')) {
    return new Response('Forbidden', { status: 403 })
  }
  const { runId } = await ctx.params
  const encoder = new TextEncoder()

  let sink: RunSink
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      sink = { enqueue: (chunk) => controller.enqueue(chunk) }
      subscribeRun(runId, sink)
      controller.enqueue(encoder.encode(`data: ${JSON.stringify({ type: 'subscribed', runId })}\n\n`))
    },
    cancel() { if (sink) unsubscribeRun(runId, sink) },
  })

  return new Response(stream, {
    headers: {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache',
      Connection: 'keep-alive',
    },
  })
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npx jest src/app/api/agents/skills/runs`
Expected: PASS (2 tests).

- [ ] **Step 5: Commit**

```bash
git add src/app/api/agents/skills/runs
git commit -m "feat(skills): SSE route for live run events"
```

---

# Phase C — MagnetOS UI + seed

### Task C1: SkillBuilder support for CLAUDE_CODE

**Files:**
- Modify: `src/actions/agents/skills.ts` (`skillSchema` + create/update mapping)
- Modify: `src/components/agents/SkillBuilder.tsx`
- Test: `src/actions/agents/__tests__/skills-claude-code.test.ts` (validation only)

**Interfaces:**
- Consumes: existing `createSkill`/`updateSkill`.
- Produces: `createSkill`/`updateSkill` accept + persist `claudeCodeSkillName`; reject `CLAUDE_CODE` without it.

- [ ] **Step 1: Extend `skillSchema` in `src/actions/agents/skills.ts`** — add the field and a cross-field refine (place next to the existing type-specific fields; keep the exact existing `z` import):

```ts
  claudeCodeSkillName: z.string().trim().optional(),
```
And after the object is defined, add (or extend an existing `.superRefine`):
```ts
  .superRefine((val, ctx) => {
    if (val.skillType === 'CLAUDE_CODE' && !val.claudeCodeSkillName) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['claudeCodeSkillName'],
        message: 'Claude Code skill name is required for CLAUDE_CODE skills' })
    }
  })
```

- [ ] **Step 2: Persist the field** — in both `createSkill` and `updateSkill`, include `claudeCodeSkillName: data.claudeCodeSkillName ?? null` in the Prisma `data` object.

- [ ] **Step 3: Write the failing validation test**

```ts
import { createSkill } from '@/actions/agents/skills'
jest.mock('@/lib/role-guards', () => ({ requireAdminOrManager: jest.fn() }))

describe('createSkill CLAUDE_CODE validation', () => {
  it('rejects CLAUDE_CODE without claudeCodeSkillName', async () => {
    const res = await createSkill({
      name: 'x', displayName: 'X', description: 'desc', skillType: 'CLAUDE_CODE',
      inputSchema: [], // minimal
    } as any)
    expect('error' in res).toBe(true)
  })
})
```
> Adjust the mock target to whatever module `requireAdminOrManager` lives in (per the spec it's `src/lib/role-guards.ts`). If `createSkill` reaches Prisma before validation, ensure the invalid case fails at the schema step (it should, since parsing happens first).

- [ ] **Step 4: Run test to verify it fails, then implement, then passes**

Run: `npx jest src/actions/agents/__tests__/skills-claude-code.test.ts`
Iterate until PASS.

- [ ] **Step 5: Add the UI field in `SkillBuilder.tsx`**

- In the skill-type selector, add the option:
```tsx
<option value="CLAUDE_CODE">Claude Code (sidecar)</option>
```
- Add a conditional field block rendered when the selected type is `CLAUDE_CODE` (mirror how the HTTP/CHAIN type-specific sections are conditionally rendered):
```tsx
{skillType === 'CLAUDE_CODE' && (
  <div className="space-y-2">
    <label className="text-sm font-medium">Claude Code skill name</label>
    <input
      value={claudeCodeSkillName}
      onChange={(e) => setClaudeCodeSkillName(e.target.value)}
      placeholder="gbp-post-writer"
      className="w-full rounded-md border border-border/60 bg-background px-3 py-2 text-sm"
    />
    <p className="text-xs text-muted-foreground">
      Name of the skill in the sidecar's <code>.claude/skills/</code>. The prompt template below is sent to it.
    </p>
  </div>
)}
```
- Add `claudeCodeSkillName` to the component's form state (default from the loaded skill) and include it in the payload passed to `createSkill`/`updateSkill`.

- [ ] **Step 6: Verify types**

Run: `npx tsc --noEmit`
Expected: clean.

- [ ] **Step 7: Commit**

```bash
git add src/actions/agents/skills.ts src/components/agents/SkillBuilder.tsx src/actions/agents/__tests__/skills-claude-code.test.ts
git commit -m "feat(skills): SkillBuilder support for CLAUDE_CODE type"
```

---

### Task C2: Live run panel on the skill edit page

**Files:**
- Create: `src/components/agents/SkillLiveRunPanel.tsx`
- Modify: `src/app/(dashboard)/agents/skills/[skillId]/edit/page.tsx` (mount panel for CLAUDE_CODE skills)

**Interfaces:**
- Consumes: `getClients()` (`@/actions/agents/clients`), `runSkill()` (`@/actions/agents/skills`), the SSE route `/api/agents/skills/runs/[runId]/events`, `SkillVariable`.
- Produces: a client-side panel: client `<select>` + one input per `inputSchema` field + Run button → `runSkill` → `EventSource` renders live frames + final result.

- [ ] **Step 1: Write `SkillLiveRunPanel.tsx`**

```tsx
'use client'

import { useEffect, useState } from 'react'
import { getClients } from '@/actions/agents/clients'
import { runSkill } from '@/actions/agents/skills'
import type { SkillVariable } from '@/actions/agents/skills'

type ClientOpt = { id: string; name: string }

export function SkillLiveRunPanel({
  skillId,
  inputSchema,
}: {
  skillId: string
  inputSchema: SkillVariable[]
}) {
  const [clients, setClients] = useState<ClientOpt[]>([])
  const [clientId, setClientId] = useState('')
  const [values, setValues] = useState<Record<string, string>>({})
  const [log, setLog] = useState<string[]>([])
  const [result, setResult] = useState('')
  const [running, setRunning] = useState(false)

  useEffect(() => {
    getClients().then((rows) =>
      setClients(rows.map((r: { id: string; name: string }) => ({ id: r.id, name: r.name }))),
    )
  }, [])

  const run = async () => {
    if (!clientId) return
    setRunning(true); setLog([]); setResult('')
    const input: Record<string, unknown> = {}
    for (const f of inputSchema) input[f.name] = values[f.name] ?? ''
    const res = await runSkill({ skillId, clientId, input })
    const runId = (res as { skillRunId: string }).skillRunId
    const es = new EventSource(`/api/agents/skills/runs/${runId}/events`)
    es.onmessage = (e) => {
      const frame = JSON.parse(e.data) as { type?: string; result?: string; message?: string; message_?: unknown }
      if (frame.type === 'done') { setResult(frame.result ?? ''); es.close(); setRunning(false) }
      else if (frame.type === 'error') { setResult(`Error: ${frame.message ?? 'failed'}`); es.close(); setRunning(false) }
      else setLog((l) => [...l, JSON.stringify(frame)])
    }
    es.onerror = () => { es.close(); setRunning(false) }
  }

  return (
    <div className="space-y-4 rounded-2xl border border-border/60 p-4">
      <h3 className="text-sm font-semibold tracking-tight">Run (live)</h3>
      <select
        value={clientId}
        onChange={(e) => setClientId(e.target.value)}
        className="w-full rounded-md border border-border/60 bg-background px-3 py-2 text-sm"
      >
        <option value="">Select a client…</option>
        {clients.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
      </select>
      {inputSchema.map((f) => (
        <div key={f.name} className="space-y-1">
          <label className="text-xs font-medium">{f.name}{f.required ? ' *' : ''}</label>
          <input
            value={values[f.name] ?? ''}
            onChange={(e) => setValues((v) => ({ ...v, [f.name]: e.target.value }))}
            placeholder={f.description ?? ''}
            className="w-full rounded-md border border-border/60 bg-background px-3 py-2 text-sm"
          />
        </div>
      ))}
      <button
        onClick={run}
        disabled={running || !clientId}
        className="rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground disabled:opacity-50"
      >
        {running ? 'Running…' : 'Run'}
      </button>
      {log.length > 0 && (
        <pre className="max-h-40 overflow-auto rounded-md bg-muted/40 p-2 text-xs">{log.join('\n')}</pre>
      )}
      {result && (
        <div className="whitespace-pre-wrap rounded-md border border-border/60 p-3 text-sm">{result}</div>
      )}
    </div>
  )
}
```
> If `getClients()`'s returned rows use a different display field than `name`, adjust the mapping in the `useEffect`.

- [ ] **Step 2: Mount it on the edit page** — in `src/app/(dashboard)/agents/skills/[skillId]/edit/page.tsx`, when the loaded skill's `skillType === 'CLAUDE_CODE'`, render `<SkillLiveRunPanel skillId={skill.id} inputSchema={skill.inputSchema as SkillVariable[]} />` (in the same area the Test Run panel renders for other types).

- [ ] **Step 3: Verify types**

Run: `npx tsc --noEmit`
Expected: clean.

- [ ] **Step 4: Manual verification (both themes)**

Start the app (`npm run dev`) and the sidecar; open the GBP skill edit page (after Task C3 seeds it), pick a client, fill inputs, Run. Confirm: frames stream into the log, the final post renders, and it looks right in **light and dark mode**.

- [ ] **Step 5: Commit**

```bash
git add src/components/agents/SkillLiveRunPanel.tsx "src/app/(dashboard)/agents/skills/[skillId]/edit/page.tsx"
git commit -m "feat(skills): live run panel for CLAUDE_CODE skills"
```

---

### Task C3: Seed the GBP-post-writer skill row

**Files:**
- Create: `scripts/seed-gbp-skill.ts`

**Interfaces:**
- Produces: an idempotent `Skill` row (`name: "gbp-post-writer"`) of type `CLAUDE_CODE`.

- [ ] **Step 1: Write `scripts/seed-gbp-skill.ts`**

```ts
import prisma from '@/lib/prisma'

async function main() {
  const inputSchema = [
    { name: 'businessName', type: 'string', required: true, description: 'Business/client name' },
    { name: 'postType', type: 'string', required: true, description: 'update | offer | event' },
    { name: 'topic', type: 'string', required: true, description: 'What the post is about' },
    { name: 'keywords', type: 'string', required: false, description: 'Target keywords / service area' },
    { name: 'callToAction', type: 'string', required: false, description: 'Preferred CTA button' },
  ]
  const promptTemplate =
    'Use the gbp-post-writer skill to write a Google Business Profile {{postType}} post for {{businessName}}. ' +
    'Topic: {{topic}}. Target keywords / service area: {{keywords}}. Preferred call-to-action: {{callToAction}}. ' +
    'Return the post body, a suggested CTA button, and the character count.'

  await prisma.skill.upsert({
    where: { name: 'gbp-post-writer' },
    update: { skillType: 'CLAUDE_CODE', claudeCodeSkillName: 'gbp-post-writer', promptTemplate, inputSchema },
    create: {
      name: 'gbp-post-writer',
      displayName: 'GBP Post Writer',
      description: 'Write a publish-ready Google Business Profile post (update/offer/event) for a client via the Claude Code sidecar.',
      skillType: 'CLAUDE_CODE',
      claudeCodeSkillName: 'gbp-post-writer',
      promptTemplate,
      inputSchema,
      enabled: true,
    },
  })
  console.log('Seeded gbp-post-writer skill')
}

main().then(() => process.exit(0)).catch((e) => { console.error(e); process.exit(1) })
```

- [ ] **Step 2: Run the seed**

Run: `npx tsx scripts/seed-gbp-skill.ts`
Expected: `Seeded gbp-post-writer skill`; the row appears at `/agents/skills`.

- [ ] **Step 3: Commit**

```bash
git add scripts/seed-gbp-skill.ts
git commit -m "feat(skills): seed gbp-post-writer skill row"
```

---

# Phase D — Wiring & end-to-end verification

### Task D1: Environment + deploy wiring

**Files:** none (config only)

- [ ] **Step 1: MagnetOS env (Railway)** — set:
```env
CLAUDE_SIDECAR_URL=https://api.magnetos.io
CLAUDE_SIDECAR_TOKEN=<shared secret>
```
- [ ] **Step 2: Deploy the sidecar** per `claude-sidecar/README.md` (npm i -g claude-code, `claude setup-token`, pm2, Cloudflare Tunnel → `api.magnetos.io`). Ensure `SIDECAR_BEARER_TOKEN` == `CLAUDE_SIDECAR_TOKEN`.
- [ ] **Step 3: Smoke-test the sidecar** with the `curl -N` command in the README; confirm SSE frames stream and a `done` frame with a real GBP post arrives.
- [ ] **Step 4: Calendar reminder** — set one ~11 months out to re-run `claude setup-token` before the OAuth token expires.

### Task D2: Full end-to-end run

- [ ] **Step 1:** With MagnetOS + sidecar live, open `/agents/skills/<gbp id>/edit`, pick a client, fill `businessName`/`postType`/`topic`, Run.
- [ ] **Step 2:** Confirm frames stream live into the panel and the final post renders.
- [ ] **Step 3:** Confirm a `SkillRun` row persisted `COMPLETED` with the post in `output` and a `durationMs` (and `costCents` null).
- [ ] **Step 4:** Verify **light + dark mode** rendering of the panel.
- [ ] **Step 5:** Failure path — stop the sidecar, Run again, confirm the run records `FAILED` with a clear error and the UI shows it.

---

## Self-Review

**Spec coverage:**
- §3 Sidecar → Tasks A1–A6. ✅
- §4.1 schema → B1. §4.2 executor branch → B3. §4.3 broadcaster + SSE route → B2, B4. §4.4 UI → C1, C2. ✅
- §5 GBP skill (SKILL.md + Skill row) → A6, C3. ✅
- §7 security (bearer, TLS/tunnel, token expiry) → A2, A6, D1. ✅
- §8 env → B3 (reads), D1 (sets). ✅
- §9 error handling (unreachable/non-2xx/error frame/config gap) → B3 tests + D2 step 5. ✅
- §10 testing → per-task TDD + D2 manual. ✅

**Placeholder scan:** No TBD/TODO. The two "adjust to match existing" notes (auth import path in B4; client display field in C2) are explicit verification instructions with a concrete default, not deferred work.

**Type consistency:** `Spawner`/`ChildLike` (A4) reused in A5 tests. `RunSink`/`subscribeRun`/`broadcastRunEvent` consistent across B2→B3→B4. `executeClaudeCodeSkill(run, input) → Promise<string>` matches the `result: unknown` slot in `executeSkill` (B3). `claudeCodeSkillName` consistent across B1/C1/C3. `runSkill(...) → { skillRunId }` used in C2 matches the action. ✅

**Known assumptions to confirm during execution (not blockers):**
1. Auth module path for route handlers (B4) — match the sibling `queue/events` route.
2. `getClients()` row display field (C2).
3. `skillSchema` shape when adding the refine (C1) — additive.
