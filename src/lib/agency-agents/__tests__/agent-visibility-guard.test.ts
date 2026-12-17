/** @jest-environment node */
// Our team's own agent chats and work must never reach an agency. This test reads the source (as
// TypeScript sees it, so comments and strings can't fool it) and fails when:
// - a file names one of the five agent models and never calls a filter from ../visibility,
// - a run's tool (mcp/*) does anything but create on one without runSees() in that call's own `where`,
// - a file imports the loaders or the engine that work on such rows and isn't listed for it,
// - a portal action or route finds its row without the filter,
// - a file other than chat-read.ts uses liveTeamWork, the exception for our team's live work.
// A file that rightly does one of these is listed below with the reason.
import fs from 'fs'
import path from 'path'
import ts from 'typescript'

const SRC = path.resolve(__dirname, '../../..')

// ---- the lists -----------------------------------------------------------------------------------

/** Files that name the models without a filter: engine and worker code that runs after the check. */
const NOT_FOR_A_VIEWER: Record<string, string> = {
  'lib/agency-agents/actions/run.ts': 'runs an action by id; agency-agent-work.ts found the row with the filter first',
  'lib/agency-agents/deliver.ts': 'saves or decides work by id; agency-agent-work.ts found the row with the filter first',
  'lib/agency-agents/run-files.ts': 'reads the run files of a row an executor or deliver.ts already holds',
  'lib/agency-agents/queue.ts': 'fails a queued reply by its message id; no viewer',
  'lib/agency-agents/worker.ts': 'picks up a queued reply by its message id; no viewer',
  'lib/agency-agents/chat-run.ts': 'runs one reply, in the worker; no viewer',
  'lib/retention/rules.ts': 'nightly deletion of old rows; returns no row to anyone',
  'lib/tenant/db.ts': 'tenantDb itself: names AgentChat to scope it to the agency; callers add the viewer',
  'lib/tenant/model-paths.ts': 'the map of models to their agency; reads nothing',
}

/**
 * Who may import (values, not types) the modules that read or act on rows. All but chat-read trust
 * the id they get, so a new importer must first find the row with the viewer's filter. Add it here
 * only once it does.
 */
const IMPORTERS: Record<string, string[]> = {
  'lib/agency-agents/chat-read': ['actions/agency-agent-chat.ts', 'app/api/agency-agents/files/[fileId]/route.ts'],
  'lib/agency-agents/deliver': [
    'actions/agency-agent-work.ts',
    'lib/agency-agents/actions/executors/drive.ts',
    'lib/agency-agents/actions/executors/wordpress.ts',
  ],
  'lib/agency-agents/actions/run': ['actions/agency-agent-work.ts', 'lib/agency-agents/chat-read.ts'],
  'lib/agency-agents/run-files': [
    'lib/agency-agents/actions/executors/gbp.ts',
    'lib/agency-agents/actions/executors/social.ts',
    'lib/agency-agents/chat-read.ts',
    'lib/agency-agents/chat-run.ts',
    'lib/agency-agents/deliver.ts',
  ],
}

/** The portal's entry points: every exported function is checked. */
const ENTRIES = [
  'actions/agency-agent-chat.ts',
  'actions/agency-agent-work.ts',
  'app/api/agency-agents/chats/[chatId]/events/route.ts',
  'app/api/agency-agents/files/[fileId]/route.ts',
]

const VISIBILITY = 'lib/agency-agents/visibility'
const CHAT_READ = 'lib/agency-agents/chat-read'
const RUN_TOOLS = 'lib/agency-agents/mcp/'
const FILTERS = ['visibleWork', 'visibleInChat', 'runSees']
/** Lets TEAM rows through, so it isn't a filter: only chat-read.ts may use it, which then checks each is really out. */
const LIVE_TEAM = 'liveTeamWork'
/** Loaders in chat-read.ts that build the filter from the viewer they are given (checked below). */
const LOADERS = ['loadChatView', 'loadClientActions', 'loadAgentAction', 'loadClientDeliverables', 'isLiveTeamImage']

// ---- reading the source --------------------------------------------------------------------------

const parse = (file: string, src: string) =>
  ts.createSourceFile(file, src, ts.ScriptTarget.Latest, true, file.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS)

/** Is there a node in this tree that passes? Comments aren't nodes. */
function some(node: ts.Node, test: (n: ts.Node) => boolean): boolean {
  return test(node) || ts.forEachChild(node, (c) => some(c, test) || undefined) === true
}

