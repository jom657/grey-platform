import fs from 'fs'
import path from 'path'

// ClientBrainSheet is a client component and imports brain-draft.ts, so this file must stay
// free of Node, Prisma and sidecar code (a build would pull them into the browser bundle).
describe('brain-draft.ts is client-safe', () => {
  const src = fs.readFileSync(path.resolve(__dirname, '../brain-draft.ts'), 'utf8')
  const imports = [...src.matchAll(/(?:from|import)\s+['"]([^'"]+)['"]/g)].map((m) => m[1])

  it('imports only zod and the Brain module', () => {
    expect(imports.sort()).toEqual(['@/lib/clients/brain', 'zod'])
  })
  it('has no node:, prisma or sidecar reference', () => {
    expect(src).not.toMatch(/node:|@\/lib\/prisma|sidecar|from ['"]fs['"]|from ['"]crypto['"]/)
  })
})

describe('the sheet imports only the client-safe module', () => {
  it('ClientBrainSheet does not import brain-fill', () => {
    const sheet = fs.readFileSync(path.resolve(__dirname, '../../../components/analytics/clients/ClientBrainSheet.tsx'), 'utf8')
    expect(sheet).not.toMatch(/brain-fill/)
    expect(sheet).toMatch(/@\/lib\/clients\/brain-draft/)
  })
})
