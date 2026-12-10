// SEO fix executor (W3 Task 12). An approved fix goes into the client's SEO Fixes queue as an OPEN
// fix (Jom: the queue only, never applied to the site). The work is createSeoFixFromDraftWith, the
// one path the feature owns; nothing is sent, so there is no preflight. `saveTarget` comes only after
// the fix exists (its id is the target), and approving again with a target reuses it instead of adding
// a second fix. A run whose claim was lost meanwhile has saveTarget throw: the fix stays OPEN in the queue.
import { createSeoFixFromDraftWith } from '@/lib/seo-autopilot/fix-actions'
import type { ActionExecutor } from './types'

export const SEO_FIXES_URL = '/portal/tools/seo-fixes?tab=review'
export const SEO_FIX_NOTE = 'Added to SEO Fixes. Apply it on the site, then mark it done.'

export const seoFixExecutor: ActionExecutor<'seo_fix'> = {
  preflight: async () => null,

  async execute(ctx) {
    if (ctx.proposal.targetId) return { ok: true, url: SEO_FIXES_URL, note: SEO_FIX_NOTE }
    const res = await createSeoFixFromDraftWith(ctx.db, ctx.proposal.clientAccountId, ctx.payload, ctx.userId)
    if (!res.ok) return { ok: false, error: res.error }
    await ctx.saveTarget(res.fixId)
    return { ok: true, url: SEO_FIXES_URL, note: SEO_FIX_NOTE }
  },
}
