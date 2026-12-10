import { z } from 'zod'
import { CLIENT_SCOPE_REFUSAL, assertClientInScope, type RunContext } from '@/lib/agency-agents/run-context'
import { DriveAccountError } from '@/lib/platform/client-drive'
import {
  DriveIsFolderError,
  DriveOutsideRootError,
  DriveTooLargeError,
  DriveUnreadableTypeError,
  clientDriveRootFor,
  listClientDriveFolder,
  readClientDriveFile,
} from '@/lib/platform/client-drive-read'
import { MAX_INLINE_CHARS, err, fileResult, fitRows, ok, toAgentFileName, type AgentToolServer } from './tool-kit'

const clientId = z.string().min(1).max(64)
export const DRIVE_TEXT_PAGE = 45_000
/** Text longer than this is saved to ./in/ instead of paged inline. */
const DRIVE_INLINE_TEXT_MAX = 200_000
const NO_ROOT = 'This client has no Drive folder yet.'
const LIST_CUT_NOTE = 'More entries exist than fit in this result. Ask again with a smaller pageSize.'

const EXTENSIONS: Record<string, string> = {
  'text/plain': 'txt',
  'text/csv': 'csv',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': 'xlsx',
  'application/pdf': 'pdf',
  'application/json': 'json',
}
/** A safe C1 file name: the cleaned Drive name keeps its own extension, else one from the type. */
function driveFileName(name: string, mimeType: string, fileId: string): string {
  const own = name.match(/\.([A-Za-z0-9]{1,10})$/)
  const ext = own?.[1] ?? EXTENSIONS[mimeType] ?? 'bin'
  const fallback = `drive-file-${fileId.slice(0, 8)}`
  const clean = (t: string) => t.replace(/\.{2,}/g, '.').replace(/\.+$/, '')
  const stem = clean(clean(toAgentFileName(own ? name.slice(0, -own[0].length) : name, fallback)).slice(0, 99 - ext.length)) || fallback
  return `${stem}.${ext}`
}

/** A readable message for a Drive failure the agent can act on, or null (the wrapper then gives the generic error). */
function driveRefusal(e: unknown, outside: string, fileId = ''): string | null {
  if (e instanceof DriveIsFolderError) return `That is a folder. Use drive_list with folderId ${fileId} to see what is in it.`
  if (e instanceof DriveOutsideRootError) return outside
  if (e instanceof DriveTooLargeError) return 'That file is too large to read (over 25 MB).'
  if (e instanceof DriveUnreadableTypeError) return "That kind of file (a shortcut, form or similar) can't be read here."
  if (e instanceof DriveAccountError) return e.account === 'agency' ? "The agency's Drive login needs to be reconnected." : "Drive isn't connected for this agency."
  return null
}

export function registerAgentDriveTools(server: AgentToolServer, ctx: RunContext): void {
  const agencyId = ctx.token.agencyId

  server.tool(
    'drive_list',
    "Lists a folder in the client's Drive folder (default: the client's top folder). Only files the platform created or saved for this client are visible.",
    {
      clientAccountId: clientId,
      folderId: z.string().min(1).max(128).optional(),
      pageToken: z.string().max(1000).optional(),
      pageSize: z.number().int().min(1).max(100).optional(),
    },
    async ({ clientAccountId, folderId, pageToken, pageSize }) => {
      const scope = await assertClientInScope(ctx, clientAccountId)
      if ('error' in scope) return err(CLIENT_SCOPE_REFUSAL)

      const root = await clientDriveRootFor(agencyId, scope.id)
      if (!root) return err(NO_ROOT)
      const folder = folderId ?? root
      let page
      try {
        page = await listClientDriveFolder(agencyId, root, folder, { pageToken, pageSize: pageSize ?? 50 })
      } catch (e) {
        const text = driveRefusal(e, "That folder isn't in this client's Drive folder.")
        if (text) return err(text)
        throw e
      }
      const build = (entries: typeof page.entries, marker: boolean) => ({
        folderId: folder,
        entries,
        nextPageToken: marker ? null : page.nextPageToken,
        ...(marker ? { truncated: LIST_CUT_NOTE } : {}),
      })
      const { kept, cut } = fitRows(page.entries, (k) => build(k, true))
      return ok(build(kept, cut))
    },
  )

  server.tool(
    'drive_read',
    'Reads one file from the client\'s Drive folder. Docs as text, Sheets as CSV (first tab) or xlsx, text files inline (page with offset). PDFs, images, xlsx and long text are saved to ./in/. For a folder, use drive_list.',
    {
      clientAccountId: clientId,
      fileId: z.string().min(1).max(128),
      offset: z.number().int().min(0).optional(),
      sheetFormat: z.enum(['csv', 'xlsx']).optional(),
    },
    async ({ clientAccountId, fileId, offset, sheetFormat }) => {
      const scope = await assertClientInScope(ctx, clientAccountId)
      if ('error' in scope) return err(CLIENT_SCOPE_REFUSAL)

      const root = await clientDriveRootFor(agencyId, scope.id)
      if (!root) return err(NO_ROOT)
      let file
      try {
        file = await readClientDriveFile(agencyId, root, fileId, { sheetFormat: sheetFormat ?? 'csv' })
      } catch (e) {
        const text = driveRefusal(e, "That file isn't in this client's Drive folder.", fileId)
        if (text) return err(text)
        throw e
      }

      const { name, mimeType } = file
      const saved = (bytes: Buffer) =>
        fileResult(
          `${name}: ${bytes.length} bytes. Saved in ./in/.`,
          [{ name: driveFileName(name, mimeType, fileId), mimeType, bytes }],
          { name, mimeType, size: bytes.length },
        )
      if (file.bytes) return saved(file.bytes)

      const full = file.text ?? ''
      if (full.length > DRIVE_INLINE_TEXT_MAX) return saved(Buffer.from(full, 'utf8'))

      const start = offset ?? 0
      let size = DRIVE_TEXT_PAGE
      for (;;) {
        let text = full.slice(start, start + size)
        // Never end a page in the middle of a surrogate pair.
        if (text.length > 0 && start + text.length < full.length && /[\uD800-\uDBFF]/.test(text[text.length - 1])) text = text.slice(0, -1)
        const end = start + text.length
        const result = ok({ name, mimeType, text, nextOffset: end < full.length ? end : null })
        if (result.content[0].text.length <= MAX_INLINE_CHARS || size <= 1) return result
        size = Math.max(1, Math.floor(size / 2))
      }
    },
  )
}
