import fs from 'fs'
import path from 'path'
import { z } from 'zod'
import {
  ACTION_EDIT_FIELDS,
  ACTION_FEATURE,
  ACTION_FEATURE_LABEL,
  ACTION_KINDS,
  actionFileNames,
  parseActionPayload,
  parseWithSchemas,
} from '../kinds'
import { nextImageName } from '../../images'

const NOW = new Date('2026-12-10T12:00:00Z')
const plus = (ms: number) => new Date(NOW.getTime() + ms).toISOString()
const MIN = 60_000
const DAY = 24 * 60 * MIN

function err(kind: string, payload: unknown, opts?: { stored?: boolean }) {
  const r = parseActionPayload(kind, payload, NOW, opts)
  if (r.ok) throw new Error('expected a failure')
  return r.error
}

describe('action kinds', () => {
  it('every kind has a feature key', () => {
    for (const k of ACTION_KINDS) {
      expect(ACTION_FEATURE[k]).toBeTruthy()
      expect(ACTION_FEATURE_LABEL[k]).toBeTruthy()
      expect(ACTION_EDIT_FIELDS[k]).toBeDefined()
    }
    expect(ACTION_FEATURE.gbp_post).toBe('tool:gbp')
    expect(ACTION_FEATURE.social_post).toBe('tool:content')
    expect(ACTION_FEATURE.seo_fix).toBe('tool:seo-fixes')
    expect(ACTION_FEATURE.drive_save).toBe('tool:agents')
    expect(ACTION_FEATURE_LABEL.gbp_review_reply).toBe('Business Profile')
    expect(ACTION_FEATURE_LABEL.wp_draft).toBe('AI agents')
  })

  it('gbp_post body limit', () => {
    expect(parseActionPayload('gbp_post', { body: 'a'.repeat(1500) }, NOW).ok).toBe(true)
    expect(err('gbp_post', { body: 'a'.repeat(1501) })).toBe('body: Text is over 1,500 characters.')
    expect(err('gbp_post', { body: '' })).toBe('body: Text is required.')
  })

  it('ctaUrl required unless CALL', () => {
    expect(err('gbp_post', { body: 'x', ctaType: 'BOOK' })).toBe('ctaUrl: Add a link for this button.')
    expect(parseActionPayload('gbp_post', { body: 'x', ctaType: 'CALL' }, NOW).ok).toBe(true)
    expect(parseActionPayload('gbp_post', { body: 'x', ctaType: 'BOOK', ctaUrl: 'https://a.example/b' }, NOW).ok).toBe(true)
    expect(err('gbp_post', { body: 'x', ctaType: 'BOOK', ctaUrl: 'http://a.example' })).toContain('ctaUrl:')
  })

  it('instagram needs an image', () => {
    expect(err('social_post', { text: 'x', channels: ['instagram'] })).toBe('Instagram posts need an image.')
    expect(parseActionPayload('social_post', { text: 'x', channels: ['instagram'], imageFile: 'a.png' }, NOW).ok).toBe(true)
  })

  it('x caps text at 280', () => {
    expect(parseActionPayload('social_post', { text: 'a'.repeat(280), channels: ['x'] }, NOW).ok).toBe(true)
    expect(err('social_post', { text: 'a'.repeat(281), channels: ['x'] })).toContain('text:')
    expect(parseActionPayload('social_post', { text: 'a'.repeat(281), channels: ['facebook'] }, NOW).ok).toBe(true)
  })

  it('social channels are unique, known and 1 to 6', () => {
    expect(err('social_post', { text: 'x', channels: [] })).toContain('channels:')
    expect(err('social_post', { text: 'x', channels: ['facebook', 'facebook'] })).toContain('channels:')
    expect(err('social_post', { text: 'x', channels: ['tiktok'] })).toContain('channels')
  })

  it('file names follow C1', () => {
    expect(err('drive_save', { fileName: '../a.png' })).toContain('fileName:')
    expect(err('drive_save', { fileName: '.env' })).toContain('fileName:')
    expect(parseActionPayload('drive_save', { fileName: 'photo_1.png' }, NOW).ok).toBe(true)
    expect(err('gbp_post', { body: 'x', imageFile: 'a/b.png' })).toContain('imageFile:')
  })

  it('stored run file names of 101 to 121 characters are accepted (R2)', () => {
    const long = `${'a'.repeat(115)}.png`
    expect(long.length).toBe(119)
    expect(parseActionPayload('drive_save', { fileName: long }, NOW).ok).toBe(true)
    expect(parseActionPayload('drive_save', { fileName: `${'a'.repeat(125)}.png` }, NOW).ok).toBe(false)
  })

  it('generated image names pass (P16)', () => {
    const name = nextImageName([], undefined, 'png', NOW)
    expect(name).toMatch(/^image-20261210-[0-9a-f]{4}\.png$/)
    expect(parseActionPayload('gbp_post', { body: 'x', imageFile: name }, NOW).ok).toBe(true)
  })

  it('schedule window', () => {
    const past = 'The scheduled time has passed. Edit the time or clear it.'
    expect(err('gbp_post', { body: 'x', scheduledFor: plus(MIN) })).toBe(past)
    expect(err('gbp_post', { body: 'x', scheduledFor: plus(-DAY) })).toBe(past)
    expect(parseActionPayload('gbp_post', { body: 'x', scheduledFor: plus(5 * MIN) }, NOW).ok).toBe(true)
    expect(parseActionPayload('gbp_post', { body: 'x', scheduledFor: plus(DAY) }, NOW).ok).toBe(true)
    expect(parseActionPayload('social_post', { text: 'x', channels: ['facebook'], scheduledFor: plus(90 * DAY) }, NOW).ok).toBe(true)
    expect(err('gbp_post', { body: 'x', scheduledFor: plus(91 * DAY) })).toBe('Schedule no more than 90 days ahead.')
    expect(err('gbp_post', { body: 'x', scheduledFor: '2026-12-20 09:00' })).toContain('scheduledFor:')
    expect(parseActionPayload('gbp_post', { body: 'x', scheduledFor: '2026-12-20T09:00:00+10:00' }, NOW).ok).toBe(true)
  })

  it('wp_update_draft needs title or markdown', () => {
    expect(err('wp_update_draft', { wordpressPostId: '12', type: 'post' })).toContain('Change the title or the text.')
    expect(parseActionPayload('wp_update_draft', { wordpressPostId: '12', type: 'post', markdown: 'x' }, NOW).ok).toBe(true)
    expect(err('wp_update_draft', { wordpressPostId: 'abc', type: 'post', title: 't' })).toContain('wordpressPostId:')
  })

  it('unknown kind lists the kinds', () => {
    expect(err('nope', {})).toBe(`Kind must be one of: ${ACTION_KINDS.join(', ')}.`)
  })

  it('review reply, seo_fix and google_doc rules', () => {
    expect(err('gbp_review_reply', { reviewId: 'a b', text: 'x' })).toContain('reviewId:')
    expect(parseActionPayload('gbp_review_reply', { reviewId: 'abc_-1', text: 'x' }, NOW).ok).toBe(true)
    const meta = {
      type: 'TITLE_META',
      pageUrl: 'https://a.example/',
      title: 't',
      metaDescription: 'm',
      altTitle: 'at',
      altMetaDescription: 'am',
      why: 'w',
    }
    expect(parseActionPayload('seo_fix', meta, NOW).ok).toBe(true)
    expect(err('seo_fix', { ...meta, why: 'w'.repeat(1001) })).toContain('why:')
    expect(err('seo_fix', { type: 'SCHEMA', pageUrl: 'https://a.example/', jsonLd: 'x', notes: '', missingFacts: [] })).toContain('jsonLd')
    expect(err('google_doc', { title: 't', markdown: 'm', folder: 'a/b' })).toContain('folder:')
  })

  it('unknown keys are stripped in agent input', () => {
    const r = parseActionPayload('drive_save', { fileName: 'a.csv', current: { x: 1 }, extra: 1 }, NOW)
    expect(r.ok && r.data).toEqual({ fileName: 'a.csv' })
  })

  it('actionFileNames returns the named file', () => {
    expect(actionFileNames('gbp_post', { body: 'x', imageFile: 'a.png' })).toEqual(['a.png'])
    expect(actionFileNames('gbp_post', { body: 'x' })).toEqual([])
    expect(actionFileNames('drive_save', { fileName: 'a.csv' })).toEqual(['a.csv'])
  })

  it('stored mode keeps a server-filled current; agent input strips it (P19)', () => {
    const input = z.object({ value: z.string() })
    const stored = z.object({ value: z.string(), current: z.object({ before: z.string() }) })
    const pair = { input, stored }
    expect(parseWithSchemas(pair, { value: 'a', current: { before: 'b' } }, false)).toEqual({ ok: true, data: { value: 'a' } })
    expect(parseWithSchemas(pair, { value: 'a', current: { before: 'b' } }, true)).toEqual({
      ok: true,
      data: { value: 'a', current: { before: 'b' } },
    })
    const missing = parseWithSchemas(pair, { value: 'a' }, true)
    expect(missing.ok).toBe(false)
    // A kind with no stored schema uses its input schema in both modes.
    expect(parseWithSchemas({ input }, { value: 'a', current: 1 }, true)).toEqual({ ok: true, data: { value: 'a' } })
    expect(parseActionPayload('drive_save', { fileName: 'a.csv' }, NOW, { stored: true }).ok).toBe(true)
  })

  it('kinds.ts stays client-safe (P20)', () => {
    const seen = new Set<string>()
    const walk = (file: string) => {
      if (seen.has(file)) return
      seen.add(file)
      const src = fs.readFileSync(file, 'utf8')
      expect(src).not.toMatch(/\bimport\s*\(|\brequire\s*\(/)
      expect(src).not.toMatch(/import\s*\(|require\s*\(/)
      for (const m of src.matchAll(/(?:from|import)\s+['"]([^'"]+)['"]/g)) {
        const spec = m[1]
        expect(spec).not.toMatch(/prisma|client-login|gbp\/api|^server-only$/)
        if (spec.startsWith('.')) {
          const resolved = path.resolve(path.dirname(file), spec)
          const real = [`${resolved}.ts`, path.join(resolved, 'index.ts')].find((f) => fs.existsSync(f))
          expect(real).toBeDefined()
          walk(real as string)
        } else {
          expect(spec).toBe('zod')
        }
      }
    }
    walk(path.resolve(__dirname, '../kinds.ts'))
    walk(path.resolve(__dirname, '../preview.ts'))
    expect(seen.size).toBeGreaterThanOrEqual(2)
  })
})
