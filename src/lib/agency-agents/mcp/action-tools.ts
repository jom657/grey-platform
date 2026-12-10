import { z } from 'zod'
import { tenantDb } from '@/lib/tenant/db'
import { agencyFeatures, agencyHasFeature } from '@/lib/agencies/features'
import { CLIENT_SCOPE_REFUSAL, assertClientInScope, type RunContext } from '@/lib/agency-agents/run-context'
import { ACTION_FEATURE, ACTION_FEATURE_LABEL } from '@/lib/agency-agents/actions/kinds'
import { isActionKind, parseActionPayload } from '@/lib/agency-agents/actions/kinds'
import { seoFixDraftErrors, type SeoFixActionInput } from '@/lib/seo-autopilot/fix-actions'
import { err, ok, type AgentToolServer } from './tool-kit'

/** Most ACTION rows one reply may add. */
export const MAX_ACTIONS_PER_RUN = 25
const TOO_MANY = 'Too many actions in one reply. Group them, or ask staff first.'
const REVIEW_UNKNOWN = "That review isn't one of this client's synced reviews yet. Try after the next sync."
/** With no running reply (an `agent:try` chat) only rows made in this window count. */
const NO_RUN_WINDOW_MS = 30 * 60_000

const DESCRIPTION =
  'Proposes a change for staff to approve. Nothing changes until staff approve it. ' +
  "Files are named from the run's ./out folder or from generate_image. Kinds and payload fields: " +
  'gbp_post { body, ctaType?, ctaUrl?, imageFile?, scheduledFor? } posts to the Business Profile; ' +
  'gbp_review_reply { reviewId, text } replies to one synced review; ' +
  'social_post { text, channels[facebook|instagram|gbp|linkedin|x|pinterest], link?, imageFile?, scheduledFor? } ' +
  'goes through HighLevel Social Planner when the client has HighLevel connected, else the connected channels of the client; ' +
  'wp_draft { type post|page, title, markdown } saves a new WordPress draft; ' +
  'wp_update_draft { wordpressPostId, type, title?, markdown? } updates an existing WordPress draft; ' +
  'seo_fix { type TITLE_META|SCHEMA, pageUrl, ... } drafts one SEO fix (TITLE_META: title, metaDescription, altTitle, altMetaDescription, why, query?; SCHEMA: jsonLd, notes, missingFacts[]); ' +
  'drive_save { fileName, folder? } saves a run file to the client Drive folder; ' +
  'google_doc { title, markdown, folder? } creates a Google Doc. ' +
  'scheduledFor is an ISO date and time with a time zone, 5 minutes to 90 days ahead.'

/** The propose_action tool: validates a typed payload and saves a PENDING ACTION proposal. Nothing runs. */
export function registerAgentActionTools(server: AgentToolServer, ctx: RunContext): void {
  const { token } = ctx
  const db = () => tenantDb(token.agencyId)

  server.tool(
    'propose_action',
    DESCRIPTION,
    { clientAccountId: z.string().min(1).max(64), kind: z.string(), payload: z.record(z.string(), z.unknown()) },
    async (input) => {
      const scope = await assertClientInScope(ctx, String(input.clientAccountId))
      if ('error' in scope) return err(CLIENT_SCOPE_REFUSAL)

      const kind = String(input.kind)
      const parsed = parseActionPayload(kind, input.payload)
      if (!parsed.ok) return err(parsed.error)
      if (!isActionKind(kind)) return err('Unknown kind.')

      const features = await agencyFeatures(token.agencyId)
      if (!agencyHasFeature({ kind: ctx.agency.kind, features }, ACTION_FEATURE[kind])) {
        return err(`${ACTION_FEATURE_LABEL[kind]} is off for this agency.`)
      }

      const tdb = db()
      if (kind === 'gbp_review_reply') {
        const reviewId = (parsed.data as { reviewId: string }).reviewId
        const review = await tdb.gbpReviewRecord.findFirst({
          where: { reviewId, clientAccountId: scope.id },
          select: { id: true },
        })
        if (!review) return err(REVIEW_UNKNOWN)
      }

      if (kind === 'seo_fix') {
        // The feature's own copy checks: the agent fixes its draft before staff see it.
        const errors = await seoFixDraftErrors(scope.id, parsed.data as SeoFixActionInput)
        if (errors.length) return err(errors.join('; '))
      }

      // Rows of the run in progress: no message yet, made since the running reply started (the window chat-run links).
      const running = await tdb.agentChatMessage.findFirst({
        where: { chatId: token.chatId, role: 'ASSISTANT', status: 'RUNNING' },
        select: { startedAt: true },
      })
      const since = running?.startedAt ?? new Date(Date.now() - NO_RUN_WINDOW_MS)
      const used = await tdb.agentProposal.count({
        where: { chatId: token.chatId, kind: 'ACTION', messageId: null, createdAt: { gte: since } },
      })
      if (used >= MAX_ACTIONS_PER_RUN) return err(TOO_MANY)

      const row = await tdb.agentProposal.create({
        data: {
          kind: 'ACTION',
          actionKind: kind,
          payload: parsed.data as object,
          chatId: token.chatId,
          agentKey: token.agentKey,
          clientAccountId: scope.id,
        },
        select: { id: true },
      })
      return ok({ actionId: row.id, status: 'PENDING', note: 'Staff review this before anything changes.' })
    },
  )
}
