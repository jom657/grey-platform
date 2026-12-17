import { z } from 'zod'
import { tenantDb } from '@/lib/tenant/db'
import { agencyFeatures } from '@/lib/agencies/features'
import { actionFeatureBlock } from '@/lib/agency-agents/features'
import { CLIENT_SCOPE_REFUSAL, assertClientInScope, type RunContext } from '@/lib/agency-agents/run-context'
import { isActionKind, parseActionPayload, type ActionPayloadMap } from '@/lib/agency-agents/actions/kinds'
import { seoFixDraftErrors, type SeoFixActionInput } from '@/lib/seo-autopilot/fix-actions'
import { categoryServiceTypes, findCategories, fullLocationName, getLocationProfile, listClientLocations } from '@/lib/gbp/api'
import {
  PROFILE_FIELD_LABEL,
  normalizeProfileField,
  profileLocale,
  profileValuesFrom,
  proposedFields,
  type ProfileField,
  type ProfileValues,
} from '@/lib/gbp/profile-patch'
import type { GbpLocationProfile } from '@/lib/gbp/types'
import { runSees } from '@/lib/agency-agents/visibility'
import { err, ok, type AgentToolServer } from './tool-kit'
import { clientSources, loginRefusal, pickSource } from './live-kit'

/** Most ACTION rows one reply may add. */
export const MAX_ACTIONS_PER_RUN = 25
const TOO_MANY = 'Too many actions in one reply. Group them, or ask staff first.'
const REVIEW_UNKNOWN = "That review isn't one of this client's synced reviews yet. Try after the next sync."
/** With no running reply (an `agent:try` chat) only rows made in this window count. */
const NO_RUN_WINDOW_MS = 30 * 60_000

const DESCRIPTION =
  'Proposes a change for staff to approve. Nothing changes until staff approve it. ' +
  "Files are named from the run's ./out folder or from generate_image. Kinds and payload fields: " +
  'gbp_post { body, locationId?, ctaType?, ctaUrl?, imageFile?, scheduledFor? } posts to the Business Profile (locationId from gbp_read; needed when the client has more than one); ' +
  'gbp_review_reply { reviewId, text } replies to one synced review; ' +
  'social_post { text, channels[facebook|instagram|gbp|linkedin|x|pinterest], link?, imageFile?, scheduledFor? } ' +
  'goes through HighLevel Social Planner when the client has HighLevel connected, else the connected channels of the client; ' +
  'wp_draft { type post|page, title, markdown } saves a new WordPress draft; ' +
  'wp_update_draft { wordpressPostId, type, title?, markdown? } updates an existing WordPress draft; ' +
  'seo_fix { type TITLE_META|SCHEMA, pageUrl, ... } drafts one SEO fix (TITLE_META: title, metaDescription, altTitle, altMetaDescription, why, query?; SCHEMA: jsonLd, notes, missingFacts[]); ' +
  'drive_save { fileName, folder? } saves a run file to the client Drive folder; ' +
  'google_doc { title, markdown, folder? } creates a Google Doc; ' +
  'gbp_profile_update { reason, locationId?, description?, categories? { primary, additional[] }, ' +
  'regularHours? { periods[{ day MONDAY..SUNDAY, open HH:MM, close HH:MM, closeDay? }] }, ' +
  'specialHours?[{ date YYYY-MM-DD, closed, open?, close?, endDate? }], ' +
  'services?[{ kind structured, serviceTypeId, description?, price? { currencyCode, amount } } | { kind freeform, categoryId, name, description?, price? }], manualSteps?[] } ' +
  'changes the Business Profile content (services is the full list the profile will have; categories are ids from gbp_read or category names). ' +
  'scheduledFor is an ISO date and time with a time zone, 5 minutes to 90 days ahead. ' +
  'gbp_profile_update: description (≤ 750, no links or phone numbers), services, and only when wrong or missing categories and hours, for one location. ' +
  "Products can't be changed through Google's API: put them in manualSteps and tell staff in your answer to add them in Business Profile by hand."