const MODEL = /^agent(?:Chat|ChatMessage|File|Deliverable|Proposal)s?$/
const TABLE = /(?:^|")Agent(?:Chat|ChatMessage|File|Deliverable|Proposal)(?:"|$)/

/** Names a model (db.agentChat, db["agentChat"], the relation agentChats) or its table in a string (raw SQL). */
const namesModel = (node: ts.Node) => some(node, isModelName)

function isModelName(n: ts.Node): n is ts.Identifier | ts.LiteralLikeNode {
  if (ts.isIdentifier(n)) return MODEL.test(n.text)
  const text = ts.isStringLiteralLike(n) || ts.isTemplateHead(n) || ts.isTemplateMiddleOrTemplateTail(n) ? n.text : null
  return text !== null && (MODEL.test(text) || TABLE.test(text))
}

type Import = { module: string; names: Map<string, string> }

/** The modules a file imports values from, as paths under src, with local name -> imported name. */
function valueImports(file: string, sf: ts.SourceFile): Import[] {
  const out: Import[] = []
  const add = (spec: ts.Node | undefined, names = new Map<string, string>()) => {
    if (!spec || !ts.isStringLiteralLike(spec)) return
    const p = spec.text.startsWith('@/') ? spec.text.slice(2) : path.posix.join(path.posix.dirname(file), spec.text)
    out.push({ module: p.replace(/\.[jt]sx?$/, ''), names })
  }
  some(sf, (n) => {
    if (ts.isImportDeclaration(n)) {
      const named = n.importClause?.namedBindings
      const values = named && ts.isNamedImports(named) ? named.elements.filter((e) => !e.isTypeOnly) : []
      const onlyTypes =
        n.importClause?.isTypeOnly || (!n.importClause?.name && !!named && ts.isNamedImports(named) && values.length === 0)
      if (!onlyTypes) add(n.moduleSpecifier, new Map(values.map((e) => [e.name.text, (e.propertyName ?? e.name).text])))
    } else if (ts.isExportDeclaration(n) && n.moduleSpecifier) {
      const named = n.exportClause && ts.isNamedExports(n.exportClause) ? n.exportClause.elements : null
      if (!n.isTypeOnly && !named?.every((e) => e.isTypeOnly)) add(n.moduleSpecifier)
    } else if (ts.isExternalModuleReference(n)) {
      add(n.expression)
    } else if (ts.isCallExpression(n)) {
      const dynamic = n.expression.kind === ts.SyntaxKind.ImportKeyword || (ts.isIdentifier(n.expression) && n.expression.text === 'require')
      if (dynamic) add(n.arguments[0])
    }
    return false
  })
  return out
}

/** The local names under which a file has these functions of a module. */
const localNames = (imports: Import[], module: string, functions: string[]) =>
  new Set(imports.filter((i) => i.module === module).flatMap((i) => [...i.names].filter(([, name]) => functions.includes(name)).map(([local]) => local)))

const calls = (node: ts.Node, names: Set<string>) =>
  some(node, (n) => ts.isCallExpression(n) && ts.isIdentifier(n.expression) && names.has(n.expression.text))

/** In a run's tool: every mention of a model that isn't a create, or a call with runSees() in its own `where`. */
function unfilteredReads(sf: ts.SourceFile, runSees: Set<string>): string[] {
  const out: string[] = []
  some(sf, (n) => {
    if (!isModelName(n)) return false
    const method = n.parent.parent // db.agentChat.findMany
    const call = method?.parent
    const called = ts.isPropertyAccessExpression(method) && method.expression === n.parent && ts.isCallExpression(call) && call.expression === method
    const args = called ? call.arguments[0] : undefined
    const where = args && ts.isObjectLiteralExpression(args) ? args.properties.find((p) => p.name?.getText(sf) === 'where') : undefined
    const ok = called && (method.name.text.startsWith('create') || (!!where && calls(where, runSees)))
    if (!ok) out.push(`line ${sf.getLineAndCharacterOfPosition(n.getStart(sf)).line + 1}: ${n.text} without runSees() in its where`)
    return false
  })
  return out
}

type Fn = { name: string; node: ts.Node | null }

