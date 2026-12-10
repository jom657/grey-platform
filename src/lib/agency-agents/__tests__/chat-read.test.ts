import { toLargeFileViews } from '../chat-read'

const SHA = 'e'.repeat(64)
const FINISHED = new Date('2026-12-09T10:00:00Z')

describe('toLargeFileViews', () => {
  const raw = [
    { name: 'site.zip', size: 40_000_000, sha256: SHA },
    { name: 'video.mp4', size: 90_000_000, sha256: SHA, driveFileId: 'D1', driveUrl: 'https://drive.google.com/file/d/D1/view' },
    { name: '../bad', size: 1, sha256: SHA },
  ]

  it('shows each valid file with its expiry 7 days after the run and its Drive link', () => {
    expect(toLargeFileViews(raw, FINISHED, new Date('2026-12-10T00:00:00Z'))).toEqual([
      { name: 'site.zip', size: 40_000_000, expiresAt: '2026-12-16T10:00:00.000Z', expired: false, driveUrl: null },
      { name: 'video.mp4', size: 90_000_000, expiresAt: '2026-12-16T10:00:00.000Z', expired: false, driveUrl: 'https://drive.google.com/file/d/D1/view' },
    ])
  })

  it('is expired from the 7-day mark on', () => {
    expect(toLargeFileViews(raw, FINISHED, new Date('2026-12-16T10:00:00Z')).every((f) => f.expired)).toBe(true)
  })

  it('shows nothing for an unfinished reply or a non-array', () => {
    expect(toLargeFileViews(raw, null, FINISHED)).toEqual([])
    expect(toLargeFileViews({}, FINISHED, FINISHED)).toEqual([])
  })
})
