import { describeAction, describeTeamWork } from '../preview'
import type { ActionPayloadMap } from '../kinds'

describe('describeAction', () => {
  it('social preview names the route and channels', () => {
    const data: ActionPayloadMap['social_post'] = {
      text: 'Hello',
      channels: ['facebook', 'instagram'],
      imageFile: 'a.png',
      scheduledFor: '2026-12-20T09:00:00Z',
    }
    const hl = describeAction('social_post', data, { via: 'HIGHLEVEL' })
    expect(hl.title).toBe('Social post')
    expect(hl.via).toBe('Through HighLevel Social Planner')
    expect(hl.fields).toContainEqual({ label: 'Channels', value: 'Facebook, Instagram' })
    expect(hl.scheduledFor).toBe('2026-12-20T09:00:00Z')
    expect(hl.imageFile).toBe('a.png')
    expect(describeAction('social_post', data, { via: 'PLATFORM' }).via).toBe("Through the client's connected channels")
    expect(describeAction('social_post', data).via).toBeNull()
  })

  it('review reply preview carries the review', () => {
    const review = { reviewer: 'Sam', stars: 2, comment: 'Late.' }
    const p = describeAction('gbp_review_reply', { reviewId: 'r1', text: 'Sorry.' }, { review })
    expect(p.title).toBe('Reply to a review')
    expect(p.review).toEqual(review)
    expect(p.body).toBe('Sorry.')
  })

  it('titles match the spec', () => {
    expect(describeAction('gbp_post', { body: 'x' }).title).toBe('Business Profile post')
    expect(describeAction('wp_draft', { type: 'post', title: 't', markdown: 'm' }).title).toBe('WordPress draft post')
    expect(describeAction('wp_draft', { type: 'page', title: 't', markdown: 'm' }).title).toBe('WordPress draft page')
    expect(describeAction('wp_update_draft', { wordpressPostId: '12', type: 'post', title: 't' }).title).toBe('Update a WordPress draft')
    expect(describeAction('drive_save', { fileName: 'a.csv' }).title).toBe('Save a file to Drive')
    expect(describeAction('google_doc', { title: 't', markdown: 'm' }).title).toBe('Google Doc')
    expect(
      describeAction('seo_fix', {
        type: 'SCHEMA',
        pageUrl: 'https://a.example/',
        jsonLd: { a: 1 },
        notes: '',
        missingFacts: [],
      }).title,
    ).toBe('SEO fix: schema')
    expect(
      describeAction('seo_fix', {
        type: 'TITLE_META',
        pageUrl: 'https://a.example/',
        title: 't',
        metaDescription: 'm',
        altTitle: 'at',
        altMetaDescription: 'am',
        why: 'w',
      }).title,
    ).toBe('SEO fix: title and meta')
  })

  it('no vendor names', () => {
    const previews = [
      describeAction('gbp_post', { body: 'x', ctaType: 'BOOK', ctaUrl: 'https://a.example/' }),
      describeAction('social_post', { text: 'x', channels: ['gbp', 'x'] }, { via: 'HIGHLEVEL' }),
      describeAction('social_post', { text: 'x', channels: ['linkedin'] }, { via: 'PLATFORM' }),
      describeAction('drive_save', { fileName: 'a.csv', folder: 'Reports' }),
    ]
    const all = JSON.stringify(previews)
    for (const word of ['OpenAI', 'DataForSEO', 'Magnet', 'Sonic']) expect(all).not.toContain(word)
  })

  it('profile preview lists the changed fields and carries the diff', () => {
    const ROOFING = 'categories/gcid:roofing_contractor'
    const SIDING = 'categories/gcid:siding_contractor'
    const data: ActionPayloadMap['gbp_profile_update'] = {
      reason: 'The description misses the main services.',
      description: 'New text',
      categories: { primary: SIDING, additional: [] },
      services: [{ kind: 'freeform', categoryId: ROOFING, name: 'Skylights' }],
      manualSteps: ['Add the roofing products by hand.'],
      current: {
        locationName: 'accounts/9/locations/123',
        locationTitle: 'Acme Roofing',
        regionCode: 'US',
        languageCode: 'en',
        before: {
          description: 'Old text',
          categories: { primary: ROOFING, additional: [] },
          services: [{ kind: 'structured', serviceTypeId: 'job_type_id:roof_repair' }],
        },
        categoryNames: { [ROOFING]: 'Roofing contractor', [SIDING]: 'Siding contractor' },
        serviceTypeNames: { 'job_type_id:roof_repair': 'Roof repair' },
      },
    }
    const p = describeAction('gbp_profile_update', data)
    expect(p.title).toBe('Business Profile update')
    expect(p.fields).toEqual([
      { label: 'Location', value: 'Acme Roofing' },
      { label: 'Changes', value: 'Description, Categories, Services' },
    ])
    expect(p.body).toBe('The description misses the main services.')
    expect(p.profile?.fields).toEqual(['description', 'categories', 'services'])
    expect(p.profile?.manualSteps).toEqual(['Add the roofing products by hand.'])
    expect(p.profile?.diff.description).toEqual({ before: 'Old text', after: 'New text' })
    expect(p.profile?.diff.categories).toMatchObject({ primaryBefore: 'Roofing contractor', primaryAfter: 'Siding contractor' })
    expect(p.profile?.diff.services).toMatchObject({ added: ['Skylights'], removed: ['Roof repair'] })
    expect(describeAction('gbp_post', { body: 'x' }).profile).toBeNull()
  })
})

