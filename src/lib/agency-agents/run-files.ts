// The files an agent run produced (contract C2): small ones are stored as AgentFile rows, large ones
// (up to 500 MB) stay on the sidecar for 7 days and are listed on the reply's `largeFiles`. Large
// bytes are never stored in the database or held in memory: fetchLargeRunFile hands back the
// sidecar's response stream, which the caller pipes straight into Drive.
import { sidecarGet, sidecarRefusal } from '@/lib/agents/skills/sidecar-request'
import { parseLargeFiles, type LargeRunFile } from '@/lib/agency-agents/sidecar-run'
import type { TenantDb } from '@/lib/tenant/db'

export const LARGE_FILE_DAYS = 7

/** When the sidecar drops a large file: 7 days after the run finished. */
export function largeFileExpiresAt(finishedAt: Date): Date {
  return new Date(finishedAt.getTime() + LARGE_FILE_DAYS * 24 * 60 * 60 * 1000)
}

const MIME_TYPES: Record<string, string> = {
  md: 'text/markdown',
  html: 'text/html',
  txt: 'text/plain',
  csv: 'text/csv',
  json: 'application/json',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
  gif: 'image/gif',
  pdf: 'application/pdf',
  mp4: 'video/mp4',
  mov: 'video/quicktime',
  zip: 'application/zip',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
}

export function mimeTypeFor(name: string): string {
  const dot = name.lastIndexOf('.')
  const ext = dot >= 0 ? name.slice(dot + 1).toLowerCase() : ''
  return MIME_TYPES[ext] ?? 'application/octet-stream'
}

/** A `largeFiles` entry as stored on the reply: the sidecar's fields plus where it was saved in Drive. */
export type StoredLargeFile = LargeRunFile & { driveFileId?: string; driveUrl?: string }

/** The reply's stored `largeFiles` (well-formed entries only, Drive fields kept). */
export function storedLargeFiles(raw: unknown): StoredLargeFile[] {
  if (!Array.isArray(raw)) return []
  return raw.flatMap((e): StoredLargeFile[] => {
    const [f] = parseLargeFiles([e])
    if (!f) return []
    const r = e as Record<string, unknown>
    return [
      {
        ...f,
        ...(typeof r.driveFileId === 'string' ? { driveFileId: r.driveFileId } : {}),
        ...(typeof r.driveUrl === 'string' ? { driveUrl: r.driveUrl } : {}),
      },
    ]
  })
}

/**
 * Streams one large file from the sidecar (`GET /platform/agent-files/<runId>/<name>`, signed).
 * Null when the sidecar doesn't have it (unknown or expired, 404); any other answer throws.
 */
export async function fetchLargeRunFile(
  runId: string,
  name: string,
  opts?: { signal?: AbortSignal },
): Promise<{ body: ReadableStream<Uint8Array>; size: number; sha256: string } | null> {
  const res = await sidecarGet(
    `/agent-files/${encodeURIComponent(runId)}/${encodeURIComponent(name)}`,
    opts?.signal ? { signal: opts.signal } : undefined,
  )
  const drop = () => res.body?.cancel().catch(() => {})
  if (res.status === 404) {
    await drop()
    return null
  }
  if (res.status !== 200 || !res.body) {
    await drop()
    throw new Error(sidecarRefusal(res))
  }
  const sha256 = res.headers.get('x-sha256')?.trim().toLowerCase() ?? ''
  const size = Number(res.headers.get('content-length'))
  if (!/^[a-f0-9]{64}$/.test(sha256) || !Number.isInteger(size) || size < 0) {
    await drop()
    throw new Error('Sidecar file response has no valid X-Sha256 or Content-Length')
  }
  return { body: res.body, size, sha256 }
}

export type RunFile =
  | { kind: 'stored'; name: string; mimeType: string; data: Buffer }
  | { kind: 'large'; name: string; size: number; sha256: string; expiresAt: Date }

/**
 * A file of one reply by name: a stored AgentFile first, then the reply's `largeFiles`. Null when
 * there is no reply yet (`messageId` null) or the reply has no such file. Through the caller's
 * tenantDb, so another agency's chat finds nothing.
 */
export async function loadRunFile(
  db: TenantDb,
  ref: { chatId: string; messageId: string | null },
  name: string,
): Promise<RunFile | null> {
  if (!ref.messageId) return null
  const stored = await db.agentFile.findFirst({
    where: { chatId: ref.chatId, messageId: ref.messageId, name },
    select: { name: true, mimeType: true, data: true },
    orderBy: { createdAt: 'asc' },
  })
  if (stored) return { kind: 'stored', name: stored.name, mimeType: stored.mimeType, data: Buffer.from(stored.data) }

  const message = await db.agentChatMessage.findFirst({
    where: { id: ref.messageId, chatId: ref.chatId },
    select: { largeFiles: true, finishedAt: true, createdAt: true },
  })
  const large = message ? storedLargeFiles(message.largeFiles).find((f) => f.name === name) : undefined
  if (!message || !large) return null
  return {
    kind: 'large',
    name: large.name,
    size: large.size,
    sha256: large.sha256,
    expiresAt: largeFileExpiresAt(message.finishedAt ?? message.createdAt),
  }
}
