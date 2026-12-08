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

import { checkPairListLines } from '../brain-draft'

describe('checkPairListLines', () => {
  it('accepts good lines, bullets and blanks', () => {
    expect(checkPairListLines('keywords', ['- plumber | https://a.com/x', '', 'hvac'].join('\n'))).toBeNull()
    expect(checkPairListLines('pages', ['https://a.com | Home', 'https://a.com/b'].join('\n'))).toBeNull()
    expect(checkPairListLines('competitors', 'Acme | https://acme.com')).toBeNull()
  })
  it('names the list and line for a non-http page', () => {
    expect(checkPairListLines('keywords', ['ok', 'ok2', 'plumber | ftp://x'].join('\n'))).toBe(
      'Target keywords, line 3: the page must be a web address starting with http:// or https://'
    )
    expect(checkPairListLines('pages', 'javascript:alert(1)')).toMatch(/^Priority pages, line 1: .*http/)
    expect(checkPairListLines('competitors', 'A | www.a.com')).toMatch(/^Competitors, line 1: the website must be/)
  })
  it('flags over-long fields', () => {
    expect(checkPairListLines('keywords', 'x'.repeat(81))).toBe('Target keywords, line 1: keep the keyword under 80 characters')
    expect(checkPairListLines('pages', 'https://a.com | ' + 'p'.repeat(201))).toBe(
      'Priority pages, line 1: keep the purpose under 200 characters'
    )
    expect(checkPairListLines('competitors', 'n'.repeat(81))).toMatch(/keep the name under 80/)
  })
})