const PROFILE_OPEN = 'This client already has a Business Profile update waiting. Approve or dismiss it first.'
const PROFILE_READ_FAILED = "The Business Profile couldn't be read right now. Try again."
const PROFILE_UNSEEN = "The connected login can't see this Business Profile."
const PROFILE_SERVICES_LOCKED = "Google doesn't allow services to be changed on this profile."
const PROFILE_SPECIAL_NEEDS_REGULAR = 'Special hours need regular hours. Add regularHours too.'
const PROFILE_NO_CHANGE = 'Nothing would change. The profile already has these values.'
const PROFILE_NOTE = "Staff review each change before it goes to Google. Products aren't included: Google has no API for them."
const OPEN_STATUSES: ('PENDING' | 'RUNNING' | 'FAILED')[] = ['PENDING', 'RUNNING', 'FAILED']
const CATEGORY_ID_RE = /^categories\/gcid:/

type ProfileInput = Omit<ActionPayloadMap['gbp_profile_update'], 'current'>
type Refusal = { error: string }

/** A Google read for the proposal: a login error becomes its readable text, anything else the try-again text. */
async function gbpRead<T>(read: () => Promise<T>): Promise<T | Refusal> {
  try {
    return await read()
  } catch (e) {
    const text = loginRefusal('GOOGLE_GBP', e)
    if (!text) console.error('[agent-mcp] Business Profile read failed:', e instanceof Error ? e.message : e)
    return { error: text ?? PROFILE_READ_FAILED }
  }
}
const refused = (v: unknown): v is Refusal => !!v && typeof v === 'object' && 'error' in v && Object.keys(v).length === 1

/**
 * Checks a Business Profile update against the live profile and fills `current` (W3 Task 13, steps 3 to 9):
 * the location as gbp_read picks it, category names to ids, services against the categories' service types,
 * special hours need regular hours, and every field that equals the live value dropped. Reads only.
 */
/** The refusal for a client with several Business Profiles and no locationId: lists each id with its name. */
async function pickOneLocation(clientId: string, sources: { externalId: string }[]): Promise<Refusal> {
  const all = await gbpRead(() => listClientLocations(clientId))
  if (refused(all)) return all
  const titles = new Map(all.map((l) => [l.name.split('/locations/')[1] ?? l.name, l.title]))
  const list = sources.map((s) => `${s.externalId} (${titles.get(s.externalId) ?? 'untitled'})`).join(', ')
  return { error: `This client has more than one Business Profile. Pass locationId, one of: ${list}.` }
}

/**
 * A post's location (parity 2026-12-12): a client with several profiles must name one; a named one must be the
 * client's and visible to its login, and is stored with its name for the card. One profile and no id: unchanged.
 */
async function preparePost(agencyId: string, clientId: string, data: ActionPayloadMap['gbp_post']): Promise<{ payload: object } | Refusal> {
  const sources = await clientSources(agencyId, clientId, 'GOOGLE_GBP')
  if (!data.locationId) return sources.length > 1 ? pickOneLocation(clientId, sources) : { payload: data }
  const picked = pickSource(sources, 'GOOGLE_GBP', data.locationId)
  if ('error' in picked) return picked
  const all = await gbpRead(() => listClientLocations(clientId))
  if (refused(all)) return all
  const location = all.find((l) => l.name.endsWith(`/locations/${picked.externalId}`))
  if (!location) return { error: PROFILE_UNSEEN }
  return { payload: { ...data, locationId: picked.externalId, locationTitle: location.title } }
}

