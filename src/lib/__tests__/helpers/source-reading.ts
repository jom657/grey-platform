// Reading the repo's source as TypeScript sees it, for the guard tests: comments and strings can't fool
// them.
import fs from 'fs'
import path from 'path'
import ts from 'typescript'

export const parse = (file: string, src: string) =>
  ts.createSourceFile(file, src, ts.ScriptTarget.Latest, true, file.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS)

/** Is there a node in this tree that passes? Comments aren't nodes. */
export function some(node: ts.Node, test: (n: ts.Node) => boolean): boolean {
  return test(node) || ts.forEachChild(node, (c) => some(c, test) || undefined) === true
}

export type Import = { module: string; names: Map<string, string> }

/** The modules a file imports values from, as paths under src, with local name -> imported name. */
export function valueImports(file: string, sf: ts.SourceFile): Import[] {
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

export type Fn = { name: string; node: ts.Node | null }

/** Every function a file exports, each with its own code only. `node` is null when it lives in another file. */
export function exportedFunctions(sf: ts.SourceFile): Fn[] {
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

export function walk(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name)
    if (e.isDirectory()) return e.name === '__tests__' || e.name === 'generated' ? [] : walk(p)
    return /\.tsx?$/.test(e.name) && !/\.test\.tsx?$/.test(e.name) ? [p] : []
  })
}
