// Client files uploaded by the team's agents (team MCP, design §5.5). Every ClientFile read and write
// goes through tenantDb(agencyId); the exceptions are sweepStaleUploads, failStaleTranscripts and
// releaseTranscriptClaims (platform jobs, see there).
// Files live in <client Drive root>/Uploads, written through the agency's Drive login (own, else grey;
// a BROKEN own login is refused and never falls to grey: client-drive.ts) with the "agent-upload"
// reason, so OUTBOUND_MODE off/test refuses them unless AGENTS=on.
import { randomUUID } from 'crypto'
import type { ClientFileKind, ClientFileStatus, ClientFileTranscript } from '@prisma/client'
import prisma from '@/lib/prisma'
import { tenantDb } from '@/lib/tenant/db'
import { ensureFolder } from '@/lib/blog/video/drive'
import { DriveAccountError } from '@/lib/platform/client-drive'
import { clientDriveRootFor } from '@/lib/platform/client-drive-read'
import { outboundAllowed } from '@/lib/platform/outbound'

export const UPLOAD_MAX_BYTES = 500 * 1024 * 1024
export const UPLOAD_FOLDER = 'Uploads'
/** Notes (save_client_note) live in Uploads/Notes, so replacing a note by name never touches an uploaded file. */
export const NOTES_FOLDER = 'Notes'
export const UPLOAD_OUT = { reason: 'agent-upload' } as const
const STALE_UPLOAD_MS = 24 * 60 * 60_000

export const ALLOWED_UPLOAD_TYPES: RegExp[] = [
  /^audio\/[a-z0-9][a-z0-9.+-]*$/,
  /^video\/[a-z0-9][a-z0-9.+-]*$/,
  /^image\/(png|jpeg|webp|gif)$/,
  /^application\/pdf$/,
  /^text\/(plain|csv|markdown)$/,
  /^application\/vnd\.openxmlformats-officedocument\.wordprocessingml\.document$/,
  /^application\/vnd\.openxmlformats-officedocument\.spreadsheetml\.sheet$/,
  /^application\/vnd\.openxmlformats-officedocument\.presentationml\.presentation$/,
]

export function uploadTypeAllowed(mimeType: string): boolean {
  return ALLOWED_UPLOAD_TYPES.some((r) => r.test(mimeType))
}

/** Audio or video: transcribed after upload. */
export function kindIsRecording(mimeType: string): boolean {
  return mimeType.startsWith('audio/') || mimeType.startsWith('video/')
}

export type UploadRefusal = 'drive_off' | 'no_folder' | 'drive_broken'
export const UPLOAD_REFUSAL_TEXT: Record<UploadRefusal, string> = {
  drive_off: 'File uploads are off on this server right now.',
  no_folder: "This client's Drive folder isn't set up yet.",
  drive_broken: "This agency's Drive login needs reconnecting.",
}

export type ClientFileRow = {
  id: string
  clientAccountId: string
  name: string
  mimeType: string
  sizeBytes: bigint
  kind: ClientFileKind
  status: ClientFileStatus
}

export type ClientFileView = {
  id: string
  name: string
  kind: ClientFileKind
  mimeType: string
  sizeBytes: number
  createdAt: string
  transcript: 'none' | 'queued' | 'done' | 'failed'
  driveUrl: string | null
  transcriptUrl: string | null
}

/** A STORED file's fields the read tools need. */
export type StoredClientFile = {
  id: string
  name: string
  mimeType: string
  sizeBytes: number
  driveFileId: string | null
  driveUrl: string | null
  transcriptStatus: ClientFileTranscript
  transcriptDriveFileId: string | null
  transcriptError: string | null
  updatedAt: Date
}

const ROW_SELECT = { id: true, clientAccountId: true, name: true, mimeType: true, sizeBytes: true, kind: true, status: true } as const
const driveViewUrl = (id: string) => `https://drive.google.com/file/d/${id}/view`

