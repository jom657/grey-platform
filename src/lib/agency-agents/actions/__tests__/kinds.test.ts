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
  profileApprovalSchema,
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

describe('gbp_profile_update', () => {
  const ok = (payload: unknown, opts?: { stored?: boolean }) => parseActionPayload('gbp_profile_update', payload, NOW, opts)
  const base = { reason: 'The description is thin and misses the main services.' }
  const CURRENT = {
    locationName: 'accounts/9/locations/123',
    locationTitle: 'Acme Roofing',
    regionCode: 'US',
    languageCode: 'en',
    before: { description: 'Old text' },
    categoryNames: {},
    serviceTypeNames: {},
  }

  it('gbp_profile_update needs tool:gbp', () => {
    expect(ACTION_KINDS).toContain('gbp_profile_update')
    expect(ACTION_FEATURE.gbp_profile_update).toBe('tool:gbp')
    expect(ACTION_FEATURE_LABEL.gbp_profile_update).toBe('Business Profile')
    expect(ACTION_EDIT_FIELDS.gbp_profile_update.map((f) => [f.key, f.input])).toEqual([
      ['description', 'textarea'],
      ['reason', 'textarea'],
    ])
  })

  it('description over 750 or with a link or phone number is refused', () => {
    expect(ok({ ...base, description: 'a'.repeat(750) }).ok).toBe(true)
    expect(err('gbp_profile_update', { ...base, description: 'a'.repeat(751) })).toBe('description: Description is over 750 characters.')
    const noLinks = 'description: Leave links and phone numbers out. Google shows them elsewhere on the profile.'
    expect(err('gbp_profile_update', { ...base, description: 'See https://acme.example for more.' })).toBe(noLinks)
    expect(err('gbp_profile_update', { ...base, description: 'Visit www.acme.example today.' })).toBe(noLinks)
    expect(err('gbp_profile_update', { ...base, description: 'Call (555) 010-0199 now.' })).toBe(noLinks)
    expect(err('gbp_profile_update', { ...base, description: 'Call 555.010.0199 now.' })).toBe(noLinks)
    expect(err('gbp_profile_update', { ...base, description: 'We fix <b>roofs</b>.' })).toBe(noLinks)
    // Years, counts and "24/7" are not phone numbers.
    expect(ok({ ...base, description: 'Serving Springfield since 1998, 24/7, over 2,500 roofs.' }).ok).toBe(true)
  })

  it('more than 9 additional categories refused', () => {
    const additional = Array.from({ length: 9 }, (_, i) => `categories/gcid:cat_${i}`)
    expect(ok({ ...base, categories: { primary: 'Roofing contractor', additional } }).ok).toBe(true)
    expect(err('gbp_profile_update', { ...base, categories: { primary: 'Roofing contractor', additional: [...additional, 'Gutter service'] } })).toBe(
      'categories.additional: List at most 9 additional categories.',
    )
    expect(err('gbp_profile_update', { ...base, categories: { primary: 'Roofer', additional: ['roofer'] } })).toBe(
      'categories: Each category can appear once.',
    )
    expect(err('gbp_profile_update', { ...base, categories: { primary: 'x'.repeat(101), additional: [] } })).toContain('categories.primary:')
  })

  it('special hours more than a year ahead refused', () => {
    expect(ok({ ...base, specialHours: [{ date: '2027-12-10', closed: true }] }).ok).toBe(true)
    expect(err('gbp_profile_update', { ...base, specialHours: [{ date: '2027-12-11', closed: true }] })).toBe(
      'specialHours: Special hours can be from today to a year ahead.',
    )
    expect(err('gbp_profile_update', { ...base, specialHours: [{ date: '2026-12-09', closed: true }] })).toBe(
      'specialHours: Special hours can be from today to a year ahead.',
    )
    expect(err('gbp_profile_update', { ...base, specialHours: [{ date: '2026-12-24', closed: false }] })).toContain('Add open and close times')
    expect(err('gbp_profile_update', { ...base, specialHours: [{ date: '2026-12-24', closed: true, endDate: '2026-12-27' }] })).toContain(
      'endDate',
    )
  })

  it('regular hours: close after open, 24:00 only as a close, overnight with closeDay', () => {
    const hours = (periods: unknown[]) => ({ ...base, regularHours: { periods } })
    expect(ok(hours([{ day: 'MONDAY', open: '08:00', close: '24:00' }])).ok).toBe(true)
    expect(ok(hours([{ day: 'FRIDAY', open: '18:00', close: '02:00', closeDay: 'SATURDAY' }])).ok).toBe(true)
    expect(ok(hours([{ day: 'SUNDAY', open: '18:00', close: '02:00', closeDay: 'MONDAY' }])).ok).toBe(true)
    expect(err('gbp_profile_update', hours([{ day: 'MONDAY', open: '17:00', close: '08:00' }]))).toContain('after the opening time')
    expect(err('gbp_profile_update', hours([{ day: 'MONDAY', open: '24:00', close: '24:00' }]))).toContain('24:00')
    expect(err('gbp_profile_update', hours([{ day: 'MONDAY', open: '08:00', close: '02:00', closeDay: 'WEDNESDAY' }]))).toContain('next day')
    expect(err('gbp_profile_update', hours([{ day: 'MONDAY', open: '8:00', close: '17:00' }]))).toContain('HH:MM')
    // No periods = closed every day, which is a change.
    expect(ok(hours([])).ok).toBe(true)
  })

  it('a free-form service name over 140 refused', () => {
    const svc = (s: unknown) => ({ ...base, services: [s] })
    expect(ok(svc({ kind: 'freeform', categoryId: 'categories/gcid:roofing_contractor', name: 'a'.repeat(140) })).ok).toBe(true)
    expect(err('gbp_profile_update', svc({ kind: 'freeform', categoryId: 'categories/gcid:roofing_contractor', name: 'a'.repeat(141) }))).toBe(
      'services.0.name: Service name is over 140 characters.',
    )
    expect(ok(svc({ kind: 'structured', serviceTypeId: 'job_type_id:roof_repair', price: { currencyCode: 'USD', amount: 49.5 } })).ok).toBe(true)
    expect(err('gbp_profile_update', svc({ kind: 'structured', serviceTypeId: 'x', price: { currencyCode: 'usd', amount: 1 } }))).toContain(
      'currencyCode',
    )
    expect(
      err('gbp_profile_update', {
        ...base,
        services: [
          { kind: 'freeform', categoryId: 'categories/gcid:a', name: 'Skylights' },
          { kind: 'freeform', categoryId: 'categories/gcid:a', name: 'skylights ' },
        ],
      }),
    ).toBe('services: Each service can appear once.')
  })

  it('needs at least one change', () => {
    expect(err('gbp_profile_update', { ...base, manualSteps: ['Add the products by hand.'] })).toBe('Propose at least one change.')
    expect(err('gbp_profile_update', { description: 'x' })).toBe('reason: Reason is required.')
    expect(err('gbp_profile_update', { ...base, description: 'x', locationId: 'abc' })).toContain('locationId')
    expect(err('gbp_profile_update', { ...base, description: 'x', manualSteps: Array(11).fill('step') })).toContain('manualSteps')
  })

  it('current is not accepted from the agent', () => {
    const r = ok({ ...base, description: 'New text', current: CURRENT })
    expect(r.ok && r.data).toEqual({ ...base, description: 'New text' })
    // Stored: required, kept, and each change needs its before.
    expect(ok({ ...base, description: 'New text', current: CURRENT }, { stored: true })).toEqual({
      ok: true,
      kind: 'gbp_profile_update',
      data: { ...base, description: 'New text', current: CURRENT },
    })
    expect(ok({ ...base, description: 'New text' }, { stored: true }).ok).toBe(false)
    expect(err('gbp_profile_update', { ...base, description: 'x', services: [], current: CURRENT }, { stored: true })).toBe(
      "services: This change wasn't part of the proposal. Ask the agent to propose it.",
    )
    // A stored special-hours date that has since passed still parses (the window is checked on the way in).
    const passed = { ...base, specialHours: [{ date: '2026-12-01', closed: true }], current: { ...CURRENT, before: { specialHours: [] } } }
    expect(ok(passed, { stored: true }).ok).toBe(true)
  })

  it('approval options: ticked fields and the category confirmation', () => {
    expect(profileApprovalSchema.safeParse({ fields: ['description'] }).success).toBe(true)
    expect(profileApprovalSchema.safeParse({ fields: ['categories'], confirmCategoryChange: true }).success).toBe(true)
    expect(profileApprovalSchema.safeParse({ fields: [] }).success).toBe(false)
    expect(profileApprovalSchema.safeParse({ fields: ['products'] }).success).toBe(false)
  })
})

describe('gbp_post location (parity 2026-12-12)', () => {
  it('takes an optional locationId of digits', () => {
    expect(parseActionPayload('gbp_post', { body: 'Hi', locationId: '456' })).toMatchObject({ ok: true, data: { body: 'Hi', locationId: '456' } })
    expect(parseActionPayload('gbp_post', { body: 'Hi', locationId: 'locations/456' })).toEqual({
      ok: false,
      error: 'locationId: Business Profile id must be 1 to 30 digits.',
    })
  })

  it('locationTitle is server-filled: agent input drops it, the stored row keeps it', () => {
    const input = parseActionPayload('gbp_post', { body: 'Hi', locationId: '456', locationTitle: 'Made up' })
    expect(input.ok && 'locationTitle' in input.data).toBe(false)
    const stored = parseActionPayload('gbp_post', { body: 'Hi', locationId: '456', locationTitle: 'Acme Gutters' }, new Date(), { stored: true })
    expect(stored).toMatchObject({ ok: true, data: { locationTitle: 'Acme Gutters' } })
  })

  it('the button rule still applies to stored posts', () => {
    expect(parseActionPayload('gbp_post', { body: 'Hi', ctaType: 'BOOK' }, new Date(), { stored: true }).ok).toBe(false)
  })
})
