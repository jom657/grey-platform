// Drive executors (W3 Task 11): save one file of the run to the client's Drive, and a Google Doc from
// markdown. They go through saveRunFileToDrive / saveGoogleDocFor (deliver.ts), which use the client's
// agency's own Drive login, then the grey account, else fail (clientDriveRoot), never an env login.
// Drive is the one channel that passes under OUTBOUND_MODE off/test, and only with the reason
// `agent-deliverable` and AGENTS=on (outbound.ts). Saving again replaces the same Drive file in place
// (the target is the Drive file id), so links keep working.
//
// No discardTarget: the Drive file id is saved only after a successful save, so a FAILED action holds
// none, and a saved file is the agency's to keep or delete in Drive. A DONE action can't be edited.
// The id exists only once Drive made the file, so it can't be saved before the send: a run whose claim
// was lost to the stale sweep meanwhile has its saveTarget throw, and approving again saves a new file.
import { outboundAllowed } from '@/lib/platform/outbound'
import { clientDriveRoot } from '@/lib/blog/video/drive'
import { NO_DRIVE_FOLDER_MESSAGE } from '@/lib/blog/drive-delivery'
import { DRIVE_OFF, deliverableFolderName, saveGoogleDocFor, saveRunFileToDrive } from '@/lib/agency-agents/deliver'
import type { ActionExecutor, PreflightResult } from './types'

export const DRIVE_SAVE_OFF = DRIVE_OFF
export const DRIVE_SAVED_NOTE = 'Saved to Drive.'
export const DOC_SAVED_NOTE = 'Google Doc saved to Drive.'
const FILES_FOLDER = 'Files'

/** The client's Drive folder, then OUTBOUND_MODE for it with the agent-deliverable reason. */
async function drivePreflight(clientAccountId: string): Promise<PreflightResult> {
  const root = await clientDriveRoot(clientAccountId)
  if (!root) return { error: NO_DRIVE_FOLDER_MESSAGE }
  if (!outboundAllowed('drive', root, { reason: 'agent-deliverable' })) return { error: DRIVE_SAVE_OFF }
  return null
}

export const driveSaveExecutor: ActionExecutor<'drive_save'> = {
  preflight: (ctx) => drivePreflight(ctx.proposal.clientAccountId),

  async execute(ctx) {
    // A reply-less action has no run files: the same "wasn't saved from the run" text as a missing file.
    const res = await saveRunFileToDrive(ctx.agencyId, {
      clientAccountId: ctx.proposal.clientAccountId,
      chatId: ctx.proposal.chatId,
      messageId: ctx.proposal.messageId ?? '',
      agentKey: ctx.proposal.agentKey,
      name: ctx.payload.fileName,
      folderName: ctx.payload.folder ?? deliverableFolderName(FILES_FOLDER, ctx.now),
      ...(ctx.proposal.targetId ? { fileId: ctx.proposal.targetId } : {}),
    })
    if (!res.ok) return { ok: false, error: res.error }
    if (res.fileId) await ctx.saveTarget(res.fileId)
    return { ok: true, url: res.url, note: DRIVE_SAVED_NOTE }
  },
}

export const googleDocExecutor: ActionExecutor<'google_doc'> = {
  preflight: (ctx) => drivePreflight(ctx.proposal.clientAccountId),

  async execute(ctx) {
    const res = await saveGoogleDocFor(
      ctx.proposal.clientAccountId,
      ctx.proposal.agentKey,
      {
        title: ctx.payload.title,
        markdown: ctx.payload.markdown,
        ...(ctx.payload.folder ? { folder: ctx.payload.folder } : {}),
        ...(ctx.proposal.targetId ? { fileId: ctx.proposal.targetId } : {}),
      },
      ctx.now,
    )
    if (!res.ok) return { ok: false, error: res.error }
    if (res.fileId) await ctx.saveTarget(res.fileId)
    return { ok: true, url: res.url, note: DOC_SAVED_NOTE }
  },
}
