/** @jest-environment node */
// Websites is our team's only. This test reads the source (as TypeScript sees it) and fails when:
// - an exported function of a Websites page, route or action doesn't start by asking websiteUser() and
//   refusing on a null answer, so nothing (params, the database, a loader) is read before it,
// - a file elsewhere names one of the three website models,
// - a file that isn't listed imports the builds code, or the portal's side imports its screens,
// - the Websites code, pages, routes or screens hold a 'use server' of their own,
// - a file that isn't listed listens to the live events: every channel, a build's too, is in one place.
// The entry points are found by folder, so a new one is checked without editing this file.
import fs from 'fs'
import path from 'path'
import ts from 'typescript'
import { exportedFunctions, parse, some, valueImports, walk } from '../../__tests__/helpers/source-reading'

const SRC = path.resolve(__dirname, '../../..')

// ---- where the rules apply -----------------------------------------------------------------------

const ENTRY_DIRS = ['app/(dashboard)/websites/', 'app/api/websites/']
/** Next's files that are handed no data. */
const NO_DATA = /\/(?:loading|error|not-found)\.tsx$/

/** Outside the Websites code and its entry points, only these name the models. They return no row to anyone. */
const MAY_NAME_MODELS = ['lib/tenant/model-paths.ts', 'lib/retention/rules.ts']

/**
 * Who may import values (types are free) from lib/websites or actions/websites, and why; a path ending
 * in / is a folder. So nothing of the agencies', the portal's, a client's or an outside tool's can.
 */
const MAY_IMPORT: Record<string, string> = {
  'lib/websites/': 'the Websites code itself',
  'actions/websites.ts': 'our actions; each function is checked above',
  'app/(dashboard)/websites/': 'our pages; each is checked above',
  'app/api/websites/': 'our routes; each is checked above',
  'components/websites/': 'our screens: the actions check for themselves, and stages.ts is plain lists',
  'instrumentation.ts': 'starts the worker at start-up',
}
/** Listed importers that may import these modules and nothing else of the builds code. */
const ONLY: Record<string, string[]> = {
  // A screen can be put on any page, so it may not load builds itself.
  'components/websites/': ['lib/websites/stages', 'actions/websites'],
  'instrumentation.ts': ['lib/websites/worker'],
}
/** A 'use server' here would be an action the entry checks never see. */
const NO_SERVER_ACTIONS = ['lib/websites/', 'components/websites/', ...ENTRY_DIRS]
/** The portal's side shows none of our screens either. */
const NO_WEBSITE_SCREENS = ['app/(portal)/', 'lib/portal/', 'components/portal/']

/** Who may call subscribeRun(), and why. It hands over any channel by name, also `website:<buildId>`. */
const MAY_SUBSCRIBE: Record<string, string> = {
  'lib/agents/skills/event-stream.ts': 'the live pages; its routes check who asks and name the channel themselves',
  'app/api/video/runs/[runId]/events/route.ts': 'takes a bare run id only (isRunId)',
  'app/api/agents/skills/runs/[runId]/events/route.ts': 'takes a bare run id only (isRunId)',
}
const BROADCASTER = 'lib/agents/skills/run-broadcaster.ts'

const ACCESS = 'lib/websites/access'
const MODEL = /^website(?:Build|Message|File)s?$/
const TABLE = /(?:^|")Website(?:Build|Message|File)(?:"|$)/

// ---- the rules -----------------------------------------------------------------------------------

type Imports = ReturnType<typeof valueImports>

const isModule = (module: string, path: string) => module === path || module.startsWith(`${path}/`)
const isUnder = (file: string, entry: string) => (entry.endsWith('/') ? file.startsWith(entry) : file === entry)
const isBuildsCode = (module: string) => isModule(module, 'lib/websites') || isModule(module, 'actions/websites')

/** Imports of the builds code that this file has no right to. */
function outsideImports(file: string, imports: Imports): Imports {
  const found = imports.filter((i) => isBuildsCode(i.module))
  const listed = Object.keys(MAY_IMPORT).find((entry) => isUnder(file, entry))
  if (!listed) return found
  return listed in ONLY ? found.filter((i) => !ONLY[listed].includes(i.module)) : []
}

const hasUseServer = (sf: ts.SourceFile) =>
  some(sf, (n) => ts.isExpressionStatement(n) && ts.isStringLiteral(n.expression) && n.expression.text === 'use server')

/** A page, route or action of Websites: every function it exports is checked. */
function isEntry(file: string, imports: Imports): boolean {
  if (ENTRY_DIRS.some((d) => file.startsWith(d))) return !NO_DATA.test(file)
  if (!file.startsWith('actions/')) return false
  return path.posix.basename(file).startsWith('website') || imports.some((i) => isModule(i.module, 'lib/websites'))
}

