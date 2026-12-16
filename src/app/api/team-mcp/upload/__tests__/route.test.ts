/**
 * @jest-environment node
 */
import type { Readable } from 'stream'

type Row = { id: string; agencyId: string; clientAccountId: string; name: string; mimeType: string; sizeBytes: bigint; status: string; uploadedByKeyId: string }
const ROWS: Row[] = []
const tenantAgencies: string[] = []
jest.mock('@/lib/tenant/db', () => ({
  tenantDb: (agencyId: string) => {
    tenantAgencies.push(agencyId)
    return {
      clientFile: {
        findFirst: async ({ where }: { where: { id: string; clientAccountId: string } }) =>
          ROWS.find((r) => r.agencyId === agencyId && r.id === where.id && r.clientAccountId === where.clientAccountId) ?? null,
      },
    }
  },
}))

const finishCalls: unknown[][] = []
let failStoredWrite = false
let failFailedWrite = false
/** The STORED write finds no row (the client was deleted or moved mid-upload). */
let storedRowGone = false
const uploadFolderFor = jest.fn()
jest.mock('@/lib/team-mcp/files', () => {
  const actual = jest.requireActual('@/lib/team-mcp/files')
  return {
    ...actual,
    claimUpload: async (agencyId: string, fileId: string) => {
      const r = ROWS.find((x) => x.agencyId === agencyId && x.id === fileId && x.status === 'PENDING')
      if (!r) return null
      r.status = 'UPLOADING'
      return { ...r }
    },
    finishUpload: async (agencyId: string, fileId: string, res: { failed?: true; driveFileId?: string }) => {
      finishCalls.push([agencyId, fileId, res])
      if (failStoredWrite && !res.failed) throw new Error('db down: secret')
      if (failFailedWrite && res.failed) throw new Error('db down: secret')
      if (storedRowGone && !res.failed) return 0
      const r = ROWS.find((x) => x.agencyId === agencyId && x.id === fileId && x.status === 'UPLOADING')
      if (r) r.status = res.failed ? 'FAILED' : 'STORED'
      return r ? 1 : 0
    },
    uploadFolderFor: (...a: unknown[]) => uploadFolderFor(...a),
  }
})
jest.mock('@/lib/platform/client-drive-read', () => ({ clientDriveRootFor: jest.fn() }))
jest.mock('@/lib/platform/client-drive', () => ({ DriveAccountError: class extends Error {} }))
const uploadStream = jest.fn()
const trashFile = jest.fn()
jest.mock('@/lib/blog/video/drive', () => ({
  ensureFolder: jest.fn(),
  uploadStream: (...a: unknown[]) => uploadStream(...a),
  trashFile: (...a: unknown[]) => trashFile(...a),
}))
const REVOKED = new Set<string>()
const teamKeyActive = jest.fn(async (id: string) => !REVOKED.has(id))
jest.mock('@/lib/team-mcp/keys', () => ({ teamKeyActive: (id: string) => teamKeyActive(id) }))
const queueTranscript = jest.fn()
jest.mock('@/lib/team-mcp/transcribe-queue', () => ({ queueTranscript: (...a: unknown[]) => queueTranscript(...a) }))

import { PUT } from '../[token]/route'
import { signUploadToken, UPLOAD_START_TTL_MS } from '@/lib/team-mcp/upload-token'
import { UPLOAD_OUT } from '@/lib/team-mcp/files'

const OLD_SECRET = process.env.AUTH_SECRET

/** Drive as a sink: reads every byte it is given, like a real request would. */
async function drain(body: Readable): Promise<number> {
  let n = 0
  for await (const chunk of body) n += (chunk as Buffer).length
  return n
}

function streamOf(chunks: Uint8Array[]): ReadableStream<Uint8Array> {
  let i = 0
  return new ReadableStream({
    pull(c) {
      if (i < chunks.length) c.enqueue(chunks[i++])
      else c.close()
    },
  })
}

