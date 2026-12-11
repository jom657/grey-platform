// The pure Business Profile update helpers (W3 Task 13): the Google body and mask, the "same as"
// normalizer, the before/after diff, per-field status and the result note.
import {
  PROFILE_FIELDS,
  PROFILE_MASK_PATH,
  buildProfilePatch,
  fieldStatuses,
  normalizeProfileField,
  parseProfileResultNote,
  profileDiff,
  profileLocale,
  profileResultNote,
  profileValuesFrom,
  serviceTypesOf,
  type ProfileValues,
} from '../profile-patch'
import type { GbpLocationProfile } from '../types'

const EMPTY: ProfileValues = {
  description: '',
  categories: { primary: '', additional: [] },
  regularHours: { periods: [] },
  specialHours: [],
  services: [],
}
const values = (over: Partial<ProfileValues>): ProfileValues => ({ ...EMPTY, ...over })

const ROOFING = 'categories/gcid:roofing_contractor'
const GUTTER = 'categories/gcid:gutter_cleaning_service'
const SIDING = 'categories/gcid:siding_contractor'

describe('mask paths', () => {
  it('pins description to profile.description (Step 0: switching to `profile` is this one line)', () => {
    expect(PROFILE_MASK_PATH).toEqual({
      description: 'profile.description',
      categories: 'categories',
      regularHours: 'regularHours',
      specialHours: 'specialHours',
      services: 'serviceItems',
    })
    expect(buildProfilePatch(values({ description: 'New text' }), ['description'])).toEqual({
      body: { profile: { description: 'New text' } },
      mask: ['profile.description'],
    })
  })
})

describe('buildProfilePatch', () => {
  it('hours become TimeOfDay with zero parts left out and 24:00 as a close', () => {
    const after = values({
      regularHours: {
        periods: [
          { day: 'MONDAY', open: '08:30', close: '17:00' },
          { day: 'TUESDAY', open: '00:00', close: '24:00' },
          { day: 'FRIDAY', open: '18:00', close: '02:00', closeDay: 'SATURDAY' },
        ],
      },
      specialHours: [
        { date: '2026-12-24', closed: false, open: '09:00', close: '13:15' },
        { date: '2026-12-25', closed: true, endDate: '2026-12-26' },
      ],
    })
    const { body, mask } = buildProfilePatch(after, ['regularHours', 'specialHours'])
    expect(mask).toEqual(['regularHours', 'specialHours'])
    expect(body.regularHours).toEqual({
      periods: [
        { openDay: 'MONDAY', openTime: { hours: 8, minutes: 30 }, closeDay: 'MONDAY', closeTime: { hours: 17 } },
        { openDay: 'TUESDAY', openTime: {}, closeDay: 'TUESDAY', closeTime: { hours: 24 } },
        { openDay: 'FRIDAY', openTime: { hours: 18 }, closeDay: 'SATURDAY', closeTime: { hours: 2 } },
      ],
    })
    expect(body.specialHours).toEqual({
      specialHourPeriods: [
        { startDate: { year: 2026, month: 12, day: 24 }, openTime: { hours: 9 }, closeTime: { hours: 13, minutes: 15 } },
        { startDate: { year: 2026, month: 12, day: 25 }, endDate: { year: 2026, month: 12, day: 26 }, closed: true },
      ],
    })
  })

  it('categories always send primary and additional together', () => {
    const after = values({ categories: { primary: SIDING, additional: [GUTTER] } })
    const { body, mask } = buildProfilePatch(after, ['categories'])
    expect(mask).toEqual(['categories'])
    expect(body.categories).toEqual({ primaryCategory: { name: SIDING }, additionalCategories: [{ name: GUTTER }] })
    // No additional categories still sends the empty list.
    expect(buildProfilePatch(values({ categories: { primary: ROOFING, additional: [] } }), ['categories']).body.categories).toEqual({
      primaryCategory: { name: ROOFING },
      additionalCategories: [],
    })
  })

  it('services map to structured and free-form items with Money prices', () => {
    const after = values({
      services: [
        { kind: 'structured', serviceTypeId: 'job_type_id:roof_repair', description: 'Leaks fixed', price: { currencyCode: 'USD', amount: 49.5 } },
        { kind: 'freeform', categoryId: ROOFING, name: 'Skylight install', price: { currencyCode: 'USD', amount: 300 } },
        { kind: 'structured', serviceTypeId: 'job_type_id:gutter_cleaning' },
      ],
    })
    const { body } = buildProfilePatch(after, ['services'], 'en')
    expect(body.serviceItems).toEqual([
      {
        structuredServiceItem: { serviceTypeId: 'job_type_id:roof_repair', description: 'Leaks fixed' },
        price: { currencyCode: 'USD', units: '49', nanos: 500000000 },
      },
      {
        freeFormServiceItem: { category: ROOFING, label: { displayName: 'Skylight install', languageCode: 'en' } },
        price: { currencyCode: 'USD', units: '300', nanos: 0 },
      },
      { structuredServiceItem: { serviceTypeId: 'job_type_id:gutter_cleaning' } },
    ])
  })

  it('mask has only the ticked fields, in a fixed order', () => {
    const after = values({ description: 'x', categories: { primary: ROOFING, additional: [] }, services: [] })
    const { body, mask } = buildProfilePatch(after, ['services', 'description'])
    expect(mask).toEqual(['profile.description', 'serviceItems'])
    expect(Object.keys(body).sort()).toEqual(['profile', 'serviceItems'])
    expect(body.categories).toBeUndefined()
  })
})