describe('gbp_post location', () => {
  it('shows the chosen location, by name when known', () => {
    expect(describeAction('gbp_post', { body: 'x', locationId: '456', locationTitle: 'Acme Gutters' }).fields).toContainEqual({ label: 'Location', value: 'Acme Gutters (456)' })
    expect(describeAction('gbp_post', { body: 'x', locationId: '456' }).fields).toContainEqual({ label: 'Location', value: '456' })
    expect(describeAction('gbp_post', { body: 'x' }).fields.find((f) => f.label === 'Location')).toBeUndefined()
  })
})

describe("describeTeamWork: our team's live work as an agency sees it", () => {
  const profile = {
    reason: 'INTERNAL reason',
    description: 'New text',
    services: [{ kind: 'freeform', categoryId: 'categories/gcid:roofer', name: 'Gutter cleaning' }],
    manualSteps: ['Ask Sam for the photos'],
    current: {
      locationName: 'accounts/1/locations/777',
      locationTitle: 'Acme Roofing',
      regionCode: 'US',
      languageCode: 'en',
      before: { description: 'Old text', services: [] },
      categoryNames: {},
      serviceTypeNames: {},
    },
  } as unknown as ActionPayloadMap['gbp_profile_update']

  it('a profile update shows only the ticked fields, without the reason or the steps for staff', () => {
    const p = describeTeamWork('gbp_profile_update', profile, { approval: { fields: ['description'] } })
    expect(p.fields).toEqual([{ label: 'Location', value: 'Acme Roofing' }, { label: 'Changes', value: 'Description' }])
    expect(p.body).toBeNull()
    expect(p.profile).toEqual({ diff: { description: { before: 'Old text', after: 'New text' } }, fields: ['description'], manualSteps: [] })
    expect(JSON.stringify(p)).not.toMatch(/INTERNAL|Sam|Gutter|777/)
  })

  it.each([[undefined], [null], [{}], ['description'], [{ fields: [] }], [{ fields: 'description' }], [{ fields: ['nonsense', 'description'] }]])(
    'a profile update with approval %j shows no field and no value',
    (approval) => {
      const p = describeTeamWork('gbp_profile_update', profile, { approval })
      expect(p.fields).toEqual([{ label: 'Location', value: 'Acme Roofing' }])
      expect(p.profile).toEqual({ diff: {}, fields: [], manualSteps: [] })
      expect(JSON.stringify(p)).not.toMatch(/INTERNAL|text|Gutter/)
    },
  )

  describe('a Business Profile post', () => {
    const data: ActionPayloadMap['gbp_post'] = { body: 'Proposed', ctaType: 'SHOP', ctaUrl: 'https://proposed.test', imageFile: 'a.png', scheduledFor: '2026-12-20T09:00:00Z' }
    const post = { body: 'Published', ctaType: 'BOOK', ctaUrl: 'https://published.test' }

    it('is the published text and button, with no schedule', () => {
      const p = describeTeamWork('gbp_post', data, { post, runImage: true })
      expect(p).toMatchObject({ body: 'Published', imageFile: 'a.png', scheduledFor: null })
      expect(p.fields).toEqual([{ label: 'Button', value: 'Book' }, { label: 'Button link', value: 'https://published.test' }])
    })

    it('shows the button as it is sent to Google: none without a link, Learn more without a type', () => {
      expect(describeTeamWork('gbp_post', data, { post: { ...post, ctaUrl: null } }).fields).toEqual([])
      expect(describeTeamWork('gbp_post', data, { post: { ...post, ctaType: null } }).fields[0]).toEqual({ label: 'Button', value: 'Learn more' })
    })

    it('names no image unless it is still the run image, and refuses without the post', () => {
      expect(describeTeamWork('gbp_post', data, { post }).imageFile).toBeNull()
      expect(() => describeTeamWork('gbp_post', data, {})).toThrow()
    })

    it('names its location without the Google id', () => {
      const bare = { post: { body: 'Hi', ctaType: null, ctaUrl: null } }
      expect(describeTeamWork('gbp_post', { body: 'Hi', locationId: '456', locationTitle: 'Acme Gutters' }, bare).fields).toEqual([{ label: 'Location', value: 'Acme Gutters' }])
      expect(describeTeamWork('gbp_post', { body: 'Hi', locationId: '456' }, bare).fields).toEqual([])
    })
  })

  it('a social post lists only the channels that went out', () => {
    const data: ActionPayloadMap['social_post'] = { text: 'Hi', channels: ['facebook', 'linkedin'] }
    expect(describeTeamWork('social_post', data, { channels: ['linkedin'] }).fields).toEqual([{ label: 'Channels', value: 'LinkedIn' }])
    expect(describeTeamWork('social_post', data, {}).fields).toEqual([])
  })

  it('refuses a kind it has no rule for', () => {
    expect(() => describeTeamWork('google_doc', { title: 't', markdown: 'm' }, {})).toThrow()
  })
})