/** The local names under which a file imports `name` from a module that `from` accepts. */
const localNames = (imports: Imports, from: (module: string) => boolean, name: string) =>
  new Set(imports.filter((i) => from(i.module)).flatMap((i) => [...i.names].filter(([, n]) => n === name).map(([local]) => local)))

const bare = (e: ts.Expression): ts.Expression => (ts.isParenthesizedExpression(e) ? bare(e.expression) : e)
const callOf = (e: ts.Node, names: Set<string>) => ts.isCallExpression(e) && ts.isIdentifier(e.expression) && names.has(e.expression.text)
const awaitOf = (e: ts.Expression, names: Set<string>) => {
  const a = bare(e)
  return ts.isAwaitExpression(a) && callOf(bare(a.expression), names)
}

/** Does this statement leave the function? `stops` are next/navigation's notFound and redirect. */
function leaves(st: ts.Statement, stops: Set<string>): boolean {
  if (ts.isBlock(st)) return st.statements.length > 0 && leaves(st.statements[st.statements.length - 1], stops)
  return ts.isReturnStatement(st) || ts.isThrowStatement(st) || (ts.isExpressionStatement(st) && callOf(st.expression, stops))
}

/**
 * The function begins `if (!(await websiteUser())) leave`, or `const me = await websiteUser()` then
 * `if (!me) leave`. Being first, it comes before any use of params, the database or a loader.
 */
function refusesFirst(node: ts.Node, sf: ts.SourceFile, guards: Set<string>, stops: Set<string>): boolean {
  const fn = ts.isVariableDeclaration(node) ? node.initializer : node
  if (!fn || !(ts.isFunctionDeclaration(fn) || ts.isArrowFunction(fn) || ts.isFunctionExpression(fn))) return false
  if (!fn.body || !ts.isBlock(fn.body)) return false
  const [first, second] = fn.body.statements
  const refusal = (st: ts.Statement | undefined, asks: (e: ts.Expression) => boolean) => {
    if (!st || !ts.isIfStatement(st)) return false
    const not = bare(st.expression)
    return ts.isPrefixUnaryExpression(not) && not.operator === ts.SyntaxKind.ExclamationToken && asks(not.operand) && leaves(st.thenStatement, stops)
  }
  if (refusal(first, (e) => awaitOf(e, guards))) return true
  if (!first || !ts.isVariableStatement(first) || first.declarationList.declarations.length !== 1) return false
  const { name, initializer } = first.declarationList.declarations[0]
  if (!initializer || !awaitOf(initializer, guards)) return false
  return refusal(second, (e) => ts.isIdentifier(bare(e)) && bare(e).getText(sf) === name.getText(sf))
}

const isData = (e: ts.Expression): boolean =>
  ts.isStringLiteralLike(e) ||
  ts.isNumericLiteral(e) ||
  e.kind === ts.SyntaxKind.TrueKeyword ||
  e.kind === ts.SyntaxKind.FalseKeyword ||
  ((ts.isObjectLiteralExpression(e) || ts.isArrayLiteralExpression(e)) && !some(e, (n) => ts.isFunctionLike(n) || ts.isCallExpression(n))) ||
  (ts.isAsExpression(e) && isData(e.expression))

/** Exports that may run code but that exportedFunctions() doesn't list, so nothing above checked them. */
function unreadable(sf: ts.SourceFile, listed: Set<string>): string[] {
  const exported = (n: ts.Node) => ts.canHaveModifiers(n) && !!ts.getModifiers(n)?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword)
  return sf.statements.flatMap((st) => {
    if (ts.isExportAssignment(st)) return listed.has('default') ? [] : ['default']
    if (ts.isClassDeclaration(st) && exported(st)) return [st.name?.text ?? 'default']
    if (!ts.isVariableStatement(st) || !exported(st)) return []
    return st.declarationList.declarations
      .filter((d) => !listed.has(d.name.getText(sf)) && !(d.initializer && isData(d.initializer)))
      .map((d) => d.name.getText(sf))
  })
}

const namesModel = (sf: ts.SourceFile) =>
  some(sf, (n) => {
    if (ts.isIdentifier(n)) return MODEL.test(n.text)
    const text = ts.isStringLiteralLike(n) || ts.isTemplateHead(n) || ts.isTemplateMiddleOrTemplateTail(n) ? n.text : null
    return text !== null && (MODEL.test(text) || TABLE.test(text))
  })

