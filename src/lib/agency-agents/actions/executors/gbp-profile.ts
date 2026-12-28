// Business Profile content update executor (W3 Task 13). Staff tick the fields to send; the executor
// re-reads the live profile, refuses a field someone changed since the proposal, skips a field that is
// already live (an approval again after a crash mid-write), and PATCHes the rest through
// updateLocationProfile (the send layer's OUTBOUND_MODE guard is its first line). Preflight refuses first
// (D4: gbpPreflight), so a refused send reads nothing. Errors are fixed public texts, except a 400 carries
// Google's own reason (cut to 200); raw text goes to `detail` (team only). A sent profile edit isn't
// undone from the card, so there is no isCancellable or cancelScheduled, and discardTarget takes nothing back.
import { locationUsableByClient } from '@/lib/agencies/google'
import { getLocationGoogleUpdated, getLocationProfile, getVoiceOfMerchantState, updateLocationProfile } from '@/lib/gbp/api'
import { GbpHttpError, gbpErrorReason, gbpErrorStatus } from '@/lib/gbp/errors'
import {
  PROFILE_FIELDS,
  buildProfilePatch,
  fieldStatuses,
  normalizeProfileField,
  profileResultNote,
  profileValuesFrom,
  proposedFields,
  withDefaults,
  type FieldStatus,
  type ProfileField,
} from '@/lib/gbp/profile-patch'
import type { GbpLocationProfile } from '@/lib/gbp/types'
import { profileApprovalSchema, type ActionPayloadMap, type ProfileApproval } from '../kinds'
import type { ActionExecutor, ExecResult } from './types'
import { gbpPreflight } from './gbp'

export const PROFILE_OFF = 'Changing the Business Profile is off right now.'
export const PROFILE_NOT_CLIENTS = "That Business Profile isn't one of this client's."
export const PROFILE_CONFIRM_CATEGORIES = 'Confirm the category change first.'
export const PROFILE_SPECIAL_TICK_REGULAR = 'Special hours need regular hours. Tick regular hours too.'
export const PROFILE_CHANGED = 'The Business Profile changed since this was proposed. Ask the agent to propose it again.'
export const PROFILE_SERVICES_LOCKED = "Google doesn't allow services to be changed on this profile."
export const PROFILE_NEEDS_MANAGER = 'The connected Google account needs Manager or Owner access to this Business Profile.'
export const PROFILE_FAILED = 'Changing the Business Profile failed. Try again.'
export const PROFILE_READ_FAILED = "The Business Profile couldn't be read right now. Try again."
/** Same text as run.ts NEEDS_EDIT (not imported: run.ts imports the executor registry). */
const NEEDS_EDIT = 'This action needs a fix before it can run. Edit it.'

type Payload = ActionPayloadMap['gbp_profile_update']

/** Team-only detail: a Google refusal with its full body (run.ts cuts it to 500), else the error's name and message. */
const raw = (e: unknown) =>
  e instanceof GbpHttpError ? `GBP ${e.status}: ${e.body}` : e instanceof Error ? `${e.name}: ${e.message}` : String(e)
const locationIdOf = (locationName: string) => locationName.split('/locations/')[1] ?? ''

/** The ticked fields, once each, in PROFILE_FIELDS order. */
function tickedFields(approval: unknown): ProfileField[] {
  const fields = (approval as ProfileApproval).fields
  return PROFILE_FIELDS.filter((f) => fields.includes(f))
}

/** Public text for a failed PATCH: 403 → access, 400 → Google's reason, anything else → try again. */
function writeFailure(e: unknown): ExecResult {
  const status = gbpErrorStatus(e)
  if (status === 403) return { ok: false, error: PROFILE_NEEDS_MANAGER, detail: raw(e) }
  if (status === 400) {
    const reason = gbpErrorReason(e)
    return { ok: false, error: reason ? `Google refused the change: ${reason}` : 'Google refused the change.', detail: raw(e) }
  }
  return { ok: false, error: PROFILE_FAILED, detail: raw(e) }
}