async function prepareProfileUpdate(agencyId: string, clientId: string, data: ProfileInput): Promise<{ payload: object; changes: string[] } | Refusal> {
  const sources = await clientSources(agencyId, clientId, 'GOOGLE_GBP')
  if (sources.length > 1 && !data.locationId) return pickOneLocation(clientId, sources)
  const picked = pickSource(sources, 'GOOGLE_GBP', data.locationId)
  if ('error' in picked) return picked
  const locationId = picked.externalId
  const locationName = await gbpRead(() => fullLocationName(clientId, locationId))
  if (refused(locationName)) return locationName
  if (!locationName) return { error: PROFILE_UNSEEN }

  const profile = await gbpRead(() => getLocationProfile(clientId, locationId))
  if (refused(profile)) return profile
  const locale = profileLocale(profile)
  const live = profileValuesFrom(profile)
  const categoryNames: Record<string, string> = liveCategoryNames(profile)
  const serviceTypeNames: Record<string, string> = {}
  const next: ProfileInput = { ...data }

  // Categories: names resolved to ids (exact, case-insensitive), then every id checked with Google.
  if (data.categories) {
    const resolve = async (ref: string): Promise<string | Refusal> => {
      if (CATEGORY_ID_RE.test(ref)) return ref
      const found = await gbpRead(() => findCategories(clientId, ref, locale.regionCode, locale.languageCode))
      if (refused(found)) return found
      const hit = found.find((c) => c.name.toLowerCase() === ref.toLowerCase())
      if (hit) return hit.id
      const close = found.slice(0, 3).map((c) => c.name).filter(Boolean)
      return { error: `categories: No Google category is called "${ref}".${close.length ? ` Close matches: ${close.join(', ')}.` : ''}` }
    }
    const ids: string[] = []
    for (const ref of [data.categories.primary, ...data.categories.additional]) {
      const id = await resolve(ref)
      if (refused(id)) return id
      ids.push(id)
    }
    if (new Set(ids).size !== ids.length) return { error: 'categories: Each category can appear once.' }
    const info = await gbpRead(() => categoryServiceTypes(clientId, ids, profile.regionCode, profile.languageCode))
    if (refused(info)) return info
    const known = new Set(info.categories.map((c) => c.id))
    const missing = ids.find((id) => !known.has(id))
    if (missing) return { error: `categories: ${missing} isn't a Google category.` }
    for (const c of info.categories) categoryNames[c.id] = c.name
    Object.assign(serviceTypeNames, info.serviceTypeNames)
    next.categories = { primary: ids[0], additional: ids.slice(1) }
  }

  // Services: allowed by the categories the profile will have (proposed, else live).
  if (data.services) {
    if (profile.canModifyServiceList === false) return { error: PROFILE_SERVICES_LOCKED }
    const liveIds = [live.categories.primary, ...live.categories.additional].filter(Boolean)
    const willHave = next.categories ? [next.categories.primary, ...next.categories.additional] : liveIds
    const allowed = await gbpRead(() => categoryServiceTypes(clientId, willHave, profile.regionCode, profile.languageCode))
    if (refused(allowed)) return allowed
    Object.assign(serviceTypeNames, allowed.serviceTypeNames)
    const types = new Set(allowed.serviceTypes.map((t) => t.serviceTypeId))
    for (const s of data.services) {
      if (s.kind === 'structured' && !types.has(s.serviceTypeId)) {
        return { error: `services: ${s.serviceTypeId} isn't a service type of this profile's categories.` }
      }
      if (s.kind === 'freeform' && !willHave.includes(s.categoryId)) {
        return { error: `services: ${s.categoryId} isn't one of this profile's categories.` }
      }
    }
    // Names for the live services the card lists as removed or kept, when the categories change too.
    if (next.categories && liveIds.some((id) => !willHave.includes(id))) {
      const old = await gbpRead(() => categoryServiceTypes(clientId, liveIds, profile.regionCode, profile.languageCode))
      if (refused(old)) return old
      for (const [id, name] of Object.entries(old.serviceTypeNames)) serviceTypeNames[id] ??= name
    }
  }

  if (data.specialHours && live.regularHours.periods.length === 0 && !(data.regularHours && data.regularHours.periods.length > 0)) {
    return { error: PROFILE_SPECIAL_NEEDS_REGULAR }
  }

  const before: Partial<ProfileValues> = {}
  const changed: ProfileField[] = []
  for (const f of proposedFields(next)) {
    if (normalizeProfileField(f, next[f]) === normalizeProfileField(f, live[f])) {
      delete next[f]
      continue
    }
    changed.push(f)
    Object.assign(before, { [f]: live[f] })
  }
  if (changed.length === 0) return { error: PROFILE_NO_CHANGE }

  return {
    payload: {
      ...next,
      current: { locationName, locationTitle: profile.title, ...locale, before, categoryNames, serviceTypeNames },
    },
    changes: changed.map((f) => PROFILE_FIELD_LABEL[f]),
  }
}

