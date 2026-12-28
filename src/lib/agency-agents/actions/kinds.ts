import { z } from 'zod'
import { isAgentFileName } from '../file-name'
import { PROFILE_FIELDS, WEEK_DAYS, proposedFields, type ProfileValues } from '../../gbp/profile-patch'

/**
 * Approved agent actions: kinds, payload rules and edit fields. Client-safe: zod and the dependency-free
 * file-name rule only. Never import prisma, client-login or provider code here (kinds.test.ts checks).
 */

export const ACTION_KINDS = [
  'gbp_post',
  'gbp_review_reply',
  'social_post',
  'wp_draft',
  'wp_update_draft',
  'seo_fix',
  'drive_save',
  'google_doc',
  'gbp_profile_update',
] as const
export type ActionKind = (typeof ACTION_KINDS)[number]

/** The per-agency feature key each kind needs. Checked by `actionFeatureBlock` (features.ts), never by hand. */
export const ACTION_FEATURE: Record<ActionKind, string> = {
  gbp_post: 'tool:gbp',
  gbp_review_reply: 'tool:gbp',
  social_post: 'tool:content',
  wp_draft: 'tool:agents',
  wp_update_draft: 'tool:agents',
  seo_fix: 'tool:seo-fixes',
  drive_save: 'tool:agents',
  google_doc: 'tool:agents',
  gbp_profile_update: 'tool:gbp',
}

/** The feature name an agency reads in a refusal. */
export const ACTION_FEATURE_LABEL: Record<ActionKind, string> = {
  gbp_post: 'Business Profile',
  gbp_review_reply: 'Business Profile',
  social_post: 'Content',
  wp_draft: 'AI agents',
  wp_update_draft: 'AI agents',
  seo_fix: 'SEO Fixes',
  drive_save: 'AI agents',
  google_doc: 'AI agents',
  gbp_profile_update: 'Business Profile',
}

export const AGENT_SOCIAL_CHANNELS = {
  facebook: 'FACEBOOK',
  instagram: 'INSTAGRAM',
  gbp: 'GBP',
  linkedin: 'LINKEDIN',
  x: 'X',
  pinterest: 'PINTEREST',
} as const

const CHANNEL_KEYS = Object.keys(AGENT_SOCIAL_CHANNELS) as [keyof typeof AGENT_SOCIAL_CHANNELS, ...(keyof typeof AGENT_SOCIAL_CHANNELS)[]]

const CTA_TYPES = ['BOOK', 'ORDER', 'SHOP', 'LEARN_MORE', 'SIGN_UP', 'CALL'] as const

// ---- field helpers -------------------------------------------------------------------------------

const fmt = (n: number) => n.toLocaleString('en-US')

function text(min: number, max: number, what: string) {
  return z
    .string({ error: `${what} is required.` })
    .min(min, { error: `${what} is required.` })
    .max(max, { error: `${what} is over ${fmt(max)} characters.` })
}

function httpsUrl(max = 2000) {
  return z
    .string({ error: 'Use a full https:// link.' })
    .max(max, { error: `Link is over ${fmt(max)} characters.` })
    .refine(
      (v) => {
        if (!v.startsWith('https://')) return false
        try {
          return new URL(v).hostname.length > 0
        } catch {
          return false
        }
      },
      { error: 'Use a full https:// link.' },
    )
}

/** A run file name. Stored run files follow isAgentFileName (up to 121 characters), not the 100-character tool rule. */
const fileName = z
  .string({ error: 'File name is required.' })
  .refine(isAgentFileName, { error: 'File name can use letters, numbers, dots, dashes and underscores only.' })

const scheduledFor = z
  .string()
  .datetime({ offset: true, error: 'Use a date and time with a time zone, like 2026-12-20T09:00:00Z.' })

const folder = z
  .string()
  .min(1, { error: 'Folder is required.' })
  .max(80, { error: 'Folder is over 80 characters.' })
  .refine((v) => !/[/\\]/.test(v), { error: 'Folder cannot contain / or \\.' })

const markdown = text(1, 150_000, 'Text')

// ---- payload schemas (agent input) -----------------------------------------------------------------