/**
 * The client's Uploads folder, made when missing. Safe mode is checked first, before any read of the
 * client's folder or Drive call. A broken own login is refused (drive_broken); it is never retried on
 * another account. Any other Drive error throws.
 */
export async function uploadFolderFor(
  agencyId: string,
  clientAccountId: string,
): Promise<{ folderId: string } | { refusal: UploadRefusal }> {
  if (!outboundAllowed('drive', clientAccountId, UPLOAD_OUT)) return { refusal: 'drive_off' }
  const root = await clientDriveRootFor(agencyId, clientAccountId)
  if (!root) return { refusal: 'no_folder' }
  try {
    return { folderId: await ensureFolder(root, UPLOAD_FOLDER, { clientAccountId }, false, UPLOAD_OUT) }
  } catch (e) {
    // account "agency": the agency's own login is broken or missing. Otherwise no login can serve it
    // (no grey account, Google sign-in not set up, or safe mode), which reads as uploads being off.
    if (e instanceof DriveAccountError) return { refusal: e.account === 'agency' ? 'drive_broken' : 'drive_off' }
    throw e
  }
}

/**
 * The client's Uploads/Notes folder, made when missing. Same refusals as uploadFolderFor (safe mode is
 * checked before any Drive call; a broken own login is drive_broken and never retried elsewhere).
 */
export async function notesFolderFor(
  agencyId: string,
  clientAccountId: string,
): Promise<{ folderId: string } | { refusal: UploadRefusal }> {
  const uploads = await uploadFolderFor(agencyId, clientAccountId)
  if ('refusal' in uploads) return uploads
  try {
    return { folderId: await ensureFolder(uploads.folderId, NOTES_FOLDER, { clientAccountId }, false, UPLOAD_OUT) }
  } catch (e) {
    if (e instanceof DriveAccountError) return { refusal: e.account === 'agency' ? 'drive_broken' : 'drive_off' }
    throw e
  }
}

export async function createPendingFile(
  agencyId: string,
  input: { clientAccountId: string; name: string; mimeType: string; sizeBytes: number; kind: ClientFileKind; keyId: string },
): Promise<{ id: string }> {
  const row = await tenantDb(agencyId).clientFile.create({
    data: {
      clientAccountId: input.clientAccountId,
      name: input.name,
      mimeType: input.mimeType,
      sizeBytes: BigInt(input.sizeBytes),
      kind: input.kind,
      status: 'PENDING',
      uploadedByKeyId: input.keyId,
    },
    select: { id: true },
  })
  return { id: row.id }
}

/** PENDING -> UPLOADING in one conditional update: only one request wins a link. Null when not PENDING. */
export async function claimUpload(agencyId: string, fileId: string): Promise<ClientFileRow | null> {
  const db = tenantDb(agencyId)
  const claimed = await db.clientFile.updateMany({ where: { id: fileId, status: 'PENDING' }, data: { status: 'UPLOADING' } })
  if (claimed.count !== 1) return null
  return db.clientFile.findFirst({ where: { id: fileId }, select: ROW_SELECT })
}

/**
 * An UPLOADING row becomes STORED (with its Drive file) or FAILED. Any other state is left alone.
 * Returns the rows updated: 0 when the row is gone or no longer this agency's (client deleted or moved).
 */
export async function finishUpload(
  agencyId: string,
  fileId: string,
  r: { driveFileId: string; driveUrl: string } | { failed: true },
): Promise<number> {
  const data = 'failed' in r ? { status: 'FAILED' as const } : { status: 'STORED' as const, driveFileId: r.driveFileId, driveUrl: r.driveUrl }
  const res = await tenantDb(agencyId).clientFile.updateMany({ where: { id: fileId, status: 'UPLOADING' }, data })
  return res.count
}

/**
 * Records a note saved with uploadReplace into Uploads/Notes. A note saved again under the same title
 * replaces the same Drive file, so that note's row is updated instead of adding a second row for one
 * file. Only a row that is itself a note (DOCUMENT, text/plain, same client, same Drive file) is ever
 * updated; anything else gets a new row.
 */