describe('normalizeProfileField', () => {
  it('normalize ignores order and whitespace', () => {
    expect(normalizeProfileField('description', '  We fix roofs.  \r\n')).toBe(normalizeProfileField('description', 'We fix roofs.'))
    expect(normalizeProfileField('description', 'We fix roofs.')).not.toBe(normalizeProfileField('description', 'We fix gutters.'))
    expect(normalizeProfileField('categories', { primary: ROOFING, additional: [GUTTER, SIDING] })).toBe(
      normalizeProfileField('categories', { primary: ROOFING, additional: [SIDING, GUTTER] }),
    )
    expect(normalizeProfileField('categories', { primary: ROOFING, additional: [GUTTER] })).not.toBe(
      normalizeProfileField('categories', { primary: GUTTER, additional: [ROOFING] }),
    )
    expect(
      normalizeProfileField('regularHours', {
        periods: [
          { day: 'TUESDAY', open: '08:00', close: '17:00' },
          { day: 'MONDAY', open: '13:00', close: '17:00', closeDay: 'MONDAY' },
          { day: 'MONDAY', open: '08:00', close: '12:00' },
        ],
      }),
    ).toBe(
      normalizeProfileField('regularHours', {
        periods: [
          { day: 'MONDAY', open: '08:00', close: '12:00' },
          { day: 'MONDAY', open: '13:00', close: '17:00' },
          { day: 'TUESDAY', open: '08:00', close: '17:00' },
        ],
      }),
    )
    expect(
      normalizeProfileField('services', [
        { kind: 'freeform', categoryId: ROOFING, name: 'Skylights ', price: { currencyCode: 'USD', amount: 49.5 } },
        { kind: 'structured', serviceTypeId: 'a' },
      ]),
    ).toBe(
      normalizeProfileField('services', [
        { kind: 'structured', serviceTypeId: 'a', description: '' },
        { kind: 'freeform', categoryId: ROOFING, name: 'Skylights', price: { currencyCode: 'USD', amount: 49.500001 } },
      ]),
    )
    expect(normalizeProfileField('specialHours', [{ date: '2026-12-25', closed: true, open: '09:00' }])).toBe(
      normalizeProfileField('specialHours', [{ date: '2026-12-25', closed: true }]),
    )
    // A missing value reads as the field's empty value.
    expect(normalizeProfileField('services', undefined)).toBe(normalizeProfileField('services', []))
  })
})