/** Every function a file exports, each with its own code only. `node` is null when it lives in another file. */
function exportedFunctions(sf: ts.SourceFile): Fn[] {
  const exported = (n: ts.Node) => ts.canHaveModifiers(n) && !!ts.getModifiers(n)?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword)
  const isFunction = (n: ts.Node) => ts.isFunctionDeclaration(n) || some(n, (c) => ts.isArrowFunction(c) || ts.isFunctionExpression(c))
  const local = new Map<string, ts.Node>()
  const out: Fn[] = []
  for (const st of sf.statements) {
    if (ts.isFunctionDeclaration(st)) {
      if (st.name) local.set(st.name.text, st)
      if (exported(st)) out.push({ name: st.name?.text ?? 'default', node: st })
    } else if (ts.isVariableStatement(st)) {
      for (const d of st.declarationList.declarations) {
        if (!isFunction(d)) continue
        local.set(d.name.getText(sf), d)
        if (exported(st)) out.push({ name: d.name.getText(sf), node: d })
      }
    }
  }
  for (const st of sf.statements) {
    if (ts.isExportAssignment(st)) {
      const e = st.expression
      if (ts.isIdentifier(e) ? local.has(e.text) : isFunction(e)) out.push({ name: 'default', node: ts.isIdentifier(e) ? local.get(e.text)! : e })
    } else if (ts.isExportDeclaration(st) && !st.isTypeOnly) {
      if (!st.exportClause || !ts.isNamedExports(st.exportClause)) out.push({ name: '*', node: null })
      else
        for (const e of st.exportClause.elements) {
          const node = local.get((e.propertyName ?? e.name).text) ?? null
          if (!e.isTypeOnly && (node || st.moduleSpecifier)) out.push({ name: e.name.text, node })
        }
    }
  }
  return out
}

// ---- the rules -----------------------------------------------------------------------------------

/** Everything this file does wrong. `file` is its path under src. */
function problems(file: string, src: string): string[] {
  const sf = parse(file, src)
  const imports = valueImports(file, sf)
  const filters = localNames(imports, VISIBILITY, FILTERS)
  const filtered = calls(sf, filters)
  const out: string[] = []

  if (file.startsWith(RUN_TOOLS)) {
    out.push(...unfilteredReads(sf, localNames(imports, VISIBILITY, ['runSees'])))
  } else if (file !== `${VISIBILITY}.ts` && namesModel(sf)) {
    if (!filtered && !(file in NOT_FOR_A_VIEWER)) out.push('names an agent model without calling a filter from visibility.ts')
    if (filtered && file in NOT_FOR_A_VIEWER) out.push('is on a reason list but uses the filter now: take it off')
  }

  if (file !== `${VISIBILITY}.ts` && file !== `${CHAT_READ}.ts`) {
    const named = some(sf, (n) => (ts.isIdentifier(n) || ts.isStringLiteralLike(n)) && n.text === LIVE_TEAM)
    if (named) out.push(`uses ${LIVE_TEAM}: only chat-read.ts may, which then checks that the work is really out`)
  }

  for (const [module, allowed] of Object.entries(IMPORTERS)) {
    if (imports.some((i) => i.module === module) && !allowed.includes(file)) out.push(`imports ${module} and isn't listed for it`)
  }

  if (ENTRIES.includes(file)) {
    const creators = localNames(imports, VISIBILITY, ['accessFor'])
    const through = localNames(imports, CHAT_READ, LOADERS)
    if (sf.statements.some((s) => ts.isFunctionDeclaration(s) && s.name?.text === 'ownRow')) through.add('ownRow')
    for (const { name, node } of exportedFunctions(sf)) {
      const ok =
        node !== null &&
        (name === 'getAgentUsage'
          ? !namesModel(node) // counts per agency, no chat or work
          : name === 'createAgentChat'
            ? calls(node, creators) // makes a chat, finds none
            : calls(node, filters) || (!namesModel(node) && calls(node, through)))
      if (!ok) out.push(`${name} doesn't filter by the viewer`)
    }
  }
  return out
}

// ---- the repo ------------------------------------------------------------------------------------

function walk(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name)
    if (e.isDirectory()) return e.name === '__tests__' || e.name === 'generated' ? [] : walk(p)
    return /\.tsx?$/.test(e.name) && !/\.test\.tsx?$/.test(e.name) ? [p] : []
  })
}

