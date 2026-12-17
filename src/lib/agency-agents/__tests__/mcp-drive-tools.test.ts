/**
 * @jest-environment node
 */
jest.mock('@/lib/prisma', () => ({ __esModule: true, default: {} }))

const CLIENTS = [
  { id: 'cM1', agencyId: 'agency_magnet' },
  { id: 'cB1', agencyId: 'agB' },
  { id: 'cB2', agencyId: 'agB' },
]
jest.mock('@/lib/tenant/db', () => ({
  tenantDb: (agencyId: string) => ({
    clientAccount: {
      findFirst: (args: { where: { id: string } }) => Promise.resolve(CLIENTS.find((r) => r.agencyId === agencyId && r.id === args.where.id) ?? null),
    },
  }),
}))

const clientDriveRootFor = jest.fn()
const listClientDriveFolder = jest.fn()
const readClientDriveFile = jest.fn()
jest.mock('@/lib/platform/client-drive-read', () => ({
  ...jest.requireActual('@/lib/platform/client-drive-read'),
  clientDriveRootFor: (...a: unknown[]) => clientDriveRootFor(...a),
  listClientDriveFolder: (...a: unknown[]) => listClientDriveFolder(...a),
  readClientDriveFile: (...a: unknown[]) => readClientDriveFile(...a),
}))

import { DRIVE_TEXT_PAGE, registerAgentDriveTools } from '../mcp/drive-tools'
import { CLIENT_SCOPE_REFUSAL, type RunContext } from '../run-context'
import { DriveAccountError } from '@/lib/platform/client-drive'
import { DriveIsFolderError, DriveOutsideRootError, DriveTooLargeError, DriveUnreadableTypeError } from '@/lib/platform/client-drive-read'
import { MAX_INLINE_CHARS } from '../mcp/tool-kit'

type Block = { type?: string; text?: string; resource?: { uri: string; mimeType: string; blob: string } }
type Result = { content: Block[]; isError?: boolean }
type Handler = (args: Record<string, unknown>) => Promise<Result>
function setup(agencyId: string, clientAccountId: string | null) {
  const handlers: Record<string, Handler> = {}
  const ctx: RunContext = {
    token: { agencyId, clientAccountId, chatId: 'c', agentKey: 'assistant', access: 'AGENCY', exp: Date.now() + 60000 },
    agency: { id: agencyId, kind: agencyId === 'agency_magnet' ? 'HOUSE' : 'WHITE_LABEL', name: 'N' },
  }
  registerAgentDriveTools({ tool: (n: string, _d: string, _s: unknown, h: Handler) => { handlers[n] = h } } as never, ctx)
  return handlers
}
const text = (r: Result) => r.content[0].text as string
const body = (r: Result) => JSON.parse(text(r))
const list = (args: Record<string, unknown> = {}) => setup('agB', null).drive_list({ clientAccountId: 'cB1', ...args })
const read = (args: Record<string, unknown> = {}) => setup('agB', null).drive_read({ clientAccountId: 'cB1', fileId: 'f1', ...args })
const textFile = (name: string, t: string) => ({ name, mimeType: 'text/plain', text: t, bytes: null })

beforeEach(() => {
  for (const m of [clientDriveRootFor, listClientDriveFolder, readClientDriveFile]) m.mockReset()
  clientDriveRootFor.mockResolvedValue('ROOT_B1')
  listClientDriveFolder.mockResolvedValue({ entries: [{ id: 'd1', name: 'Doc', mimeType: 'x', size: null, modifiedTime: null, isFolder: false }], nextPageToken: null })
})