const subscribes = (sf: ts.SourceFile) =>
  some(sf, (n) => (ts.isIdentifier(n) || ts.isStringLiteralLike(n)) && n.text === 'subscribeRun')

/** Everything this file does wrong. `file` is its path under src. */
function problems(file: string, src: string): string[] {
  const sf = parse(file, src)
  const imports = valueImports(file, sf)
  const entry = isEntry(file, imports)
  const imported = (path: string) => imports.some((i) => isModule(i.module, path))
  const out: string[] = []

  if (entry) {
    const guards = localNames(imports, (m) => m === ACCESS, 'websiteUser')
    const stops = new Set(['notFound', 'redirect'].flatMap((n) => [...localNames(imports, (m) => m.endsWith('next/navigation'), n)]))
    const functions = exportedFunctions(sf)
    for (const { name, node } of functions) {
      if (!node || !refusesFirst(node, sf, guards, stops)) out.push(`${name} doesn't start by refusing everyone outside our team`)
    }
    for (const name of unreadable(sf, new Set(functions.map((f) => f.name)))) {
      out.push(`${name} is exported in a way this guard can't check`)
    }
  }

  if (!entry && !file.startsWith('lib/websites/') && !MAY_NAME_MODELS.includes(file) && namesModel(sf)) {
    out.push('names a website model outside the Websites code')
  }
  if (NO_SERVER_ACTIONS.some((d) => file.startsWith(d)) && hasUseServer(sf)) {
    out.push("has a 'use server' of its own: server actions belong in actions/websites.ts")
  }
  if (outsideImports(file, imports).length) out.push("imports the builds code, which only our team's pages may")
  if (NO_WEBSITE_SCREENS.some((d) => file.startsWith(d)) && imported('components/websites')) {
    out.push("imports our team's Websites screens")
  }
  if (file !== BROADCASTER && !(file in MAY_SUBSCRIBE) && subscribes(sf)) {
    out.push('listens to live events, which only the listed streams may')
  }
  return out
}

// ---- the repo ------------------------------------------------------------------------------------

const read = (file: string) => fs.readFileSync(path.join(SRC, file), 'utf8')
const all = walk(SRC).map((f) => path.relative(SRC, f).replace(/\\/g, '/'))
// Only a file in these folders, or one whose text holds the word, can break a rule; the rest aren't parsed.
const files = all.filter((f) => NO_SERVER_ACTIONS.some((d) => f.startsWith(d)) || /website|subscribeRun/i.test(read(f)))

describe('Websites in the repo', () => {
  it('no file breaks a rule', () => {
    expect(files.flatMap((f) => problems(f, read(f)).map((p) => `${f}: ${p}`))).toEqual([])
  })

  it('sees the entry points and their functions', () => {
    const found = files.filter((f) => isEntry(f, valueImports(f, parse(f, read(f)))))
    expect(found).toEqual(
      expect.arrayContaining([
        'actions/websites.ts',
        'app/(dashboard)/websites/page.tsx',
        'app/(dashboard)/websites/[buildId]/page.tsx',
        'app/api/websites/builds/[buildId]/events/route.ts',
        'app/api/websites/files/[fileId]/route.ts',
      ]),
    )
    expect(exportedFunctions(parse('a.ts', read('actions/websites.ts'))).length).toBeGreaterThanOrEqual(6)
  })

  it('lists no one who no longer imports the builds code', () => {
    const importers = files.filter((f) => valueImports(f, parse(f, read(f))).some((i) => isBuildsCode(i.module)))
    expect(Object.keys(MAY_IMPORT).filter((entry) => !importers.some((f) => isUnder(f, entry)))).toEqual([])
  })

  it('lists no one who no longer listens to live events', () => {
    expect(Object.keys(MAY_SUBSCRIBE).filter((f) => !subscribes(parse(f, read(f))))).toEqual([])
  })

  it('still has the portal folders', () => {
    for (const dir of NO_WEBSITE_SCREENS) expect([dir, all.some((f) => f.startsWith(dir))]).toEqual([dir, true])
  })
})

// ---- the guard itself ----------------------------------------------------------------------------

const ACTION = 'actions/websites.ts'
const PAGE = 'app/(dashboard)/websites/new/page.tsx'
const ROUTE = 'app/api/websites/new/route.ts'
const OUTSIDE = ["imports the builds code, which only our team's pages may"]
const HEAD = [
  "import { notFound } from 'next/navigation'",
  "import { websiteUser } from '@/lib/websites/access'",
  "import { loadBuilds } from '@/lib/websites/read'",
  'declare const prisma: any',
  '',
].join('\n')
const refused = (name: string) => [`${name} doesn't start by refusing everyone outside our team`]

