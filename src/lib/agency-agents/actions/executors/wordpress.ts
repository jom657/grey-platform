// WordPress executors (W3 Task 11): a draft post or page, and a change to a draft that is still a
// draft. They never call WordPress themselves: the work goes through createWordPressDraftFor /
// updateWordPressDraftFor (deliver.ts), the one path the deliverable card shares, which uses the
// client's own Blog-settings login and the send layer's OUTBOUND_MODE guard (WordPress has no agent
// carve-out). Preflight refuses first, so a refused send makes no draft. A draft is never published.
//
// No discardTarget: the draft id is saved only right after the draft is made and the action then
// finishes, so a FAILED action never holds a draft to take back; a made draft belongs to the agency
// in WordPress, where staff publish or delete it. The id exists only once WordPress made the draft, so
// it can't be saved before the send: a run whose claim was lost to the stale sweep meanwhile has its
// saveTarget throw, and approving again makes a second (unpublished) draft.
import { outboundAllowed } from '@/lib/platform/outbound'
import { WP_NO_LOGIN, WP_OFF, clientWpCreds, createWordPressDraftFor, updateWordPressDraftFor, wpEditUrl } from '@/lib/agency-agents/deliver'
import type { ActionCtx, ActionExecutor, PreflightResult } from './types'

export const WP_DRAFT_NOTE = 'Draft created. Publish it from WordPress.'
export const WP_UPDATE_NOTE = 'Draft updated. Publish it from WordPress.'

/** The login, then OUTBOUND_MODE for that site: a refused send makes nothing. */
async function wpPreflight(clientAccountId: string): Promise<PreflightResult> {
  const creds = await clientWpCreds(clientAccountId)
  if (!creds) return { error: WP_NO_LOGIN }
  if (!outboundAllowed('wordpress', creds.siteUrl)) return { error: WP_OFF }
  return null
}

export const wpDraftExecutor: ActionExecutor<'wp_draft'> = {
  preflight: (ctx) => wpPreflight(ctx.proposal.clientAccountId),

  async execute(ctx: ActionCtx<'wp_draft'>) {
    // Approving again after a failure returns the draft the first attempt made: never a second one.
    if (ctx.proposal.targetId) {
      const creds = await clientWpCreds(ctx.proposal.clientAccountId)
      if (!creds) return { ok: false, error: WP_NO_LOGIN }
      return { ok: true, url: wpEditUrl(creds.siteUrl, ctx.proposal.targetId), note: WP_DRAFT_NOTE }
    }
    const res = await createWordPressDraftFor(ctx.proposal.clientAccountId, {
      type: ctx.payload.type,
      title: ctx.payload.title,
      markdown: ctx.payload.markdown,
    })
    if (!res.ok) return { ok: false, error: res.error }
    await ctx.saveTarget(res.id)
    return { ok: true, url: res.url, note: WP_DRAFT_NOTE }
  },
}

export const wpUpdateDraftExecutor: ActionExecutor<'wp_update_draft'> = {
  preflight: (ctx) => wpPreflight(ctx.proposal.clientAccountId),

  async execute(ctx) {
    const res = await updateWordPressDraftFor(ctx.proposal.clientAccountId, {
      id: ctx.payload.wordpressPostId,
      type: ctx.payload.type,
      ...(ctx.payload.title !== undefined ? { title: ctx.payload.title } : {}),
      ...(ctx.payload.markdown !== undefined ? { markdown: ctx.payload.markdown } : {}),
    })
    return res.ok ? { ok: true, url: res.url, note: WP_UPDATE_NOTE } : { ok: false, error: res.error }
  },
}
