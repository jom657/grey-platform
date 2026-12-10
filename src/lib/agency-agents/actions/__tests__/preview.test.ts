import { describeAction } from '../preview'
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
})