export async function recordStoredNote(
  agencyId: string,
  input: { clientAccountId: string; name: string; sizeBytes: number; keyId: string; driveFileId: string; driveUrl: string },
): Promise<{ id: string }> {
  const db = tenantDb(agencyId)
  const existing = await db.clientFile.findFirst({
    where: {
      clientAccountId: input.clientAccountId,
      driveFileId: input.driveFileId,
      status: 'STORED',
      kind: 'DOCUMENT',
      mimeType: 'text/plain',
    },
    select: { id: true },
  })
  if (existing) {
    await db.clientFile.updateMany({
      where: { id: existing.id },
      data: { name: input.name, sizeBytes: BigInt(input.sizeBytes), driveUrl: input.driveUrl, uploadedByKeyId: input.keyId },
    })
    return { id: existing.id }
  }
  return db.clientFile.create({
    data: {
      clientAccountId: input.clientAccountId,
      name: input.name,
      mimeType: 'text/plain',
      sizeBytes: BigInt(input.sizeBytes),
      kind: 'DOCUMENT',
      status: 'STORED',
      driveFileId: input.driveFileId,
      driveUrl: input.driveUrl,
      uploadedByKeyId: input.keyId,
    },
    select: { id: true },
  })
}

/** A STORED file of this client, or null (missing, another client's, or not finished). */
export async function getStoredClientFile(agencyId: string, clientAccountId: string, fileId: string): Promise<StoredClientFile | null> {
  const row = await tenantDb(agencyId).clientFile.findFirst({
    where: { id: fileId, clientAccountId, status: 'STORED' },
    select: {
      id: true, name: true, mimeType: true, sizeBytes: true, driveFileId: true, driveUrl: true,
      transcriptStatus: true, transcriptDriveFileId: true, transcriptError: true, updatedAt: true,
    },
  })
  return row ? { ...row, sizeBytes: Number(row.sizeBytes) } : null
}

/** The client's STORED files, newest first, at most 100. */
export async function listClientFiles(agencyId: string, clientAccountId: string): Promise<ClientFileView[]> {
  const rows = await tenantDb(agencyId).clientFile.findMany({
    where: { clientAccountId, status: 'STORED' },
    orderBy: { createdAt: 'desc' },
    take: 100,
    select: {
      id: true, name: true, kind: true, mimeType: true, sizeBytes: true, createdAt: true, driveUrl: true, driveFileId: true,
      transcriptStatus: true, transcriptDriveFileId: true,
    },
  })
  return rows.map((r) => ({
    id: r.id,
    name: r.name,
    kind: r.kind,
    mimeType: r.mimeType,
    sizeBytes: Number(r.sizeBytes),
    createdAt: r.createdAt.toISOString(),
    transcript: r.transcriptStatus.toLowerCase() as ClientFileView['transcript'],
    driveUrl: r.driveUrl ?? (r.driveFileId ? driveViewUrl(r.driveFileId) : null),
    transcriptUrl: r.transcriptDriveFileId ? driveViewUrl(r.transcriptDriveFileId) : null,
  }))
}

/** The public reason on a transcript that failed (the real error is only in the server log). */
export const TRANSCRIBE_FAILED = "The recording couldn't be transcribed."

/*
 * Transcript claims. A job may be delivered twice (no custom job id; a retry_transcript while an old
 * job runs), so the job first claims the row in one conditional update. The enum has no running
 * state, so a claimed row stays QUEUED with `transcriptError` set to "running:<uuid>": waiting rows
 * have it null (queueTranscript clears it), and nothing shows transcriptError unless FAILED. Only the
 * holder of that exact token can finish the row, so a claim taken away by the stale sweep can't.
 */
const CLAIM_PREFIX = 'running:'
const STALE_TRANSCRIPT_MS = 6 * 60 * 60_000

export type ClaimedRecording = { claim: string; clientAccountId: string; name: string; driveFileId: string | null }

