'use client'

// A large file a reply made (kept on the agent runner for 7 days, never stored here): its name and
// size, how long it keeps, and Save to Drive / Open in Drive. Saving is a write (the action checks
// requirePortalWrite and the agent switch again server-side) and needs a client chat.
import { useState } from 'react'
import { ExternalLink, FileArchive } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { saveAgentLargeFileToDrive } from '@/actions/agency-agent-work'
import type { LargeFileView } from '@/lib/agency-agents/chat-read'
import { TEAM_READ_ONLY } from '@/lib/portal/read-only'
import { NEEDS_APPROVAL, fileSizeLabel, type CardRights } from './chat-state'
import { CHIP, SaveToDriveButton } from './DeliverableCard'

const FAILED = 'Something went wrong. Please try again.'
const NEEDS_CLIENT_CHAT = 'Save to Drive needs a client chat.'
const EXPIRED = 'This file has expired. Ask the agent to make it again.'

function keepsUntil(iso: string): string {
  return new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })
}

export function LargeFileRow({
  messageId,
  file,
  canWrite,
  needsApproval = false,
  teamOnly,
  clientChat,
}: {
  messageId: string
  file: LargeFileView
  /** The chat is our team's own. */
  teamOnly: boolean
  clientChat: boolean
} & CardRights) {
  const [driveUrl, setDriveUrl] = useState(file.driveUrl)
  const [busy, setBusy] = useState(false)

  async function save() {
    setBusy(true)
    try {
      const res = await saveAgentLargeFileToDrive(messageId, file.name)
      if (res.ok) {
        setDriveUrl(res.url)
        toast.success('Saved to Drive', { action: { label: 'Open', onClick: () => window.open(res.url, '_blank', 'noopener') } })
      } else toast.error(res.error)
    } catch {
      toast.error(FAILED)
    } finally {
      setBusy(false)
    }
  }

  const readOnly = canWrite || needsApproval ? null : TEAM_READ_ONLY
  const block = readOnly ?? (!clientChat ? NEEDS_CLIENT_CHAT : file.expired ? EXPIRED : null)

  return (
    <li className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-xl bg-muted/50 px-3 py-2">
      <span className="flex min-w-0 flex-1 items-center gap-2 text-xs">
        <FileArchive className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />
        <span className="truncate font-medium text-foreground">{file.name}</span>
        <span className="shrink-0 tabular-nums text-muted-foreground">{fileSizeLabel(file.size)}</span>
      </span>
      {file.expired ? (
        <span className={`${CHIP} bg-muted text-muted-foreground ring-border`}>Expired</span>
      ) : (
        <span className="text-xs text-muted-foreground">Keeps until {keepsUntil(file.expiresAt)}</span>
      )}
      {driveUrl ? (
        <Button asChild size="sm" variant="outline">
          <a href={driveUrl} target="_blank" rel="noopener noreferrer">
            <ExternalLink /> Open in Drive
          </a>
        </Button>
      ) : (
        <SaveToDriveButton block={block} busy={busy} disabled={!canWrite || busy} teamOnly={teamOnly && !block} onClick={save} />
      )}
    </li>
  )
}

/** The large files under a reply. */
export function LargeFileList({
  messageId,
  files,
  teamOnly,
  clientChat,
  ...rights
}: {
  messageId: string
  files: LargeFileView[]
  teamOnly: boolean
  clientChat: boolean
} & CardRights) {
  return (
    <div className="max-w-[85%] rounded-2xl border border-border bg-card p-3">
      <p className="px-1 pb-2 text-xs font-medium text-muted-foreground">Large files</p>
      <ul className="space-y-2">
        {files.map((f) => (
          <LargeFileRow key={f.name} messageId={messageId} file={f} teamOnly={teamOnly} clientChat={clientChat} {...rights} />
        ))}
      </ul>
      {rights.needsApproval && clientChat && files.some((f) => !f.driveUrl && !f.expired) && (
        <p className="px-1 pt-2 text-xs text-muted-foreground">{NEEDS_APPROVAL}</p>
      )}
    </div>
  )
}