const gbpLocationId = z.string().regex(/^[0-9]{1,30}$/, { error: 'Business Profile id must be 1 to 30 digits.' })

const gbpPostFields = z.object({
  locationId: gbpLocationId.optional(),
  body: text(1, 1500, 'Text'),
  ctaType: z.enum(CTA_TYPES, { error: `Button must be one of: ${CTA_TYPES.join(', ')}.` }).optional(),
  ctaUrl: httpsUrl().optional(),
  imageFile: fileName.optional(),
  scheduledFor: scheduledFor.optional(),
})
const ctaNeedsLink = (v: { ctaType?: string; ctaUrl?: string }, ctx: z.RefinementCtx) => {
  if (v.ctaType && v.ctaType !== 'CALL' && !v.ctaUrl) {
    ctx.addIssue({ code: 'custom', path: ['ctaUrl'], message: 'Add a link for this button.' })
  }
}
const gbpPost = gbpPostFields.superRefine(ctaNeedsLink)
/** The stored post also carries the chosen location's name, filled by propose_action from Google (never the agent). */
const gbpPostStored = gbpPostFields.extend({ locationTitle: z.string().max(300).optional() }).superRefine(ctaNeedsLink)

const gbpReviewReply = z.object({
  reviewId: z
    .string({ error: 'Review is required.' })
    .min(1, { error: 'Review is required.' })
    .max(200, { error: 'Review id is over 200 characters.' })
    .regex(/^[A-Za-z0-9_-]+$/, { error: 'Review id has characters that are not allowed.' }),
  text: text(1, 4096, 'Reply'),
})

const socialPost = z
  .object({
    text: text(1, 2200, 'Text'),
    channels: z
      .array(z.enum(CHANNEL_KEYS, { error: `Channel must be one of: ${CHANNEL_KEYS.join(', ')}.` }), {
        error: 'Pick at least one channel.',
      })
      .min(1, { error: 'Pick at least one channel.' })
      .max(6, { error: 'Pick at most 6 channels.' })
      .refine((v) => new Set(v).size === v.length, { error: 'Each channel can appear once.' }),
    link: httpsUrl().optional(),
    imageFile: fileName.optional(),
    scheduledFor: scheduledFor.optional(),
  })
  .superRefine((v, ctx) => {
    if (v.channels.includes('instagram') && !v.imageFile) {
      ctx.addIssue({ code: 'custom', path: ['imageFile'], message: 'Instagram posts need an image.' })
    }
    if (v.channels.includes('x') && v.text.length > 280) {
      ctx.addIssue({ code: 'custom', path: ['text'], message: 'Posts to X can be at most 280 characters.' })
    }
  })

const PAGE_TYPE = z.enum(['post', 'page'], { error: 'Type must be post or page.' })

const wpDraft = z.object({
  type: PAGE_TYPE,
  title: text(1, 200, 'Title'),
  markdown,
})

const wpUpdateDraft = z
  .object({
    wordpressPostId: z
      .string({ error: 'WordPress id is required.' })
      .regex(/^\d{1,12}$/, { error: 'WordPress id must be 1 to 12 digits.' }),
    type: PAGE_TYPE,
    title: text(1, 200, 'Title').optional(),
    markdown: markdown.optional(),
  })
  .superRefine((v, ctx) => {
    if (v.title === undefined && v.markdown === undefined) {
      ctx.addIssue({ code: 'custom', path: ['title'], message: 'Change the title or the text.' })
    }
  })

const seoFix = z.discriminatedUnion(
  'type',
  [
    z.object({
      type: z.literal('TITLE_META'),
      pageUrl: httpsUrl(),
      query: z.string().max(200, { error: 'Query is over 200 characters.' }).optional(),
      title: text(1, 200, 'Title'),
      metaDescription: text(1, 500, 'Description'),
      altTitle: text(1, 200, 'Alternative title'),
      altMetaDescription: text(1, 500, 'Alternative description'),
      why: text(1, 1000, 'Reason'),
    }),
    z.object({
      type: z.literal('SCHEMA'),
      pageUrl: httpsUrl(),
      jsonLd: z.record(z.string(), z.unknown(), { error: 'Schema must be a JSON object.' }),
      notes: z.string().max(2000, { error: 'Notes are over 2,000 characters.' }),
      missingFacts: z
        .array(z.string().max(500, { error: 'A missing fact is over 500 characters.' }))
        .max(20, { error: 'List at most 20 missing facts.' }),
    }),
  ],
  { error: 'Type must be TITLE_META or SCHEMA.' },
)

