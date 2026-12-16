// Team agent MCP file tools (Task 6). Client data only through tenantDb(agencyId) or helpers that
// take agencyId (ESLint bans @/lib/prisma here); every tool calls assertClient first.
// `env.baseUrl` is the app's public URL (never taken from the request).
import { z } from 'zod'
import { NO_SECRETS, OUTSIDER_TEXT } from './descriptions'
import type { ClientFileKind } from '@prisma/client'
import { err, isToolFileName, MAX_INLINE_CHARS, ok, toAgentFileName, type AgentToolServer } from '@/lib/agency-agents/mcp/tool-kit'
import { uploadReplace } from '@/lib/blog/video/drive'
import { clientDriveRootFor, DRIVE_READ_MAX_BYTES, readClientDriveFile } from '@/lib/platform/client-drive-read'
import { assertClient, type TeamContext } from './context'
import {
  UPLOAD_MAX_BYTES, UPLOAD_OUT, UPLOAD_REFUSAL_TEXT, getStoredClientFile, kindIsRecording, listClientFiles,
  recordStoredNote, createPendingFile, notesFolderFor, uploadFolderFor, uploadTypeAllowed,
} from './files'
import { queueTranscript } from './transcribe-queue'
import { UPLOAD_START_TTL_MS, signUploadToken, uploadsConfigured } from './upload-token'

const NOT_FOUND = 'Not found.'
const READ_FAILED = "That file couldn't be read right now."
const NOT_SET_UP = "File uploads aren't set up on this server."
const NOTE_MAX_CHARS = 200_000
const NOTE_NO_TITLE = 'Give the note a title with letters or numbers.'
/** A QUEUED transcript nobody claimed for this long lost its job (Redis restart, say) and may be queued again. */
const LOST_JOB_MS = 60 * 60_000
/** A claim this old belongs to a job that died mid-run (the same age the nightly sweep fails it at). */
const STALE_CLAIM_MS = 6 * 60 * 60_000
const CLAIM_PREFIX = 'running:'
const NOT_RETRYABLE =
  'Only a recording whose transcript failed, never started, has waited in the queue for over an hour, or has been transcribing for over 6 hours can be retried.'
/** The host closes a request whose body isn't in within 5 minutes (Railway); said in the tool and its result. */
const UPLOAD_FINISH_NOTE = 'The upload must finish within 5 minutes of starting (a 500 MB file needs about 14 Mbps).'

/** The note's file name: the cleaned title (at most 96 characters, no trailing "." or "-") plus ".txt", or null. */
export function noteFileName(title: string): string | null {
  const base = toAgentFileName(title, '').slice(0, 96).replace(/[.-]+$/, '')
  if (!base) return null
  const name = `${base}.txt`
  return isToolFileName(name) ? name : null
}

/**
 * FAILED; NONE (the first queue write failed); QUEUED, unclaimed and untouched for an hour (its job was
 * lost); or QUEUED with a claim over 6 hours old (its job died). Queueing clears the claim, so the old
 * holder can no longer finish the row.
 */
function transcriptRetryable(f: { transcriptStatus: string; transcriptError: string | null; updatedAt: Date }, now: number): boolean {
  if (f.transcriptStatus === 'FAILED' || f.transcriptStatus === 'NONE') return true
  if (f.transcriptStatus !== 'QUEUED') return false
  const age = now - f.updatedAt.getTime()
  if (f.transcriptError === null) return age > LOST_JOB_MS
  return f.transcriptError.startsWith(CLAIM_PREFIX) && age > STALE_CLAIM_MS
}

const KINDS: Record<'recording' | 'document' | 'image' | 'other', ClientFileKind> = {
  recording: 'RECORDING',
  document: 'DOCUMENT',
  image: 'IMAGE',
  other: 'OTHER',
}

const agencyId = z.string().describe('Agency id, from list_agencies')
const clientId = z.string().describe('Client id, from list_clients')
const fileId = z.string().describe('File id, from list_client_files')

/** One page of text: at most MAX_INLINE_CHARS characters from `offset`, and where the next page starts. */
function page(text: string, offset: number) {
  const start = Math.min(Math.max(0, offset), text.length)
  const end = start + MAX_INLINE_CHARS
  return { offset: start, text: text.slice(start, end), nextOffset: end < text.length ? end : null, totalChars: text.length }
}

/** Text of a Drive file inside the client's folder, or null when it can't be read (no vendor text). */
async function driveText(agencyId: string, clientAccountId: string, driveFileId: string): Promise<string | null> {
  try {
    const root = await clientDriveRootFor(agencyId, clientAccountId)
    if (!root) return null
    const file = await readClientDriveFile(agencyId, root, driveFileId, { sheetFormat: 'csv' })
    return file.text
  } catch (e) {
    console.error('[team-mcp] client file read failed:', e instanceof Error ? e.message : e)
    return null
  }
}