describe('the guard', () => {
  it.each([
    ['an action', ACTION, 'export async function f() { if (!(await websiteUser())) return { error: 1 }\n return loadBuilds({}) }'],
    ['an action that keeps the user', ACTION, 'export async function f() { const me = await websiteUser()\n if (!me) return { error: 1 }\n return me }'],
    ['a page', PAGE, 'export default async function P({ params }: any) { if (!(await websiteUser())) notFound()\n return await params }'],
    ['a route', ROUTE, 'const no = () => null\nexport async function GET() { if (!(await websiteUser())) { return no() }\n return null }'],
    ['an arrow route', ROUTE, 'export const GET = async () => { if (!(await websiteUser())) return null\n return 1 }'],
    ['settings next to a page', PAGE, "export const dynamic = 'force-dynamic'\nexport const metadata = { title: 'x' }"],
  ])('accepts %s', (_case, file, src) => {
    expect(problems(file, HEAD + src)).toEqual([])
  })

  it.each([
    ['no check at all', ACTION, 'export async function f() { return loadBuilds({}) }'],
    ['a second action without it', ACTION, 'export async function ok() { if (!(await websiteUser())) return null\n return 1 }\nexport async function f() { return 1 }'],
    ['a read before the check', ACTION, 'export async function f() { const b = await loadBuilds({})\n if (!(await websiteUser())) return null\n return b }'],
    ['a query without await before it', ACTION, 'export async function f() { const b = prisma.user.findMany()\n if (!(await websiteUser())) return null\n return b }'],
    ['params before it', PAGE, 'export default async function f({ params }: any) { const p = await params\n if (!(await websiteUser())) notFound()\n return p }'],
    ['an answer nobody looks at', ACTION, 'export async function f() { await websiteUser()\n return loadBuilds({}) }'],
    ['a user nobody looks at', ACTION, 'export async function f() { const me = await websiteUser()\n return loadBuilds({}) }'],
    ['the wrong way round', ACTION, 'export async function f() { if (await websiteUser()) return null\n return loadBuilds({}) }'],
    ['no await', ACTION, 'export async function f() { if (!websiteUser()) return null\n return loadBuilds({}) }'],
    ['a refusal that carries on', ACTION, 'export async function f() { if (!(await websiteUser())) console.log(1)\n return loadBuilds({}) }'],
    ['an arrow page without it', PAGE, 'const f = async () => loadBuilds({})\nexport { f }'],
  ])('refuses %s', (_case, file, src) => {
    expect(problems(file, HEAD + src)).toEqual(refused('f'))
  })

  // Both rules: it has no check, and it isn't on the list of importers.
  it.each(['actions/website-extra.ts', 'actions/extra.ts'])('refuses a new action file, %s', (file) => {
    expect(problems(file, `${HEAD}export async function f() { return loadBuilds({}) }`)).toEqual([...refused('f'), ...OUTSIDE])
  })

  it('refuses a check of its own with the same name', () => {
    const src = 'const websiteUser = async () => 1\nexport async function f() { if (!(await websiteUser())) return null\n return 1 }'
    expect(problems(ACTION, src)).toEqual(refused('f'))
  })

  it('refuses a local notFound() that may return', () => {
    const src = "import { websiteUser } from '@/lib/websites/access'\nconst notFound = () => null\nexport default async function f() { if (!(await websiteUser())) notFound()\n return 1 }"
    expect(problems(PAGE, src)).toEqual(refused('f'))
  })

  it.each([
    ['generateMetadata', 'export async function generateMetadata() { return loadBuilds({}) }', 'generateMetadata'],
    ['a handler from elsewhere', "export { GET } from './other'", 'GET'],
    ['everything from elsewhere', "export * from './other'", '*'],
  ])('refuses %s', (_case, src, name) => {
    expect(problems(ROUTE, HEAD + src)).toEqual(refused(name))
  })

  it.each([
    ['a wrapped handler', 'export const GET = wrap(handler)', 'GET'],
    ['a handler under another name', "import { handler } from './other'\nexport const GET = handler", 'GET'],
    ['a wrapped default', 'export default wrap(handler)', 'default'],
    ['a class', 'export class Thing {}', 'Thing'],
  ])('refuses %s it cannot read', (_case, src, name) => {
    expect(problems(ROUTE, HEAD + src)).toEqual([`${name} is exported in a way this guard can't check`])
  })

  const NAMES = ['names a website model outside the Websites code']
  it.each([
    ['a query', 'export const f = (db: any) => db.websiteBuild.findMany()'],
    ['brackets', "export const f = (db: any) => db['websiteFile'].findMany()"],
    ['a relation', 'export const f = (db: any) => db.clientAccount.findMany({ include: { websiteBuilds: true } })'],
    ['raw SQL', 'export const q = `select * from "WebsiteMessage"`'],
  ])('refuses %s of a website model elsewhere', (_case, src) => {
    expect(problems('lib/some/new.ts', src)).toEqual(NAMES)
    expect(problems('lib/websites/new.ts', src)).toEqual([])
  })

  it.each([
    ['a page elsewhere', 'app/my-report/page.tsx', "import { loadBuildView } from '@/lib/websites/read'"],
    ['a company page', 'app/(dashboard)/clients/new.tsx', "import { loadBuilds as l } from '../../../lib/websites/read'"],
    ['an action of ours from elsewhere', 'components/clients/New.tsx', "import { listWebsiteBuilds } from '@/actions/websites'"],
    ['a route elsewhere', 'app/api/clients/new/route.ts', "export { websiteChannel } from '@/lib/websites/read'"],
    ['a screen that loads builds itself', 'components/websites/ClientBuildsCard.tsx', "import { loadBuilds } from '@/lib/websites/read'"],
    ['more than the worker at start-up', 'instrumentation.ts', "export const f = () => import('@/lib/websites/read')"],
  ])('refuses %s', (_case, file, src) => {
    expect(problems(file, src)).toEqual(OUTSIDE)
  })

  it.each([
    ['the worker at start-up', 'instrumentation.ts', "export const f = () => import('@/lib/websites/worker')"],
    ['a screen of ours', 'components/websites/New.tsx', "import { stageLabel } from '@/lib/websites/stages'\nimport { listWebsiteBuilds } from '@/actions/websites'"],
    ['a type anywhere', 'app/my-report/page.tsx', "import type { BuildView } from '@/lib/websites/read'"],
  ])('lets in %s', (_case, file, src) => {
    expect(problems(file, src)).toEqual([])
  })

  it.each([
    ['at the top of a file', "'use server'\nexport async function f() { return 1 }"],
    ['inside a function', "export default function C() { async function f() { 'use server' }\n return f }"],
  ])("refuses 'use server' %s", (_case, src) => {
    for (const dir of ['lib/websites/', 'components/websites/', 'app/(dashboard)/websites/', 'app/api/websites/']) {
      expect(problems(`${dir}loading.tsx`, src)).toEqual(["has a 'use server' of its own: server actions belong in actions/websites.ts"])
    }
  })

  // The surfaces of agencies, clients and outside tools.
  it.each([
    'app/(portal)/',
    'lib/portal/',
    'lib/agency-agents/mcp/',
    'lib/team-mcp/',
    'app/api/ext/',
    'app/api/mcp/',
    'app/api/agent-mcp/',
    'app/api/team-mcp/',
  ])('refuses the builds code in %s', (dir) => {
    for (const src of ["import { loadBuilds } from '@/lib/websites/read'", "export const f = () => import('@/lib/websites/queue')"]) {
      expect(problems(`${dir}new.ts`, src)).toEqual(OUTSIDE)
    }
    expect(problems(`${dir}new.ts`, "import type { BuildView } from '@/lib/websites/read'")).toEqual([])
  })

  it.each(NO_WEBSITE_SCREENS)('refuses our actions and screens in %s', (dir) => {
    expect(problems(`${dir}new.tsx`, "import { x } from '@/actions/websites'")).toEqual(OUTSIDE)
    expect(problems(`${dir}new.tsx`, "import { x } from '@/components/websites/BuildChat'")).toEqual(["imports our team's Websites screens"])
  })

  it.each([
    ['by name', "import { subscribeRun } from '@/lib/agents/skills/run-broadcaster'\nexport const f = (id: string) => subscribeRun(id, { enqueue() {} })"],
    ['under another name', "import { subscribeRun as s } from '@/lib/agents/skills/run-broadcaster'\nexport const f = (id: string) => s(id, { enqueue() {} })"],
    ['through the whole module', "import * as b from '@/lib/agents/skills/run-broadcaster'\nexport const f = (id: string) => b['subscribeRun'](id, { enqueue() {} })"],
  ])('refuses a new listener to live events, %s', (_case, src) => {
    expect(problems('app/api/clients/live/route.ts', src)).toEqual(['listens to live events, which only the listed streams may'])
    for (const file of Object.keys(MAY_SUBSCRIBE)) expect(problems(file, src)).toEqual([])
  })
})