function put(token: string, chunks: Uint8Array[], headers: Record<string, string> = {}) {
  const req = new Request(`https://app.test/api/team-mcp/upload/${token}`, {
    method: 'PUT',
    body: streamOf(chunks),
    headers,
    duplex: 'half',
  } as RequestInit)
  return PUT(req, { params: Promise.resolve({ token }) })
}

const bytes = (n: number) => new Uint8Array(n).fill(97)
const tokenFor = (fileId = 'f1', agencyId = 'A', clientAccountId = 'cA1') => signUploadToken({ fileId, agencyId, clientAccountId })!

beforeEach(() => {
  jest.clearAllMocks()
  process.env.AUTH_SECRET = 'test-secret'
  ROWS.length = 0
  tenantAgencies.length = 0
  finishCalls.length = 0
  failStoredWrite = false
  failFailedWrite = false
  storedRowGone = false
  REVOKED.clear()
  ROWS.push({ id: 'f1', agencyId: 'A', clientAccountId: 'cA1', name: 'call.mp3', mimeType: 'audio/mpeg', sizeBytes: BigInt(10), status: 'PENDING', uploadedByKeyId: 'k1' })
  ROWS.push({ id: 'g1', agencyId: 'A', clientAccountId: 'cA1', name: 'a.pdf', mimeType: 'application/pdf', sizeBytes: BigInt(10), status: 'PENDING', uploadedByKeyId: 'k1' })
  ROWS.push({ id: 'b1', agencyId: 'B', clientAccountId: 'cB1', name: 'b.mp3', mimeType: 'audio/mpeg', sizeBytes: BigInt(10), status: 'PENDING', uploadedByKeyId: 'k2' })
  uploadFolderFor.mockResolvedValue({ folderId: 'up1' })
  uploadStream.mockImplementation(async (_f: string, _n: string, _m: string, body: Readable) => {
    await drain(body)
    return { id: 'd1', url: 'https://drive.google.com/file/d/d1/view' }
  })
  trashFile.mockResolvedValue(undefined)
  queueTranscript.mockResolvedValue({ ok: true })
  jest.spyOn(console, 'error').mockImplementation(() => {})
  jest.spyOn(console, 'warn').mockImplementation(() => {})
})
afterEach(() => jest.restoreAllMocks())
afterAll(() => {
  if (OLD_SECRET === undefined) delete process.env.AUTH_SECRET
  else process.env.AUTH_SECRET = OLD_SECRET
})