const read = (file: string) => fs.readFileSync(path.join(SRC, file), 'utf8')
// Only files whose raw text holds one of these words can break a rule; the rest aren't parsed.
const WORTH_PARSING = /agent(?:Chat|File|Deliverable|Proposal)|Agent(?:Chat|File|Deliverable|Proposal)|chat-read|deliver|run|liveTeamWork/
const files = walk(SRC)
  .map((f) => path.relative(SRC, f).replace(/\\/g, '/'))
  .filter((f) => WORTH_PARSING.test(read(f)))

describe('agent chats and work in the repo', () => {
  it('no file breaks a rule', () => {
    expect(files.flatMap((f) => problems(f, read(f)).map((p) => `${f}: ${p}`))).toEqual([])
  })

  it('the lists hold no file that no longer needs its place', () => {
    const naming = files.filter((f) => namesModel(parse(f, read(f))))
    expect(Object.keys(NOT_FOR_A_VIEWER).filter((f) => !naming.includes(f))).toEqual([])
    for (const [module, allowed] of Object.entries(IMPORTERS)) {
      expect([module, allowed.filter((f) => !valueImports(f, parse(f, read(f))).some((i) => i.module === module))]).toEqual([module, []])
    }
  })

  it('finds every exported function of the entry points', () => {
    const names = Object.fromEntries(ENTRIES.map((f) => [f, exportedFunctions(parse(f, read(f))).length]))
    expect(Object.values(names)).toEqual([9, 9, 1, 1])
  })

  it('ownRow filters each kind of row it finds', () => {
    const file = 'actions/agency-agent-work.ts'
    const sf = parse(file, read(file))
    const filters = localNames(valueImports(file, sf), VISIBILITY, FILTERS)
    const ownRow = sf.statements.find((s) => ts.isFunctionDeclaration(s) && s.name?.text === 'ownRow')!
    const lookups: boolean[] = []
    some(ownRow, (n) => {
      if (ts.isCallExpression(n) && ts.isPropertyAccessExpression(n.expression) && n.expression.name.text === 'findFirst') lookups.push(calls(n.arguments[0], filters))
      return false
    })
    expect(lookups).toEqual([true, true, true])
  })

  it('every chat-read function that reads a model takes the viewer and filters by them', () => {
    const file = `${CHAT_READ}.ts`
    const sf = parse(file, read(file))
    const filters = localNames(valueImports(file, sf), VISIBILITY, FILTERS)
    const liveTeam = localNames(valueImports(file, sf), VISIBILITY, [LIVE_TEAM])
    const readers = exportedFunctions(sf).filter((f) => f.node && namesModel(f.node))
    // failStaleRuns marks a stuck reply failed by chat id and returns a count; its callers found the chat first.
    expect(readers.map((f) => f.name).sort()).toEqual([...LOADERS, 'failStaleRuns'].sort())
    for (const { name, node } of readers) {
      if (name === 'failStaleRuns') continue
      const takesViewer = (node as ts.FunctionDeclaration).parameters.some((p) => p.type?.getText(sf) === 'PortalContext')
      // The one loader that is only about our team's live work.
      expect([name, takesViewer, calls(node!, name === 'isLiveTeamImage' ? liveTeam : filters)]).toEqual([name, true, true])
    }
  })

  // Each has a line comment holding "/*" at the top, which once hid its first lines from this test.
  it.each(['content', 'gbp', 'lsa'])('reads actions/portal-tools/%s.ts in full', (name) => {
    const src = read(`actions/portal-tools/${name}.ts`)
    expect(src).toMatch(/^\/\/.*\/\*/m)
    const imports = parse(`${name}.ts`, src).statements.filter(ts.isImportDeclaration)
    expect(imports.length).toBeGreaterThan(5)
    expect(imports.length).toBe(src.match(/^import /gm)!.length)
    const leaky = src.replace(/^import /m, 'export const leak = (db: any) => db.agentFile.findMany({})\nimport ')
    expect(problems(`actions/portal-tools/${name}.ts`, leaky)).toEqual(['names an agent model without calling a filter from visibility.ts'])
  })
})

// ---- the guard itself ----------------------------------------------------------------------------