const driveSave = z.object({
  fileName,
  folder: folder.optional(),
})

const googleDoc = z.object({
  title: text(1, 200, 'Title'),
  markdown,
  folder: folder.optional(),
})

// ---- Business Profile content update (W3 Task 13) --------------------------------------------------

const DAY_MS = 86_400_000
const TIME_RE = /^(?:[01]\d|2[0-3]):[0-5]\d$|^24:00$/
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/
const CATEGORY_ID_RE = /^categories\/gcid:[a-z0-9_]+$/
const NO_LINKS = 'Leave links and phone numbers out. Google shows them elsewhere on the profile.'
const LINK_RE = /https?:\/\/|www\./i
const HTML_RE = /<\/?[a-z][^>]*>/i
/** Seven or more digits joined only by spaces, dots, dashes or brackets. */
const PHONE_RE = /\+?\(?\d(?:[\s.\-()]*\d){6,}/
export const SPECIAL_HOURS_WINDOW = 'Special hours can be from today to a year ahead.'
export const PROPOSE_ONE_CHANGE = 'Propose at least one change.'
const NOT_PROPOSED = "This change wasn't part of the proposal. Ask the agent to propose it."

const validDate = (d: string) => DATE_RE.test(d) && new Date(`${d}T00:00:00Z`).toISOString().slice(0, 10) === d
const dayOffset = (from: string, to: string) => (Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY_MS

const hhmm = z.string({ error: 'Use HH:MM, like 08:00.' }).regex(TIME_RE, { error: 'Use HH:MM, like 08:00.' })
const ymd = z.string({ error: 'Use a date like 2026-12-24.' }).refine(validDate, { error: 'Use a date like 2026-12-24.' })
const weekDay = z.enum(WEEK_DAYS, { error: `Day must be one of: ${WEEK_DAYS.join(', ')}.` })

const profileDescription = text(1, 750, 'Description').refine((v) => !LINK_RE.test(v) && !HTML_RE.test(v) && !PHONE_RE.test(v), {
  error: NO_LINKS,
})

const categoryRef = z
  .string({ error: 'Category is required.' })
  .trim()
  .min(1, { error: 'Category is required.' })
  .refine((v) => (v.startsWith('categories/') ? CATEGORY_ID_RE.test(v) : v.length <= 100), {
    error: 'Use a Google category id (categories/gcid:...) or a category name of up to 100 characters.',
  })

const profileCategories = z
  .object({
    primary: categoryRef,
    additional: z.array(categoryRef).max(9, { error: 'List at most 9 additional categories.' }),
  })
  .superRefine((v, ctx) => {
    const all = [v.primary, ...v.additional].map((c) => c.toLowerCase())
    if (new Set(all).size !== all.length) ctx.addIssue({ code: 'custom', message: 'Each category can appear once.' })
  })

const period = z
  .object({ day: weekDay, open: hhmm, close: hhmm, closeDay: weekDay.optional() })
  .superRefine((p, ctx) => {
    if (p.open === '24:00') {
      ctx.addIssue({ code: 'custom', path: ['open'], message: 'Use 24:00 only as a closing time.' })
      return
    }
    const next = WEEK_DAYS[(WEEK_DAYS.indexOf(p.day) + 1) % 7]
    if (p.closeDay && p.closeDay !== p.day && p.closeDay !== next) {
      ctx.addIssue({ code: 'custom', path: ['closeDay'], message: 'closeDay must be the same day or the next day.' })
    } else if ((!p.closeDay || p.closeDay === p.day) && p.close <= p.open) {
      ctx.addIssue({ code: 'custom', path: ['close'], message: 'Closing time must be after the opening time.' })
    }
  })

const specialDay = z
  .object({ date: ymd, closed: z.boolean({ error: 'closed must be true or false.' }), open: hhmm.optional(), close: hhmm.optional(), endDate: ymd.optional() })
  .superRefine((s, ctx) => {
    if (s.endDate !== undefined) {
      const span = dayOffset(s.date, s.endDate)
      if (span < 0 || span > 1) ctx.addIssue({ code: 'custom', path: ['endDate'], message: 'endDate can be at most one day after date.' })
    }
    if (s.closed) return
    if (!s.open || !s.close) {
      ctx.addIssue({ code: 'custom', message: 'Add open and close times, or set closed.' })
      return
    }
    if (s.open === '24:00') ctx.addIssue({ code: 'custom', path: ['open'], message: 'Use 24:00 only as a closing time.' })
    else if ((!s.endDate || s.endDate === s.date) && s.close <= s.open) {
      ctx.addIssue({ code: 'custom', path: ['close'], message: 'Closing time must be after the opening time.' })
    }
  })

const price = z.object({
  currencyCode: z.string({ error: 'Use a 3-letter currency code, like USD.' }).regex(/^[A-Z]{3}$/, { error: 'Use a 3-letter currency code, like USD.' }),
  amount: z
    .number({ error: 'Price must be a number.' })
    .min(0, { error: 'Price cannot be negative.' })
    .max(1_000_000, { error: 'Price is over 1,000,000.' }),
})

const service = z.discriminatedUnion(
  'kind',
  [
    z.object({
      kind: z.literal('structured'),
      serviceTypeId: text(1, 100, 'Service type'),
      description: z.string().max(300, { error: 'Service description is over 300 characters.' }).optional(),
      price: price.optional(),
    }),
    z.object({
      kind: z.literal('freeform'),
      categoryId: z
        .string({ error: 'Category is required.' })
        .regex(CATEGORY_ID_RE, { error: 'Use a Google category id, like categories/gcid:roofing_contractor.' }),
      name: text(1, 140, 'Service name'),
      description: z.string().max(250, { error: 'Service description is over 250 characters.' }).optional(),
      price: price.optional(),
    }),
  ],
  { error: 'Service kind must be structured or freeform.' },
)

const services = z
  .array(service)
  .max(100, { error: 'List at most 100 services.' })
  .superRefine((list, ctx) => {
    const keys = list.map((s) => (s.kind === 'structured' ? `s:${s.serviceTypeId}` : `f:${s.name.trim().toLowerCase()}`))
    if (new Set(keys).size !== keys.length) ctx.addIssue({ code: 'custom', message: 'Each service can appear once.' })
  })

const profileBase = z.object({
  locationId: gbpLocationId.optional(),
  reason: text(1, 1000, 'Reason'),
  description: profileDescription.optional(),
  categories: profileCategories.optional(),
  regularHours: z.object({ periods: z.array(period).max(28, { error: 'List at most 28 periods.' }) }).optional(),
  specialHours: z.array(specialDay).max(50, { error: 'List at most 50 special hours.' }).optional(),
  services: services.optional(),
  manualSteps: z.array(text(1, 300, 'Manual step')).max(10, { error: 'List at most 10 manual steps.' }).optional(),
})

const profileCurrent = z.object({
  locationName: z.string().min(1),
  locationTitle: z.string(),
  regionCode: z.string().min(1),
  languageCode: z.string().min(1),
  /** The live value of each proposed field at propose time (it may not meet the payload rules). */
  before: z.custom<Partial<ProfileValues>>((v) => !!v && typeof v === 'object' && !Array.isArray(v)),
  categoryNames: z.record(z.string(), z.string()),
  serviceTypeNames: z.record(z.string(), z.string()),
})

const oneChange = (v: z.infer<typeof profileBase>, ctx: z.RefinementCtx) => {
  if (proposedFields(v).length === 0) ctx.addIssue({ code: 'custom', message: PROPOSE_ONE_CHANGE })
}

const gbpProfileUpdate = profileBase.superRefine(oneChange)

/** Stored: `current` is required, and every change carries its live `before` (an edit can't add a field). */
const gbpProfileUpdateStored = profileBase
  .extend({ current: profileCurrent })
  .superRefine(oneChange)
  .superRefine((v, ctx) => {
    for (const f of proposedFields(v)) {
      if (v.current.before[f] === undefined) ctx.addIssue({ code: 'custom', path: [f], message: NOT_PROPOSED })
    }
  })

/** Special-hours dates on the way in (agent input): today (UTC) to a year ahead. */
function specialHoursWindowError(data: { specialHours?: { date: string }[] }, now: Date): string | null {
  const today = now.toISOString().slice(0, 10)
  const off = (data.specialHours ?? []).some((s) => {
    const d = dayOffset(today, s.date)
    return d < 0 || d > 365
  })
  return off ? `specialHours: ${SPECIAL_HOURS_WINDOW}` : null
}

/** What staff send on Approve of a profile update: the ticked fields, and the category confirmation. */
export const profileApprovalSchema = z.object({
  fields: z.array(z.enum(PROFILE_FIELDS)).min(1),
  confirmCategoryChange: z.boolean().optional(),
})
export type ProfileApproval = z.infer<typeof profileApprovalSchema>

// ---- registry: agent-input schema, optional stored schema ------------------------------------------

/**
 * A kind's schemas. `input` is what an agent may send. `stored` is the shape kept in the row and
 * re-parsed at approve or edit time; kinds that carry a server-filled `current` define it here so it is
 * required when stored and stripped from agent input. Without `stored`, a kind uses `input` for both.
 */
export type SchemaPair = { input: z.ZodType; stored?: z.ZodType }

const SCHEMAS: Record<ActionKind, SchemaPair> = {
  gbp_post: { input: gbpPost, stored: gbpPostStored },
  gbp_review_reply: { input: gbpReviewReply },
  social_post: { input: socialPost },
  wp_draft: { input: wpDraft },
  wp_update_draft: { input: wpUpdateDraft },
  seo_fix: { input: seoFix },
  drive_save: { input: driveSave },
  google_doc: { input: googleDoc },
  gbp_profile_update: { input: gbpProfileUpdate, stored: gbpProfileUpdateStored },
}

export type ActionPayloadMap = {
  /** The stored shape (with the server-filled `locationTitle`). */
  gbp_post: z.infer<typeof gbpPostStored>
  gbp_review_reply: z.infer<typeof gbpReviewReply>
  social_post: z.infer<typeof socialPost>
  wp_draft: z.infer<typeof wpDraft>
  wp_update_draft: z.infer<typeof wpUpdateDraft>
  seo_fix: z.infer<typeof seoFix>
  drive_save: z.infer<typeof driveSave>
  google_doc: z.infer<typeof googleDoc>
  /** The stored shape (with `current`); agent input is the same without it. */
  gbp_profile_update: z.infer<typeof gbpProfileUpdateStored>
}

/** Pinned refusal texts reach staff verbatim, with no field prefix. */
const PINNED_REFUSALS = new Set(['Instagram posts need an image.', PROPOSE_ONE_CHANGE])

function describeIssue(issue: z.core.$ZodIssue): string {
  if (PINNED_REFUSALS.has(issue.message)) return issue.message
  const path = issue.path.map(String).join('.')
  return path ? `${path}: ${issue.message}` : issue.message
}

/** Parses one payload with a schema pair. Agent-input mode uses `input` (stripping keys it lacks, such as `current`); stored mode uses `stored ?? input`. */
export function parseWithSchemas(
  pair: SchemaPair,
  payload: unknown,
  stored: boolean,
): { ok: true; data: unknown } | { ok: false; error: string } {
  const schema = stored ? (pair.stored ?? pair.input) : pair.input
  const result = schema.safeParse(payload)
  if (result.success) return { ok: true, data: result.data }
  return { ok: false, error: describeIssue(result.error.issues[0]) }
}

export const SCHEDULE_MIN_MS = 5 * 60_000
export const SCHEDULE_MAX_MS = 90 * 24 * 60 * 60_000
export const SCHEDULE_PAST = 'The scheduled time has passed. Edit the time or clear it.'
export const SCHEDULE_FAR = 'Schedule no more than 90 days ahead.'

export type ParsedAction =
  | { ok: true; kind: ActionKind; data: ActionPayloadMap[ActionKind] }
  | { ok: false; error: string }

export function isActionKind(kind: string): kind is ActionKind {
  return (ACTION_KINDS as readonly string[]).includes(kind)
}

/**
 * Validates a payload for a kind. `opts.stored` re-parses a stored payload (keeps a server-filled
 * `current` where the kind has one); the default is agent input, which never accepts `current`.
 * `scheduledFor` must fall in [now + 5 min, now + 90 days].
 */
export function parseActionPayload(
  kind: string,
  payload: unknown,
  now: Date = new Date(),
  opts?: { stored?: boolean },
): ParsedAction {
  if (!isActionKind(kind)) return { ok: false, error: `Kind must be one of: ${ACTION_KINDS.join(', ')}.` }
  const parsed = parseWithSchemas(SCHEMAS[kind], payload, opts?.stored === true)
  if (!parsed.ok) return parsed
  const data = parsed.data as ActionPayloadMap[ActionKind]
  if (kind === 'gbp_profile_update' && opts?.stored !== true) {
    const windowError = specialHoursWindowError(data as { specialHours?: { date: string }[] }, now)
    if (windowError) return { ok: false, error: windowError }
  }
  const at = (data as { scheduledFor?: string }).scheduledFor
  if (at !== undefined) {
    const t = Date.parse(at)
    if (t < now.getTime() + SCHEDULE_MIN_MS) return { ok: false, error: SCHEDULE_PAST }
    if (t > now.getTime() + SCHEDULE_MAX_MS) return { ok: false, error: SCHEDULE_FAR }
  }
  return { ok: true, kind, data }
}

/** The run file a payload names (`imageFile` or `fileName`), if any. */
export function actionFileNames(kind: ActionKind, data: ActionPayloadMap[ActionKind]): string[] {
  const d = data as { imageFile?: string; fileName?: string }
  const name = kind === 'drive_save' ? d.fileName : d.imageFile
  return name ? [name] : []
}

// ---- edit fields -----------------------------------------------------------------------------------

export type EditField = {
  key: string
  label: string
  input: 'text' | 'textarea' | 'url' | 'datetime' | 'select' | 'channels'
  options?: string[]
}

/** What staff can change on a pending action. Files are not editable (a payload can drop its `imageFile`). */
export const ACTION_EDIT_FIELDS: Record<ActionKind, EditField[]> = {
  gbp_post: [
    { key: 'body', label: 'Text', input: 'textarea' },
    { key: 'ctaType', label: 'Button', input: 'select', options: [...CTA_TYPES] },
    { key: 'ctaUrl', label: 'Button link', input: 'url' },
    { key: 'scheduledFor', label: 'Post at', input: 'datetime' },
  ],
  gbp_review_reply: [{ key: 'text', label: 'Reply', input: 'textarea' }],
  social_post: [
    { key: 'text', label: 'Text', input: 'textarea' },
    { key: 'channels', label: 'Channels', input: 'channels', options: [...CHANNEL_KEYS] },
    { key: 'link', label: 'Link', input: 'url' },
    { key: 'scheduledFor', label: 'Post at', input: 'datetime' },
  ],
  wp_draft: [
    { key: 'title', label: 'Title', input: 'text' },
    { key: 'markdown', label: 'Text', input: 'textarea' },
  ],
  wp_update_draft: [
    { key: 'title', label: 'Title', input: 'text' },
    { key: 'markdown', label: 'Text', input: 'textarea' },
  ],
  seo_fix: [],
  drive_save: [{ key: 'folder', label: 'Folder', input: 'text' }],
  google_doc: [
    { key: 'title', label: 'Title', input: 'text' },
    { key: 'markdown', label: 'Text', input: 'textarea' },
    { key: 'folder', label: 'Folder', input: 'text' },
  ],
  // Categories, hours and services aren't edited on the card: staff leave them unticked, or dismiss and ask again.
  gbp_profile_update: [
    { key: 'description', label: 'Description', input: 'textarea' },
    { key: 'reason', label: 'Reason', input: 'textarea' },
  ],
}