/** QUEUED -> claimed, for a STORED audio or video file of this agency. Null when another job holds it or it isn't due. */
export async function claimTranscript(agencyId: string, fileId: string): Promise<ClaimedRecording | null> {
  const db = tenantDb(agencyId)
  const claim = `${CLAIM_PREFIX}${randomUUID()}`
  const res = await db.clientFile.updateMany({
    where: {
      id: fileId,
      status: 'STORED',
      transcriptStatus: 'QUEUED',
      transcriptError: null,
      OR: [{ mimeType: { startsWith: 'audio/' } }, { mimeType: { startsWith: 'video/' } }],
    },
    data: { transcriptError: claim },
  })
  if (res.count !== 1) return null
  const row = await db.clientFile.findFirst({
    where: { id: fileId, transcriptError: claim },
    select: { clientAccountId: true, name: true, driveFileId: true },
  })
  return row ? { claim, ...row } : null
}

/** Ends a claim: DONE with the transcript's Drive file, or FAILED with a public reason. A lost claim changes nothing. */
export async function finishTranscript(
  agencyId: string,
  fileId: string,
  claim: string,
  r: { transcriptDriveFileId: string } | { error: string },
): Promise<boolean> {
  const data = 'error' in r
    ? { transcriptStatus: 'FAILED' as const, transcriptError: r.error }
    : { transcriptStatus: 'DONE' as const, transcriptDriveFileId: r.transcriptDriveFileId, transcriptError: null }
  const res = await tenantDb(agencyId).clientFile.updateMany({
    where: { id: fileId, transcriptStatus: 'QUEUED', transcriptError: claim },
    data,
  })
  return res.count === 1
}

/**
 * Claims older than 6 hours (a job that hung or died) become FAILED, so retry_transcript can queue
 * them again. Raw prisma for the same reason as sweepStaleUploads: a platform job across every agency;
 * it only touches rows holding a claim. Run nightly (worker start releases claims instead).
 */
export async function failStaleTranscripts(now: Date = new Date()): Promise<number> {
  const res = await prisma.clientFile.updateMany({
    where: {
      transcriptStatus: 'QUEUED',
      transcriptError: { startsWith: CLAIM_PREFIX },
      updatedAt: { lt: new Date(now.getTime() - STALE_TRANSCRIPT_MS) },
    },
    data: { transcriptStatus: 'FAILED', transcriptError: TRANSCRIBE_FAILED },
  })
  return res.count
}

/**
 * Worker start: every claimed row goes back to unclaimed (QUEUED, transcriptError null), so the job
 * BullMQ delivers again after a restart can claim it. Run before the worker takes jobs; one app
 * instance runs the worker, so no live job holds a claim at that moment. An old holder's token no
 * longer matches, so it can't finish the row. Raw prisma for the same reason as sweepStaleUploads.
 */
export async function releaseTranscriptClaims(): Promise<number> {
  const res = await prisma.clientFile.updateMany({
    where: { transcriptStatus: 'QUEUED', transcriptError: { startsWith: CLAIM_PREFIX } },
    data: { transcriptError: null },
  })
  return res.count
}

/**
 * Deletes PENDING / UPLOADING rows older than 24 hours (links never used, or uploads that never
 * finished), and fails stale transcript claims (failStaleTranscripts). Raw prisma on purpose: this is
 * the nightly platform job across every agency, so there is no single agency to scope by, and it only
 * deletes unfinished rows. It never touches Drive: such a row never produced a finished file, and the
 * upload route trashes a partial file when it fails. Returns the rows deleted plus the claims failed.
 */
export async function sweepStaleUploads(now: Date = new Date()): Promise<number> {
  const res = await prisma.clientFile.deleteMany({
    where: { status: { in: ['PENDING', 'UPLOADING'] }, createdAt: { lt: new Date(now.getTime() - STALE_UPLOAD_MS) } },
  })
  return res.count + (await failStaleTranscripts(now))
}