describe('drive_list', () => {
  it('agency B token is refused agency A client by id, with no Drive call', async () => {
    const r = await setup('agB', null).drive_list({ clientAccountId: 'cM1' })
    expect(r.isError).toBe(true)
    expect(text(r)).toBe(`Error: ${CLIENT_SCOPE_REFUSAL}`)
    expect(clientDriveRootFor).not.toHaveBeenCalled()
    expect(listClientDriveFolder).not.toHaveBeenCalled()
  })

  it('no folderId lists the client root', async () => {
    const r = await list()
    expect(listClientDriveFolder).toHaveBeenCalledWith('agB', 'ROOT_B1', 'ROOT_B1', { pageToken: undefined, pageSize: 50 })
    expect(body(r)).toMatchObject({ folderId: 'ROOT_B1', nextPageToken: null })
  })

  it('client with no root', async () => {
    clientDriveRootFor.mockResolvedValue(null)
    expect(text(await list())).toBe('Error: This client has no Drive folder yet.')
    expect(listClientDriveFolder).not.toHaveBeenCalled()
  })

  it('outside root reads as one refusal', async () => {
    listClientDriveFolder.mockRejectedValue(new DriveOutsideRootError())
    expect(text(await list({ folderId: 'x' }))).toBe("Error: That folder isn't in this client's Drive folder.")
  })

  it('broken agency login and no Drive read as readable errors', async () => {
    listClientDriveFolder.mockRejectedValueOnce(new DriveAccountError('x', 'agency'))
    expect(text(await list())).toBe("Error: The agency's Drive login needs to be reconnected.")
    listClientDriveFolder.mockRejectedValueOnce(new DriveAccountError('x', 'platform'))
    expect(text(await list())).toBe("Error: Drive isn't connected for this agency.")
  })

  it('a huge page of long names is cut with a marker and stays under the inline limit', async () => {
    const entries = Array.from({ length: 100 }, (_, i) => ({ id: `id${i}`, name: 'é'.repeat(2000), mimeType: 'x', size: null, modifiedTime: null, isFolder: false }))
    listClientDriveFolder.mockResolvedValue({ entries, nextPageToken: 'tok' })
    const r = await list({ pageSize: 100 })
    expect(text(r).length).toBeLessThanOrEqual(MAX_INLINE_CHARS)
    expect(body(r).truncated).toMatch(/smaller pageSize/)
    expect(body(r).entries.length).toBeLessThan(100)
    expect(text(r)).toContain('é')
  })

  it('rethrows an unknown error for the wrapper', async () => {
    listClientDriveFolder.mockRejectedValue(new Error('boom'))
    await expect(list()).rejects.toThrow('boom')
  })
})