export const gbpProfileExecutor: ActionExecutor<'gbp_profile_update'> = {
  approvalSchema: profileApprovalSchema,

  checkApproval(payload, approval) {
    const fields = tickedFields(approval)
    const proposed = proposedFields(payload)
    if (fields.some((f) => !proposed.includes(f))) return NEEDS_EDIT
    if (fields.includes('categories') && (approval as ProfileApproval).confirmCategoryChange !== true) return PROFILE_CONFIRM_CATEGORIES
    // The live profile had no regular hours when this was proposed (only then is an empty `before` stored).
    const hadNoHours = payload.current?.before.regularHours?.periods.length === 0
    if (fields.includes('specialHours') && hadNoHours && !fields.includes('regularHours')) return PROFILE_SPECIAL_TICK_REGULAR
    return null
  },

  preflight(ctx) {
    const clientId = ctx.proposal.clientAccountId
    const name = ctx.payload.current.locationName
    return gbpPreflight(clientId, async () => ((await locationUsableByClient(clientId, name)) ? name : null), PROFILE_OFF, PROFILE_NOT_CLIENTS)
  },

  async execute(ctx) {
    const clientId = ctx.proposal.clientAccountId
    const payload: Payload = ctx.payload
    const { locationName, languageCode } = payload.current
    const locationId = locationIdOf(locationName)
    const fields = tickedFields(ctx.approval)
    const after = withDefaults(payload)

    let first: GbpLocationProfile
    try {
      first = await getLocationProfile(clientId, locationId)
    } catch (e) {
      return { ok: false, error: PROFILE_READ_FAILED, detail: raw(e) }
    }
    const live = profileValuesFrom(first)

    // Each ticked field: already live → left out; changed by someone since the proposal → stop before any write.
    const toSend: ProfileField[] = []
    for (const f of fields) {
      const now = normalizeProfileField(f, live[f])
      if (now === normalizeProfileField(f, after[f])) continue
      const before = payload.current.before[f]
      if (before === undefined || now !== normalizeProfileField(f, before)) return { ok: false, error: PROFILE_CHANGED }
      toSend.push(f)
    }
    if (toSend.includes('services') && first.canModifyServiceList === false) return { ok: false, error: PROFILE_SERVICES_LOCKED }

    // Saved before the write: a run whose claim is gone (stale sweep) stops here, before it PATCHes.
    await ctx.saveTarget(locationName)

    let statuses: FieldStatus[] = fields.map((field) => ({ field, status: 'applied' }))
    let verifyAgain = false
    let statusUnknown = false
    let mapsUri = first.mapsUri
    if (toSend.length > 0) {
      const { body, mask } = buildProfilePatch(after, toSend, languageCode)
      try {
        await updateLocationProfile(locationName, body, mask, { clientAccountId: clientId })
      } catch (e) {
        return writeFailure(e)
      }
      // What Google shows now. A failed re-read still counts as sent.
      try {
        const [now, updated] = await Promise.all([getLocationProfile(clientId, locationId), getLocationGoogleUpdated(clientId, locationId, mask)])
        statuses = fieldStatuses(fields, after, profileValuesFrom(now), updated.pendingMask, updated.diffMask)
        mapsUri = now.mapsUri ?? mapsUri
      } catch (e) {
        console.error(`[agent-actions] gbp_profile_update ${ctx.proposal.id} re-read failed:`, raw(e))
        statusUnknown = true
      }
      // Only Google's `verify` says it wants the profile verified (no voice of merchant alone is also a
      // profile under review or suspended). Its own read: a failure (API off, refused) loses only this line.
      if (toSend.includes('categories')) {
        try {
          verifyAgain = (await getVoiceOfMerchantState(clientId, locationId)).verifyPending === true
        } catch (e) {
          console.error(`[agent-actions] gbp_profile_update ${ctx.proposal.id} voice of merchant read failed:`, raw(e))
        }
      }
    }

    return { ok: true, url: mapsUri && mapsUri.startsWith('https://') ? mapsUri : null, note: profileResultNote(statuses, { verifyAgain, statusUnknown }) }
  },

  /**
   * Nothing to take back: the target is the location's name. A failed write changed nothing; a field
   * that did go through is skipped as live, or stops as changed, on the next approval.
   */
  async discardTarget() {},

  live: { at: async (ctx) => ctx.now },
}
