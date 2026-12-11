jest.mock('@/lib/prisma', () => ({ __esModule: true, default: {} }))
import { nextImageName } from '../images'
import { isToolFileName } from '../mcp/tool-kit'

const NOW = new Date('2026-12-10T10:00:00Z')

describe('nextImageName', () => {
  it('defaults to image-<YYYYMMDD>-<4 hex>.<ext>', () => {
    expect(nextImageName([], undefined, 'png', NOW)).toMatch(/^image-20261210-[0-9a-f]{4}\.png$/)
  })
  it('cleans a requested name and swaps its extension', () => {
    expect(nextImageName([], 'Hero shot.jpg', 'webp', NOW)).toBe('Hero-shot.webp')
  })
  it('a taken name gets -2, -3 before the extension', () => {
    expect(nextImageName(['hero.png'], 'hero', 'png', NOW)).toBe('hero-2.png')
    expect(nextImageName(['hero.png', 'hero-2.png'], 'hero.png', 'png', NOW)).toBe('hero-3.png')
  })
  it('always passes the C1 name rule, even for a hostile or unusable request', () => {
    for (const r of ['../../x', '...', '日本語', 'a'.repeat(300), '.hidden']) {
      expect(isToolFileName(nextImageName([], r, 'png', NOW))).toBe(true)
    }
  })
})