describe('drive_read', () => {
  it('agency B token is refused agency A client by id, with no Drive call', async () => {
    const r = await setup('agB', null).drive_read({ clientAccountId: 'cM1', fileId: 'f1' })
    expect(text(r)).toBe(`Error: ${CLIENT_SCOPE_REFUSAL}`)
    expect(readClientDriveFile).not.toHaveBeenCalled()
  })

  it('passes the client root and the default sheet format', async () => {
    readClientDriveFile.mockResolvedValue(textFile('n.txt', 'hi'))
    await read()
    expect(readClientDriveFile).toHaveBeenCalledWith('agB', 'ROOT_B1', 'f1', { sheetFormat: 'csv' })
  })

  it('client with no root', async () => {
    clientDriveRootFor.mockResolvedValue(null)
    expect(text(await read())).toBe('Error: This client has no Drive folder yet.')
  })

  it('outside root reads as one refusal', async () => {
    readClientDriveFile.mockRejectedValue(new DriveOutsideRootError())
    expect(text(await read())).toBe("Error: That file isn't in this client's Drive folder.")
  })

  it('an in-root folder points to drive_list with its id; outside stays uniform', async () => {
    readClientDriveFile.mockRejectedValueOnce(new DriveIsFolderError())
    expect(text(await read({ fileId: 'F1' }))).toBe('Error: That is a folder. Use drive_list with folderId F1 to see what is in it.')
  })

  it('a Drive name ending in dots still gives a valid file name', async () => {
    readClientDriveFile.mockResolvedValue({ name: 'Report..', mimeType: 'application/pdf', text: null, bytes: Buffer.from('%PDF') })
    expect((await read()).content.at(-1)!.resource!.uri).toBe('agent-file:///Report.pdf')
    readClientDriveFile.mockResolvedValue({ name: 'a...b.', mimeType: 'text/plain', text: null, bytes: Buffer.from('x') })
    expect((await read()).content.at(-1)!.resource!.uri).toBe('agent-file:///a.b.txt')
  })

  it('too large and unreadable types read as plain messages', async () => {
    readClientDriveFile.mockRejectedValueOnce(new DriveTooLargeError())
    expect(text(await read())).toBe('Error: That file is too large to read (over 25 MB).')
    readClientDriveFile.mockRejectedValueOnce(new DriveUnreadableTypeError())
    expect(text(await read())).toBe("Error: That kind of file (a shortcut, form or similar) can't be read here.")
  })

  it('broken agency Drive login and no Drive read as readable errors', async () => {
    readClientDriveFile.mockRejectedValueOnce(new DriveAccountError('x', 'agency'))
    expect(text(await read())).toBe("Error: The agency's Drive login needs to be reconnected.")
    readClientDriveFile.mockRejectedValueOnce(new DriveAccountError('x', null))
    expect(text(await read())).toBe("Error: Drive isn't connected for this agency.")
  })

  it('short text comes back whole with no next offset', async () => {
    readClientDriveFile.mockResolvedValue(textFile('n.txt', 'héllo'))
    expect(body(await read())).toEqual({ name: 'n.txt', mimeType: 'text/plain', text: 'héllo', nextOffset: null })
  })

  it('long text is paged with nextOffset and stays under the inline limit', async () => {
    readClientDriveFile.mockResolvedValue(textFile('notes.txt', 'x'.repeat(120_000)))
    const r = await read({ offset: 0 })
    expect(body(r).nextOffset).toBe(DRIVE_TEXT_PAGE)
    expect(text(r).length).toBeLessThanOrEqual(MAX_INLINE_CHARS)
    const r2 = await read({ offset: 90_000 })
    expect(body(r2).text.length).toBe(30_000)
    expect(body(r2).nextOffset).toBeNull()
  })

  it('text full of quotes and new lines still fits the inline limit', async () => {
    readClientDriveFile.mockResolvedValue(textFile('q.txt', '"\n'.repeat(60_000)))
    const r = await read()
    expect(text(r).length).toBeLessThanOrEqual(MAX_INLINE_CHARS)
    expect(body(r).nextOffset).toBe(body(r).text.length)
  })

  it('multi-byte text near the limit stays valid UTF-8 and bounded', async () => {
    readClientDriveFile.mockResolvedValue(textFile('u.txt', '😀"'.repeat(40_000)))
    const r = await read()
    expect(text(r).length).toBeLessThanOrEqual(MAX_INLINE_CHARS)
    expect(body(r).text).not.toMatch(/[\uD800-\uDBFF]$/)
  })

  it('an offset past the end gives empty text and no next offset', async () => {
    readClientDriveFile.mockResolvedValue(textFile('n.txt', 'abc'))
    expect(body(await read({ offset: 10 }))).toMatchObject({ text: '', nextOffset: null })
  })

  it('text over 200,000 characters comes back as a file', async () => {
    readClientDriveFile.mockResolvedValue(textFile('Big notes', 'y'.repeat(200_001)))
    const r = await read()
    expect(r.content[0].text).toBe('Big notes: 200001 bytes. Saved in ./in/.')
    const last = r.content.at(-1)!
    expect(last.resource?.uri).toBe('agent-file:///Big-notes.txt')
    expect(Buffer.from(last.resource!.blob, 'base64').length).toBe(200_001)
  })

  it('a PDF comes back as a C1 block with a safe name, summary first', async () => {
    readClientDriveFile.mockResolvedValue({ name: 'Audit (Nov).pdf', mimeType: 'application/pdf', text: null, bytes: Buffer.from('%PDF') })
    const r = await read()
    expect(r.content[0].text).toBe('Audit (Nov).pdf: 4 bytes. Saved in ./in/.')
    expect(r.content.at(-1)!.resource!.uri).toBe('agent-file:///Audit-Nov-.pdf')
  })

  it('a name with nothing usable falls back to the file id', async () => {
    readClientDriveFile.mockResolvedValue({ name: '日本語', mimeType: 'application/pdf', text: null, bytes: Buffer.from('%PDF') })
    // withExtension makes "日本語.pdf", which keeps ".pdf" as its only safe part
    const r = await read({ fileId: 'abcdefghijkl' })
    expect(r.content.at(-1)!.resource!.uri).toBe('agent-file:///drive-file-abcdefgh.pdf')
  })

  it('a Sheet exported as xlsx gets an extension', async () => {
    readClientDriveFile.mockResolvedValue({ name: 'Data', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', text: null, bytes: Buffer.from('PK') })
    const r = await read({ sheetFormat: 'xlsx' })
    expect(r.content.at(-1)!.resource!.uri).toBe('agent-file:///Data.xlsx')
  })
})