describe('PUT /api/team-mcp/upload/[token]', () => {
  it('stores a body of exactly the declared size and queues the transcript', async () => {
    const res = await put(tokenFor(), [bytes(4), bytes(6)], { 'content-type': 'audio/mpeg' })
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ ok: true, fileId: 'f1' })
    const [folder, name, mime, , owner, opts] = uploadStream.mock.calls[0]
    expect([folder, name, mime, owner]).toEqual(['up1', 'call.mp3', 'audio/mpeg', { clientAccountId: 'cA1' }])
    expect(opts).toMatchObject(UPLOAD_OUT)
    expect(opts.signal).toBeInstanceOf(AbortSignal)
    expect(ROWS[0].status).toBe('STORED')
    expect(finishCalls[0]).toEqual(['A', 'f1', { driveFileId: 'd1', driveUrl: 'https://drive.google.com/file/d/d1/view' }])
    expect(queueTranscript).toHaveBeenCalledWith('A', 'f1')
    expect(trashFile).not.toHaveBeenCalled()
  })

  it('does not queue a transcript for a document', async () => {
    const res = await put(tokenFor('g1'), [bytes(10)])
    expect(res.status).toBe(200)
    expect(queueTranscript).not.toHaveBeenCalled()
  })

  it('refuses a bad, tampered or expired token with 401 and touches nothing', async () => {
    const expired = signUploadToken({ fileId: 'f1', agencyId: 'A', clientAccountId: 'cA1' }, Date.now() - UPLOAD_START_TTL_MS - 1)!
    for (const t of ['nope', tokenFor().replace(/^./, 'x'), expired]) {
      const res = await put(t, [bytes(10)])
      expect(res.status).toBe(401)
      expect(await res.json()).toEqual({ error: "This upload link isn't valid." })
    }
    expect(tenantAgencies).toEqual([])
    expect(uploadStream).not.toHaveBeenCalled()
    expect(ROWS[0].status).toBe('PENDING')
  })

  it('answers 409 on the second use', async () => {
    const t = tokenFor()
    expect((await put(t, [bytes(10)])).status).toBe(200)
    const again = await put(t, [bytes(10)])
    expect(again.status).toBe(409)
    expect(await again.json()).toEqual({ error: 'This upload link was already used.' })
    expect(uploadStream).toHaveBeenCalledTimes(1)
  })

  it('answers 413 when Content-Length is over the declared size, before claiming', async () => {
    const res = await put(tokenFor(), [bytes(11)], { 'content-length': '11' })
    expect(res.status).toBe(413)
    expect(ROWS[0].status).toBe('PENDING')
    expect(uploadStream).not.toHaveBeenCalled()
  })

  it('aborts a body that runs past the declared size, trashes the Drive file and fails the row', async () => {
    let signal: AbortSignal | undefined
    // Drive reads until the stream breaks, then (worst case) reports a file anyway.
    uploadStream.mockImplementation(async (_f: string, _n: string, _m: string, body: Readable, _o: unknown, opts: { signal: AbortSignal }) => {
      signal = opts.signal
      await drain(body).catch(() => 0)
      return { id: 'dBad', url: 'https://drive.google.com/file/d/dBad/view' }
    })
    const res = await put(tokenFor(), [bytes(6), bytes(6), bytes(6)])
    expect(res.status).toBe(500)
    expect(await res.json()).toEqual({ error: "The upload didn't finish. Ask for a new link." })
    expect(signal?.aborted).toBe(true)
    expect(trashFile).toHaveBeenCalledWith('dBad', { clientAccountId: 'cA1' }, UPLOAD_OUT)
    expect(ROWS[0].status).toBe('FAILED')
    expect(finishCalls).toEqual([['A', 'f1', { failed: true }]])
    expect(queueTranscript).not.toHaveBeenCalled()
  })

  it('fails a body that runs past the declared size when Drive rejects (no file to trash)', async () => {
    uploadStream.mockImplementation(async (_f: string, _n: string, _m: string, body: Readable) => {
      await drain(body)
      return { id: 'never', url: '' }
    })
    const res = await put(tokenFor(), [bytes(20)])
    expect(res.status).toBe(500)
    expect(trashFile).not.toHaveBeenCalled()
    expect(ROWS[0].status).toBe('FAILED')
  })

  it('fails a body that ends short of the declared size', async () => {
    uploadStream.mockImplementation(async (_f: string, _n: string, _m: string, body: Readable) => {
      await drain(body).catch(() => 0)
      return { id: 'dShort', url: 'https://drive.google.com/file/d/dShort/view' }
    })
    const res = await put(tokenFor(), [bytes(4)])
    expect(res.status).toBe(500)
    expect(trashFile).toHaveBeenCalledWith('dShort', { clientAccountId: 'cA1' }, UPLOAD_OUT)
    expect(ROWS[0].status).toBe('FAILED')
  })

  it('never echoes a Drive message', async () => {
    uploadStream.mockRejectedValue(new Error('Google: secret internal detail'))
    const res = await put(tokenFor(), [bytes(10)])
    expect(res.status).toBe(500)
    expect(JSON.stringify(await res.json())).not.toContain('secret')
    expect(ROWS[0].status).toBe('FAILED')
  })

  it('trashes the Drive file and fails the row when storing the row throws after Drive succeeded', async () => {
    failStoredWrite = true
    const res = await put(tokenFor(), [bytes(10)])
    expect(res.status).toBe(500)
    expect(await res.json()).toEqual({ error: "The upload didn't finish. Ask for a new link." })
    expect(trashFile).toHaveBeenCalledWith('d1', { clientAccountId: 'cA1' }, UPLOAD_OUT)
    expect(finishCalls[1]).toEqual(['A', 'f1', { failed: true }])
    expect(ROWS[0].status).toBe('FAILED')
    expect(queueTranscript).not.toHaveBeenCalled()
  })

  it('answers 503 and fails the row when uploads are off', async () => {
    uploadFolderFor.mockResolvedValue({ refusal: 'drive_off' })
    const res = await put(tokenFor(), [bytes(10)])
    expect(res.status).toBe(503)
    expect(uploadStream).not.toHaveBeenCalled()
    expect(ROWS[0].status).toBe('FAILED')
  })

  it("resolves A's file only through tenantDb(A); a token naming B for A's file finds nothing", async () => {
    await put(tokenFor(), [bytes(10)])
    expect(tenantAgencies.every((a) => a === 'A')).toBe(true)
    const crossed = await put(signUploadToken({ fileId: 'g1', agencyId: 'B', clientAccountId: 'cA1' })!, [bytes(10)])
    expect(crossed.status).toBe(401)
    expect(ROWS[1].status).toBe('PENDING')
    const wrongClient = await put(signUploadToken({ fileId: 'g1', agencyId: 'A', clientAccountId: 'cA2' })!, [bytes(10)])
    expect(wrongClient.status).toBe(401)
    expect(uploadStream).toHaveBeenCalledTimes(1)
  })

  it('gives a started upload 10 minutes (body plus Drive finishing), not 30', async () => {
    const timeout = jest.spyOn(AbortSignal, 'timeout')
    await put(tokenFor(), [bytes(10)])
    expect(timeout).toHaveBeenCalledWith(10 * 60_000)
  })

  it("a link made by a revoked key answers the invalid-link 401 and isn't used up", async () => {
    REVOKED.add('k1')
    const res = await put(tokenFor(), [bytes(10)])
    expect(res.status).toBe(401)
    expect(await res.json()).toEqual({ error: "This upload link isn't valid." })
    expect(teamKeyActive).toHaveBeenCalledWith('k1')
    expect(ROWS[0].status).toBe('PENDING')
    expect(uploadStream).not.toHaveBeenCalled()
    // Another key's link still works.
    expect((await put(tokenFor('b1', 'B', 'cB1'), [bytes(10)])).status).toBe(200)
  })

  it('trashes the Drive file and answers 500 when the STORED write finds no row (client deleted or moved)', async () => {
    storedRowGone = true
    const res = await put(tokenFor(), [bytes(10)])
    expect(res.status).toBe(500)
    expect(await res.json()).toEqual({ error: "The upload didn't finish. Ask for a new link." })
    expect(trashFile).toHaveBeenCalledWith('d1', { clientAccountId: 'cA1' }, UPLOAD_OUT)
    expect(queueTranscript).not.toHaveBeenCalled()
  })

  it('a database error while marking the row FAILED never replaces the route answer', async () => {
    failFailedWrite = true
    uploadFolderFor.mockResolvedValueOnce({ refusal: 'drive_off' })
    const off = await put(tokenFor(), [bytes(10)])
    expect(off.status).toBe(503)
    expect(await off.json()).toEqual({ error: 'File uploads are off on this server right now.' })

    uploadFolderFor.mockRejectedValueOnce(new Error('drive exploded'))
    const thrown = await put(tokenFor('g1'), [bytes(10)])
    expect(thrown.status).toBe(500)
    expect(await thrown.json()).toEqual({ error: "The upload didn't finish. Ask for a new link." })

    uploadStream.mockRejectedValueOnce(new Error('Google: broke'))
    const broke = await put(tokenFor('b1', 'B', 'cB1'), [bytes(10)])
    expect(broke.status).toBe(500)
    expect(await broke.json()).toEqual({ error: "The upload didn't finish. Ask for a new link." })
  })
})