/** The live categories' display names by id (parse keeps them in the same order). */
function liveCategoryNames(p: GbpLocationProfile): Record<string, string> {
  const out: Record<string, string> = {}
  if (p.primaryCategoryId && p.primaryCategory) out[p.primaryCategoryId] = p.primaryCategory
  ;(p.additionalCategoryIds ?? []).forEach((id, i) => {
    const name = p.additionalCategories?.[i]
    if (id && name) out[id] = name
  })
  return out
}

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
      // A Business Profile update's `current` is filled here from the live profile, never by the agent.
      const raw = { ...input.payload }
      if (kind === 'gbp_profile_update') delete raw.current
      const parsed = parseActionPayload(kind, raw)
      if (!parsed.ok) return err(parsed.error)
      if (!isActionKind(kind)) return err('Unknown kind.')

      const features = await agencyFeatures(token.agencyId)
      const blocked = actionFeatureBlock({ kind: ctx.agency.kind, features }, kind, token.access)
      if (blocked) return err(blocked)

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

      let payload: object = parsed.data as object
      let changes: string[] | null = null
      if (kind === 'gbp_post') {
        const prepared = await preparePost(token.agencyId, scope.id, parsed.data as ActionPayloadMap['gbp_post'])
        if ('error' in prepared) return err(prepared.error)
        const stored = parseActionPayload(kind, prepared.payload, new Date(), { stored: true })
        if (!stored.ok) return err(stored.error)
        payload = stored.data as object
      }
      if (kind === 'gbp_profile_update') {
        const open = await tdb.agentProposal.findFirst({
          where: { clientAccountId: scope.id, ...runSees(token.access), kind: 'ACTION', actionKind: 'gbp_profile_update', status: { in: OPEN_STATUSES } },
          select: { id: true },
        })
        if (open) return err(PROFILE_OPEN)
        const prepared = await prepareProfileUpdate(token.agencyId, scope.id, parsed.data as ProfileInput)
        if ('error' in prepared) return err(prepared.error)
        // What is stored must parse as stored, the same check approve and edit run.
        const stored = parseActionPayload(kind, prepared.payload, new Date(), { stored: true })
        if (!stored.ok) return err(stored.error)
        payload = stored.data as object
        changes = prepared.changes
      }

      // Rows of the run in progress: no message yet, made since the running reply started (the window chat-run links).
      const running = await tdb.agentChatMessage.findFirst({
        where: { chatId: token.chatId, chat: runSees(token.access), role: 'ASSISTANT', status: 'RUNNING' },
        select: { startedAt: true },
      })
      const since = running?.startedAt ?? new Date(Date.now() - NO_RUN_WINDOW_MS)
      const used = await tdb.agentProposal.count({
        where: { chatId: token.chatId, ...runSees(token.access), kind: 'ACTION', messageId: null, createdAt: { gte: since } },
      })
      if (used >= MAX_ACTIONS_PER_RUN) return err(TOO_MANY)

      const row = await tdb.agentProposal.create({
        data: {
          kind: 'ACTION',
          actionKind: kind,
          payload,
          chatId: token.chatId,
          agentKey: token.agentKey,
          access: token.access,
          clientAccountId: scope.id,
        },
        select: { id: true },
      })
      if (changes) return ok({ actionId: row.id, status: 'PENDING', changes, note: PROFILE_NOTE })
      return ok({ actionId: row.id, status: 'PENDING', note: 'Staff review this before anything changes.' })
    },
  )
}