describe('profileValuesFrom', () => {
  const live: GbpLocationProfile = {
    title: 'Acme Roofing',
    primaryCategory: 'Roofing contractor',
    additionalCategories: ['Gutter cleaning service'],
    primaryCategoryId: ROOFING,
    additionalCategoryIds: [GUTTER],
    regionCode: null,
    languageCode: null,
    services: [
      { kind: 'structured', serviceTypeId: 'job_type_id:roof_repair', name: null, description: 'Leaks fixed', price: { currencyCode: 'USD', units: '49', nanos: 500000000 } },
      { kind: 'freeform', categoryId: ROOFING, name: 'Skylights', description: null, price: null },
    ],
    canModifyServiceList: true,
    hasPendingEdits: false,
    phone: null,
    website: null,
    address: null,
    serviceArea: [],
    regularHours: [
      { day: 'MONDAY', open: '08:00', close: '17:00' },
      { day: 'FRIDAY', open: '18:00', close: '02:00', closeDay: 'SATURDAY' },
    ],
    specialHours: [{ date: '2026-12-25', closed: true }],
    description: null,
    openStatus: 'OPEN',
    mapsUri: null,
  }

  it('maps a live profile into the payload shape', () => {
    expect(profileValuesFrom(live)).toEqual({
      description: '',
      categories: { primary: ROOFING, additional: [GUTTER] },
      regularHours: {
        periods: [
          { day: 'MONDAY', open: '08:00', close: '17:00' },
          { day: 'FRIDAY', open: '18:00', close: '02:00', closeDay: 'SATURDAY' },
        ],
      },
      specialHours: [{ date: '2026-12-25', closed: true }],
      services: [
        { kind: 'structured', serviceTypeId: 'job_type_id:roof_repair', description: 'Leaks fixed', price: { currencyCode: 'USD', amount: 49.5 } },
        { kind: 'freeform', categoryId: ROOFING, name: 'Skylights' },
      ],
    })
  })

  it('a mapped live value equals the same proposal, so "same as" checks hold', () => {
    const mapped = profileValuesFrom(live)
    for (const f of PROFILE_FIELDS) expect(normalizeProfileField(f, mapped[f])).toBe(normalizeProfileField(f, structuredClone(mapped[f])))
    expect(normalizeProfileField('services', mapped.services)).toBe(
      normalizeProfileField('services', [
        { kind: 'freeform', categoryId: ROOFING, name: 'Skylights' },
        { kind: 'structured', serviceTypeId: 'job_type_id:roof_repair', description: 'Leaks fixed', price: { currencyCode: 'USD', amount: 49.5 } },
      ]),
    )
  })

  it('region and language fall back to US and en', () => {
    expect(profileLocale(live)).toEqual({ regionCode: 'US', languageCode: 'en' })
    expect(profileLocale({ regionCode: 'CA', languageCode: 'fr' })).toEqual({ regionCode: 'CA', languageCode: 'fr' })
  })

  it('service types of categories, with names by id', () => {
    const r = serviceTypesOf([{ id: ROOFING, name: 'Roofing contractor', serviceTypes: [{ serviceTypeId: 't1', name: 'Roof repair' }] }])
    expect(r.serviceTypes).toEqual([{ categoryId: ROOFING, serviceTypeId: 't1', name: 'Roof repair' }])
    expect(r.serviceTypeNames).toEqual({ t1: 'Roof repair' })
    expect(r.categories).toHaveLength(1)
  })
})

describe('profileDiff', () => {
  const names = {
    categoryNames: { [ROOFING]: 'Roofing contractor', [GUTTER]: 'Gutter cleaning service', [SIDING]: 'Siding contractor' },
    serviceTypeNames: { 'job_type_id:roof_repair': 'Roof repair', 'job_type_id:gutter_cleaning': 'Gutter cleaning' },
  }

  it('diff marks removed services and changed days', () => {
    const before = values({
      description: 'Old text',
      categories: { primary: ROOFING, additional: [GUTTER] },
      regularHours: {
        periods: [
          { day: 'MONDAY', open: '08:00', close: '17:00' },
          { day: 'TUESDAY', open: '08:00', close: '12:00' },
          { day: 'TUESDAY', open: '13:00', close: '17:00' },
        ],
      },
      specialHours: [{ date: '2026-12-25', closed: true }, { date: '2026-12-31', closed: false, open: '09:00', close: '12:00' }],
      services: [
        { kind: 'structured', serviceTypeId: 'job_type_id:roof_repair' },
        { kind: 'structured', serviceTypeId: 'job_type_id:gutter_cleaning', description: 'Old' },
        { kind: 'freeform', categoryId: ROOFING, name: 'Skylights' },
      ],
    })
    const after = values({
      description: 'New text',
      categories: { primary: SIDING, additional: [GUTTER, ROOFING] },
      regularHours: {
        periods: [
          { day: 'MONDAY', open: '08:00', close: '17:00' },
          { day: 'TUESDAY', open: '08:00', close: '17:00' },
          { day: 'SATURDAY', open: '00:00', close: '24:00' },
        ],
      },
      specialHours: [{ date: '2026-12-31', closed: false, open: '09:00', close: '14:00' }, { date: '2027-01-01', closed: true }],
      services: [
        { kind: 'structured', serviceTypeId: 'job_type_id:gutter_cleaning', description: 'New', price: { currencyCode: 'USD', amount: 99 } },
        { kind: 'freeform', categoryId: ROOFING, name: 'Skylights' },
        { kind: 'freeform', categoryId: ROOFING, name: 'Chimney flashing' },
      ],
    })
    const d = profileDiff(before, after, [...PROFILE_FIELDS], names)
    expect(d.description).toEqual({ before: 'Old text', after: 'New text' })
    expect(d.categories).toEqual({
      primaryBefore: 'Roofing contractor',
      primaryAfter: 'Siding contractor',
      added: ['Roofing contractor'],
      removed: [],
      kept: ['Gutter cleaning service'],
    })
    expect(d.regularHours).toHaveLength(7)
    expect(d.regularHours?.[0]).toEqual({ day: 'Monday', before: '08:00–17:00', after: '08:00–17:00', changed: false })
    expect(d.regularHours?.[1]).toEqual({ day: 'Tuesday', before: '08:00–12:00, 13:00–17:00', after: '08:00–17:00', changed: true })
    expect(d.regularHours?.[5]).toEqual({ day: 'Saturday', before: 'Closed', after: 'Open 24 hours', changed: true })
    expect(d.regularHours?.[6]).toEqual({ day: 'Sunday', before: 'Closed', after: 'Closed', changed: false })
    expect(d.specialHours).toEqual({
      added: ['2027-01-01: Closed'],
      removed: ['2026-12-25: Closed'],
      changed: [{ date: '2026-12-31', before: '09:00–12:00', after: '09:00–14:00' }],
    })
    expect(d.services?.removed).toEqual(['Roof repair'])
    expect(d.services?.added).toEqual(['Chimney flashing'])
    expect(d.services?.kept).toEqual(['Skylights'])
    expect(d.services?.changed).toEqual([{ name: 'Gutter cleaning', before: 'Old', after: 'New · USD 99.00' }])
  })

  it('only the asked fields are in the diff; an unknown id shows as itself', () => {
    const d = profileDiff(EMPTY, values({ categories: { primary: 'categories/gcid:new_one', additional: [] } }), ['categories'])
    expect(Object.keys(d)).toEqual(['categories'])
    expect(d.categories?.primaryAfter).toBe('categories/gcid:new_one')
  })
})

