/** @jest-environment node */
// The public media route (W3 Task 9 adds kind `social`): the signed token names one file, served as a
// clean JPEG from the post's Drive image on the post's own client.
const socialPosts: Record<string, { imageDriveFileId: string | null; clientAccountId: string }> = {
  sp1: { imageDriveFileId: 'drive-social-1', clientAccountId: 'cB' },
  spNoImage: { imageDriveFileId: null, clientAccountId: 'cB' },
}
const blogPosts: Record<string, { imageDriveFileId: string | null; clientAccountId: string }> = {
  bp1: { imageDriveFileId: 'drive-blog-1', clientAccountId: 'cA' },
}
jest.mock('@/lib/prisma', () => ({
  __esModule: true,
  default: {
    clientSocialPost: { findUnique: jest.fn(async (a: { where: { id: string } }) => socialPosts[a.where.id] ?? null) },
    blogPost: { findUnique: jest.fn(async (a: { where: { id: string } }) => blogPosts[a.where.id] ?? null) },
    blogVideo: { findUnique: jest.fn(async () => null) },
  },
}))
const featuredImageJpeg = jest.fn<Promise<Buffer>, [string, unknown]>(async (id) => Buffer.from(`jpeg:${id}`))
jest.mock('@/lib/meta/image', () => ({ featuredImageJpeg: (...a: [string, unknown]) => featuredImageJpeg(...a) }))
jest.mock('@/lib/video-editor/drive-stream', () => ({ streamDriveFile: jest.fn() }))

import { signMediaToken } from '@/lib/meta/public-media'
import { GET } from '../route'

const get = (token: string) => GET(new Request('https://app.test/x'), { params: Promise.resolve({ token }) })

beforeEach(() => {
  jest.clearAllMocks()
  process.env.AUTH_SECRET = 's'
})

describe('GET /api/blog/public-media/[token]', () => {
  it('social kind serves the post image; a bad token 404s', async () => {
    const res = await get(signMediaToken({ kind: 'social', id: 'sp1' }))
    expect(res.status).toBe(200)
    expect(res.headers.get('Content-Type')).toBe('image/jpeg')
    expect(Buffer.from(await res.arrayBuffer()).toString()).toBe('jpeg:drive-social-1')
    expect(featuredImageJpeg).toHaveBeenCalledWith('drive-social-1', { clientAccountId: 'cB' })

    const bad = await get('not-a-token')
    expect(bad.status).toBe(404)
    const t = signMediaToken({ kind: 'social', id: 'sp1' })
    expect((await get(t.slice(0, -2) + (t.endsWith('AA') ? 'BB' : 'AA'))).status).toBe(404)
    expect(featuredImageJpeg).toHaveBeenCalledTimes(1)
  })

  it('a social post with no image, or no such post, 404s', async () => {
    expect((await get(signMediaToken({ kind: 'social', id: 'spNoImage' }))).status).toBe(404)
    expect((await get(signMediaToken({ kind: 'social', id: 'missing' }))).status).toBe(404)
    expect(featuredImageJpeg).not.toHaveBeenCalled()
  })

  it("a social token never reads a blog post's image with the same id, and an image token still serves the blog post", async () => {
    expect((await get(signMediaToken({ kind: 'social', id: 'bp1' }))).status).toBe(404)
    const res = await get(signMediaToken({ kind: 'image', id: 'bp1' }))
    expect(res.status).toBe(200)
    expect(featuredImageJpeg).toHaveBeenCalledWith('drive-blog-1', { clientAccountId: 'cA' })
  })
})