export function registerTeamFileTools(server: AgentToolServer, ctx: TeamContext, env: { baseUrl: string }): void {
  server.tool(
    'request_file_upload',
    "Starts an upload of a file (a call recording, document or image) to a client's Drive folder. Returns a one-time uploadUrl: start the upload within 15 minutes with the `how` command (curl -T); the upload must finish within 5 minutes of starting (a 500 MB file needs about 14 Mbps). The declared sizeBytes must be the file's exact size. Audio and video are stored as recordings and transcribed after upload; read the transcript with read_client_file.",
    {
      agencyId,
      clientId,
      fileName: z.string().describe('1 to 100 characters of letters, digits, dot, dash or underscore; no leading dot'),
      mimeType: z.string().describe('e.g. audio/mpeg, video/mp4, application/pdf, text/plain, image/png'),
      sizeBytes: z.number().int().describe('Exact file size in bytes (max 500 MB)'),
      kind: z.enum(['recording', 'document', 'image', 'other']).describe('Audio and video always count as a recording'),
    },
    async (args: { agencyId: string; clientId: string; fileName: string; mimeType: string; sizeBytes: number; kind: keyof typeof KINDS }) => {
      const client = await assertClient(ctx, args.agencyId, args.clientId)
      if ('error' in client) return err(client.error)
      if (!isToolFileName(args.fileName)) {
        return err('fileName must be 1 to 100 characters of letters, digits, dot, dash or underscore, with no leading dot and no "..".')
      }
      const mimeType = String(args.mimeType).trim().toLowerCase()
      if (!uploadTypeAllowed(mimeType)) {
        return err('That file type can\'t be uploaded. Allowed: audio, video, PDF, Word, Excel, PowerPoint, plain text, CSV, Markdown, PNG, JPEG, WebP, GIF.')
      }
      if (!Number.isInteger(args.sizeBytes) || args.sizeBytes < 1 || args.sizeBytes > UPLOAD_MAX_BYTES) {
        return err(`sizeBytes must be between 1 and ${UPLOAD_MAX_BYTES} (500 MB).`)
      }
      const passed = KINDS[args.kind]
      if (!passed) return err('kind must be recording, document, image or other.')
      if (passed === 'RECORDING' && !kindIsRecording(mimeType)) return err('A recording must be an audio or video file.')
      // Audio and video are always recordings (they are transcribed), whatever kind was passed.
      const kind: ClientFileKind = kindIsRecording(mimeType) ? 'RECORDING' : passed
      if (!uploadsConfigured()) return err(NOT_SET_UP)

      const folder = await uploadFolderFor(args.agencyId, client.id)
      if ('refusal' in folder) return err(UPLOAD_REFUSAL_TEXT[folder.refusal])

      const row = await createPendingFile(args.agencyId, {
        clientAccountId: client.id, name: args.fileName, mimeType, sizeBytes: args.sizeBytes, kind, keyId: ctx.key.id,
      })
      const now = Date.now()
      const token = signUploadToken({ fileId: row.id, agencyId: args.agencyId, clientAccountId: client.id }, now)
      if (!token) return err(NOT_SET_UP)
      const uploadUrl = `${env.baseUrl.replace(/\/+$/, '')}/api/team-mcp/upload/${token}`
      return ok({
        fileId: row.id,
        uploadUrl,
        method: 'PUT',
        expiresAt: new Date(now + UPLOAD_START_TTL_MS).toISOString(),
        how: `curl -T <file> -H 'Content-Type: ${mimeType}' '${uploadUrl}'`,
        note: UPLOAD_FINISH_NOTE,
      })
    },
  )

  server.tool(
    'save_client_note',
    "Saves text you wrote (call notes, a summary) as a .txt file in the client's Drive folder (Uploads/Notes), without an upload link. Saving again with the same title replaces that note. The agency can read it. " + NO_SECRETS,
    {
      agencyId,
      clientId,
      title: z.string().min(1).max(200).describe('Becomes the file name'),
      text: z.string().min(1).max(NOTE_MAX_CHARS).describe('The note itself'),
    },
    async (args: { agencyId: string; clientId: string; title: string; text: string }) => {
      const client = await assertClient(ctx, args.agencyId, args.clientId)
      if ('error' in client) return err(client.error)
      if (typeof args.title !== 'string' || args.title.length < 1 || args.title.length > 200) return err('title must be 1 to 200 characters.')
      if (typeof args.text !== 'string' || args.text.length < 1 || args.text.length > NOTE_MAX_CHARS) {
        return err(`text must be 1 to ${NOTE_MAX_CHARS} characters.`)
      }
      const name = noteFileName(args.title)
      if (!name) return err(NOTE_NO_TITLE)
      // Replace-by-name happens only inside Uploads/Notes, so a note can only replace an earlier note.
      const folder = await notesFolderFor(args.agencyId, client.id)
      if ('refusal' in folder) return err(UPLOAD_REFUSAL_TEXT[folder.refusal])

      const bytes = Buffer.from(args.text, 'utf8')
      const saved = await uploadReplace(folder.folderId, name, 'text/plain', bytes, { clientAccountId: client.id }, UPLOAD_OUT)
      const row = await recordStoredNote(args.agencyId, {
        clientAccountId: client.id, name, sizeBytes: bytes.length, keyId: ctx.key.id, driveFileId: saved.id, driveUrl: saved.url,
      })
      return ok({ fileId: row.id })
    },
  )

  server.tool(
    'list_client_files',
    'Lists the files uploaded for a client (newest first, up to 100), with each recording\'s transcript state.',
    { agencyId, clientId },
    async (args: { agencyId: string; clientId: string }) => {
      const client = await assertClient(ctx, args.agencyId, args.clientId)
      if ('error' in client) return err(client.error)
      const files = await listClientFiles(args.agencyId, client.id)
      // The Drive links are for the portal's Files card, not the agent.
      return ok({
        files: files.map((f) => ({
          id: f.id, name: f.name, kind: f.kind, mimeType: f.mimeType, sizeBytes: f.sizeBytes, createdAt: f.createdAt, transcript: f.transcript,
        })),
      })
    },
  )

  server.tool(
    'read_client_file',
    "Reads an uploaded file. A recording returns its transcript (or its transcription state); a text file returns its text. Text comes in pages of 50,000 characters: pass nextOffset as offset for the next page. Other files return their name, type, size and Drive link. " + OUTSIDER_TEXT,
    { agencyId, clientId, fileId, offset: z.number().int().min(0).optional().describe('Where to start in a long text: the nextOffset of the last page') },
    async (args: { agencyId: string; clientId: string; fileId: string; offset?: number }) => {
      const client = await assertClient(ctx, args.agencyId, args.clientId)
      if ('error' in client) return err(client.error)
      const file = await getStoredClientFile(args.agencyId, client.id, String(args.fileId ?? ''))
      if (!file) return err(NOT_FOUND)
      const offset = Number.isInteger(args.offset) ? (args.offset as number) : 0

      if (kindIsRecording(file.mimeType)) {
        if (file.transcriptStatus === 'FAILED') {
          return ok({ state: 'failed', reason: file.transcriptError ?? 'Transcription failed.' })
        }
        if (file.transcriptStatus === 'NONE') return ok({ state: 'not_started' })
        if (file.transcriptStatus !== 'DONE' || !file.transcriptDriveFileId) return ok({ state: 'transcribing' })
        const text = await driveText(args.agencyId, client.id, file.transcriptDriveFileId)
        if (text === null) return err(READ_FAILED)
        return ok({ name: file.name, state: 'done', ...page(text, offset) })
      }

      const meta = { name: file.name, mimeType: file.mimeType, sizeBytes: file.sizeBytes, driveUrl: file.driveUrl }
      // Text past the Drive read cap is offered as a link, like any other file.
      if (file.mimeType.startsWith('text/') && file.driveFileId && file.sizeBytes <= DRIVE_READ_MAX_BYTES) {
        const text = await driveText(args.agencyId, client.id, file.driveFileId)
        if (text === null) return err(READ_FAILED)
        return ok({ name: file.name, mimeType: file.mimeType, ...page(text, offset) })
      }
      return ok(meta)
    },
  )

  server.tool(
    'retry_transcript',
    'Queues a recording for transcription again: after its transcript failed, never started, sat queued for over an hour, or has been transcribing for over 6 hours.',
    { agencyId, clientId, fileId },
    async (args: { agencyId: string; clientId: string; fileId: string }) => {
      const client = await assertClient(ctx, args.agencyId, args.clientId)
      if ('error' in client) return err(client.error)
      const file = await getStoredClientFile(args.agencyId, client.id, String(args.fileId ?? ''))
      if (!file) return err(NOT_FOUND)
      if (!kindIsRecording(file.mimeType) || !transcriptRetryable(file, Date.now())) {
        return err(NOT_RETRYABLE)
      }
      const queued = await queueTranscript(args.agencyId, file.id)
      return queued.ok ? ok({ state: 'queued' }) : err(queued.error)
    },
  )
}