describe('fieldStatuses', () => {
  it('field status: pending, changed by Google, applied', () => {
    const after = values({ description: 'New', services: [{ kind: 'freeform', categoryId: ROOFING, name: 'Skylights' }], categories: { primary: ROOFING, additional: [] } })
    const live = values({ description: 'Old', services: [{ kind: 'freeform', categoryId: ROOFING, name: 'Skylights' }], categories: { primary: GUTTER, additional: [] } })
    // A `profile` entry in pendingMask covers profile.description.
    expect(fieldStatuses(['description', 'services', 'categories'], after, live, ['profile'], [])).toEqual([
      { field: 'description', status: 'pending' },
      { field: 'services', status: 'applied' },
      { field: 'categories', status: 'changed_by_google' },
    ])
    expect(fieldStatuses(['services'], after, live, [], ['serviceItems'])).toEqual([{ field: 'services', status: 'changed_by_google' }])
    expect(fieldStatuses(['description'], after, after, ['profile.description'], [])).toEqual([{ field: 'description', status: 'pending' }])
    expect(fieldStatuses(['description'], after, after, ['regularHours'], [])).toEqual([{ field: 'description', status: 'applied' }])
  })
})

describe('profileResultNote', () => {
  const statuses = [
    { field: 'description' as const, status: 'applied' as const },
    { field: 'services' as const, status: 'pending' as const },
    { field: 'categories' as const, status: 'changed_by_google' as const },
  ]

  it('result note says verify again after a category change', () => {
    const note = profileResultNote(statuses, { verifyAgain: true, statusUnknown: false })
    expect(note.split('\n')).toEqual([
      'Description: applied.',
      "Services: waiting for Google's review.",
      'Categories: Google shows a different value. Check Business Profile.',
      'Google wants this profile verified again. Open Business Profile to verify it.',
    ])
    expect(profileResultNote(statuses, { verifyAgain: false, statusUnknown: false })).not.toContain('verified again')
  })

  it('status unknown gives the check line only', () => {
    expect(profileResultNote(statuses, { verifyAgain: true, statusUnknown: true })).toBe(
      "Sent. Google's status couldn't be read; check Business Profile.",
    )
  })

  it('a note reads back as lines with their status', () => {
    const note = profileResultNote(statuses, { verifyAgain: true, statusUnknown: false })
    expect(parseProfileResultNote(note).map((l) => l.status)).toEqual(['applied', 'pending', 'changed_by_google', null])
    expect(parseProfileResultNote(null)).toEqual([])
  })
})
