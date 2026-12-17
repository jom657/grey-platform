/** @jest-environment node */
// Our team's own agent chats and work must never reach an agency. Every file that reads or writes
// the five agent models goes through ../visibility, or is listed here with the reason it doesn't.
// A new file that does neither fails this test.
import fs from 'fs'
import path from 'path'

const SRC = path.resolve(__dirname, '../../..')

/** Engine and worker code. It runs after the check, for a row or run that was already allowed. */
const NOT_FOR_A_VIEWER: Record<string, string> = {
  'lib/agency-agents/actions/run.ts': 'runs an action by id; agency-agent-work.ts found the row through ownRow first',
  'lib/agency-agents/deliver.ts': 'saves or decides work by id; agency-agent-work.ts found the row through ownRow first',
  'lib/agency-agents/run-files.ts': "reads the run files of a row an executor or deliver.ts already holds",
  'lib/agency-agents/queue.ts': 'fails a queued reply by its message id; no viewer',
  'lib/agency-agents/worker.ts': 'picks up a queued reply by its message id; no viewer',
  'lib/agency-agents/chat-run.ts': 'runs one reply, in the worker; no viewer',
  'lib/agency-agents/mcp/image-tools.ts': "a run's tool: only the files of its own chat",
  'lib/agency-agents/mcp/propose-tools.ts': "a run's tool: only creates work",
  'lib/retention/rules.ts': 'nightly deletion of old rows; returns no row to anyone',
}

/**
 * Run tools that read work beyond their own chat. They need runSees(), and can't have it until the
 * run token carries the access level (one-agent plan 2, Task 5). Task 5 must empty this list.
 */
const UNTIL_RUN_TOKEN_HAS_ACCESS: Record<string, string> = {
  'lib/agency-agents/mcp/action-tools.ts': 'the "already waiting" check on Business Profile updates',
  'lib/agency-agents/mcp/data-tools.ts': 'list_past_work',
}

const LISTED = { ...NOT_FOR_A_VIEWER, ...UNTIL_RUN_TOKEN_HAS_ACCESS }

// The Prisma models, their relation names (agentChats, ...) and raw SQL on their tables.
const MODELS = /\bagent(?:Chat|ChatMessage|File|Deliverable|Proposal)s?\b|\b(?:FROM|JOIN|INTO|UPDATE)\s+\\?"Agent(?:Chat|ChatMessage|File|Deliverable|Proposal)\\?"/
const IMPORTS_VISIBILITY = /import\s+\{[^}]+\}\s+from\s+["'](?:@\/lib\/agency-agents|\.)\/visibility["']/

function walk(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name)
    if (e.isDirectory()) return e.name === '__tests__' || e.name === 'generated' ? [] : walk(p)
    return /\.tsx?$/.test(e.name) && !/\.test\.tsx?$/.test(e.name) ? [p] : []
  })
}

const rel = (f: string) => path.relative(SRC, f).replace(/\\/g, '/')
/** The file without its comments, so a comment can't count as a read or as a check. */
const code = (file: string) =>
  fs.readFileSync(path.join(SRC, file), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '')

const touching = walk(SRC).map(rel).filter((f) => f !== 'lib/agency-agents/visibility.ts' && MODELS.test(code(f)))

describe('every file that touches agent chats and work goes through visibility.ts', () => {
  it('finds the files (the search works)', () => {
    expect(touching).toEqual(
      expect.arrayContaining([
        'actions/agency-agent-chat.ts',
        'actions/agency-agent-work.ts',
        'app/api/agency-agents/chats/[chatId]/events/route.ts',
        'app/api/agency-agents/files/[fileId]/route.ts',
        'lib/agency-agents/chat-read.ts',
      ]),
    )
  })

  it.each(touching)('%s', (file) => {
    // A listed file that starts using visibility.ts comes off the list.
    expect(IMPORTS_VISIBILITY.test(code(file)) ? !(file in LISTED) : file in LISTED).toBe(true)
  })

  it('lists no file that no longer touches them', () => {
    expect(Object.keys(LISTED).filter((f) => !touching.includes(f))).toEqual([])
  })
})

/** Exported functions and the text of each one's body (up to the next export). */
function exportedFunctions(src: string): { name: string; body: string }[] {
  const hits = [...src.matchAll(/export\s+(?:async\s+)?(?:function|const)\s+(\w+)/g)]
  return hits.map((m, i) => ({ name: m[1], body: src.slice(m.index!, hits[i + 1]?.index ?? src.length) }))
}

describe('every portal entry point filters by the viewer', () => {
  const SEES = /\b(?:visibleWork|visibleInChat)\(/

  const entries = [
    'actions/agency-agent-chat.ts',
    'actions/agency-agent-work.ts',
    'app/api/agency-agents/chats/[chatId]/events/route.ts',
    'app/api/agency-agents/files/[fileId]/route.ts',
  ].flatMap((file) =>
    exportedFunctions(code(file))
      .filter((fn) => fn.name !== 'dynamic') // route config
      .map((fn) => [file, fn.name, fn.body] as const),
  )

  it.each(entries)('%s: %s', (_file, name, body) => {
    if (name === 'getAgentUsage') expect(body).not.toMatch(MODELS) // counts per agency, no chat or work
    else if (name === 'createAgentChat') expect(body).toMatch(/\baccess: accessFor\(|\baccess = accessFor\(/)
    else expect(SEES.test(body) || /\bownRow\(/.test(body)).toBe(true)
  })

  it('ownRow filters each kind of row it finds', () => {
    const src = code('actions/agency-agent-work.ts')
    const body = src.slice(src.indexOf('async function ownRow('), src.indexOf('export async function'))
    const lookups = body.split('.findFirst(').slice(1)
    expect(lookups).toHaveLength(3)
    for (const l of lookups) expect(l.slice(0, l.indexOf('select:'))).toMatch(SEES)
  })
})