describe('the guard', () => {
  const NEW = 'lib/some/new.ts'
  const LEAK = 'export const leak = (db: any) => db.agentFile.findMany({})\n'
  const UNFILTERED = ['names an agent model without calling a filter from visibility.ts']

  it.each([
    ['a line comment holding /*', `// see src/lib/blog/*\n${LEAK}/** later */\nexport const x = 1\n`],
    ['a string holding /*', `const accept = "image/*"\n${LEAK}/* later */\n`],
    ['a URL string holding //', `const u = "https://example.com"; ${LEAK}`],
    ['a multi-line string with a line starting //', `const t = \`\n// \${((db: any) => db.agentFile.findMany({}))}\n\`\n`],
    ['an unused import', `import { canWriteInChat } from '@/lib/agency-agents/visibility'\n${LEAK}`],
    ['an unused filter', `import { visibleWork } from '@/lib/agency-agents/visibility'\n${LEAK}`],
    ['a filter named only in a comment and a string', `import { visibleWork } from '@/lib/agency-agents/visibility'\n// visibleWork(me)\nconst s = "visibleWork(me)"\n${LEAK}`],
    ['a filter of its own with the same name', `const visibleWork = (me: unknown) => ({})\nexport const leak = (db: any) => db.agentFile.findMany({ where: visibleWork(1) })`],
    ['a model in brackets', `export const leak = (db: any) => db['agentProposal'].findMany({})`],
    ['a relation', `export const leak = (db: any) => db.clientAccount.findMany({ include: { agentChats: true } })`],
    ['lowercase raw SQL', 'export const q = `select * from "AgentChat" where id = ${1}`'],
    ['schema-qualified raw SQL', `export const q = 'SELECT * FROM public."AgentDeliverable"'`],
    ['raw SQL after a value', 'export const q = `SELECT ${1} FROM "X" JOIN only "AgentFile"`'],
  ])('refuses an unfiltered read behind %s', (_case, src) => {
    expect(problems(NEW, src)).toEqual(UNFILTERED)
  })

  it.each(['@/lib/agency-agents/visibility', '../agency-agents/visibility', '../../lib/agency-agents/visibility', '../agency-agents/visibility.ts'])(
    'accepts a filter imported from %s',
    (from) => {
      expect(problems(NEW, `import { visibleWork as v } from '${from}'\nexport const ok = (db: any, me: any) => db.agentChat.findMany({ where: v(me) })`)).toEqual([])
    },
  )

  describe("a run's tool", () => {
    const TOOL = 'lib/agency-agents/mcp/new-tools.ts'
    const HEAD = "import { runSees as sees, visibleWork } from '@/lib/agency-agents/visibility'\ndeclare const db: any, token: any\n"
    const OK = 'export const a = db.agentProposal.count({ where: { chatId: 1, ...sees(token.access) } })\n'

    it('needs the filter in the where of each read, not once per file', () => {
      expect(problems(TOOL, HEAD + OK + "export const b = db.agentFile.findMany({ where: { chat: sees(token.access) } })")).toEqual([])
      expect(problems(TOOL, HEAD + OK + "export const b = db.agentFile.findMany({ where: { chatId: 1 } })")).toEqual(['line 4: agentFile without runSees() in its where'])
    })

    it.each([
      'db.agentChat.findFirst({ where: visibleWork(token) })',
      "db['agentChat'].findFirst({ where: {} })",
      'db.agentChat.findMany()',
      'db.agentChat.findMany({ orderBy: sees(token.access) })',
      'db.agentChat.findMany(sees(token.access))',
      'db.agentChat.aggregate({ _count: true })',
      "db.agentChat.groupBy({ by: ['access'] })",
      'db.agentChat.updateMany({ where: { id: 1 }, data: sees(token.access) })',
      'db.agentChat.deleteMany({})',
      'db.agentChat',
      'db.clientAccount.findMany({ include: { agentChat: true } })',
    ])('refuses %s next to a filtered read', (code) => {
      expect(problems(TOOL, `${HEAD}${OK}export const b = ${code}`)).toEqual(['line 4: agentChat without runSees() in its where'])
    })

    it('may create without the filter', () => {
      expect(problems(TOOL, 'export const a = (db: any) => db.agentProposal.create({ data: {} })')).toEqual([])
    })
  })

  it('accepts the filter only from visibility.ts itself', () => {
    expect(problems(NEW, `import { visibleWork } from './visibility'\nexport const x = (db: any) => db.agentChat.findMany({ where: visibleWork(1) })`)).toEqual(UNFILTERED)
  })

  it.each([
    ["import { loadClientDeliverables } from '@/lib/agency-agents/chat-read'", 'chat-read'],
    ["import { saveDeliverableToDrive } from '../agency-agents/deliver'", 'deliver'],
    ["import { type ApproveResult, approveAction } from '@/lib/agency-agents/actions/run'", 'actions/run'],
    ["import * as files from '@/lib/agency-agents/run-files'", 'run-files'],
    ["export { approveAction } from '@/lib/agency-agents/actions/run'", 'actions/run'],
    ["export * from '@/lib/agency-agents/deliver'", 'deliver'],
    ["export const f = async () => (await import('@/lib/agency-agents/deliver')).saveDeliverableToDrive('a', 'd')", 'deliver'],
    ["const run = require('@/lib/agency-agents/actions/run')", 'actions/run'],
  ])('refuses a new importer: %s', (src, module) => {
    expect(problems(NEW, src)).toEqual([`imports lib/agency-agents/${module} and isn't listed for it`])
  })

  it.each([
    "import type { ActionView } from '@/lib/agency-agents/chat-read'",
    "import { type ActionView } from '@/lib/agency-agents/chat-read'",
    "// import { approveAction } from '@/lib/agency-agents/actions/run'",
  ])('lets anyone import types: %s', (src) => {
    expect(problems(NEW, src)).toEqual([])
  })

  const LIVE = ['uses liveTeamWork: only chat-read.ts may, which then checks that the work is really out']
  it.each([
    ["an import", "import { liveTeamWork } from '@/lib/agency-agents/visibility'\nexport const w = liveTeamWork"],
    ["an alias", "import { liveTeamWork as visible } from '@/lib/agency-agents/visibility'\nexport const w = (me: any) => visible(me, new Date())"],
    ["a namespace", "import * as v from '@/lib/agency-agents/visibility'\nexport const w = (me: any) => v.liveTeamWork(me, new Date())"],
    ["brackets", "import * as v from '@/lib/agency-agents/visibility'\nexport const w = (me: any) => v['liveTeamWork'](me, new Date())"],
    ["a re-export", "export { liveTeamWork } from '@/lib/agency-agents/visibility'"],
  ])('refuses liveTeamWork through %s outside chat-read.ts', (_case, src) => {
    expect(problems(NEW, src)).toEqual(LIVE)
    expect(problems('lib/agency-agents/chat-read.ts', src)).toEqual([])
  })

  it("doesn't count liveTeamWork as a filter", () => {
    const src = "import { liveTeamWork } from '@/lib/agency-agents/visibility'\nexport async function x(db: any, me: any) { return db.agentProposal.findFirst({ where: liveTeamWork(me, new Date()) }) }"
    expect(problems(NEW, src)).toEqual([...UNFILTERED, ...LIVE])
    expect(problems(ENTRIES[1], src)).toEqual([...UNFILTERED, ...LIVE, "x doesn't filter by the viewer"])
  })

  describe('an entry point', () => {
    const ENTRY = ENTRIES[1]
    const HEAD = "import { visibleWork } from '@/lib/agency-agents/visibility'\nexport async function ok(db: any, me: any) { return db.agentChat.findFirst({ where: visibleWork(me) }) }\n"
    const BARE = '(db: any) => db.agentChat.findFirst({})'

    it.each([
      ['default', `export default async function (db: any) { return db.agentChat.findFirst({}) }`],
      ['default', `const x = ${BARE}\nexport default x`],
      ['x', `async function x(db: any) { return db.agentChat.findFirst({}) }\nexport { x }`],
      ['y', `const x = ${BARE}\nexport { x as y }`],
      ['x', `export const x = ${BARE}`],
      ['x', `export { x } from './elsewhere'`],
      ['*', `export * from './elsewhere'`],
      // The filter is in a private function that follows.
      ['x', `export async function x(db: any) { return db.agentChat.findFirst({}) }\nfunction priv(me: any) { return visibleWork(me) }`],
      // ownRow or a loader doesn't cover a lookup of its own.
      ['x', `async function ownRow() {}\nexport async function x(db: any) { await ownRow(); return db.agentChat.findFirst({}) }`],
      ['x', `export async function x() { return ownRow() }`],
    ])('refuses an unfiltered %s: %s', (name, src) => {
      expect(problems(ENTRY, HEAD + src)).toEqual([`${name} doesn't filter by the viewer`])
    })

    it('accepts a function that goes through ownRow', () => {
      expect(problems(ENTRY, `${HEAD}async function ownRow(me: any) { return visibleWork(me) }\nexport async function x(me: any) { return ownRow(me) }`)).toEqual([])
    })
  })
})
