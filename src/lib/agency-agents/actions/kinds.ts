import { z } from 'zod'
import { isAgentFileName } from '../file-name'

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
] as const
export type ActionKind = (typeof ACTION_KINDS)[number]

/** The per-agency feature key that must be on to approve each kind. */
export const ACTION_FEATURE: Record<ActionKind, string> = {
  gbp_post: 'tool:gbp',
  gbp_review_reply: 'tool:gbp',
  social_post: 'tool:content',
  wp_draft: 'tool:agents',
  wp_update_draft: 'tool:agents',
  seo_fix: 'tool:seo-fixes',
  drive_save: 'tool:agents',
  google_doc: 'tool:agents',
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

const gbpPost = z
  .object({
    body: text(1, 1500, 'Text'),
    ctaType: z.enum(CTA_TYPES, { error: `Button must be one of: ${CTA_TYPES.join(', ')}.` }).optional(),
    ctaUrl: httpsUrl().optional(),
    imageFile: fileName.optional(),
    scheduledFor: scheduledFor.optional(),
  })
  .superRefine((v, ctx) => {
    if (v.ctaType && v.ctaType !== 'CALL' && !v.ctaUrl) {
      ctx.addIssue({ code: 'custom', path: ['ctaUrl'], message: 'Add a link for this button.' })
    }
  })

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

// ---- registry: agent-input schema, optional stored schema ------------------------------------------

/**
 * A kind's schemas. `input` is what an agent may send. `stored` is the shape kept in the row and
 * re-parsed at approve or edit time; kinds that carry a server-filled `current` define it here so it is
 * required when stored and stripped from agent input. Without `stored`, a kind uses `input` for both.
 */
export type SchemaPair = { input: z.ZodType; stored?: z.ZodType }

const SCHEMAS: Record<ActionKind, SchemaPair> = {
  gbp_post: { input: gbpPost },
  gbp_review_reply: { input: gbpReviewReply },
  social_post: { input: socialPost },
  wp_draft: { input: wpDraft },
  wp_update_draft: { input: wpUpdateDraft },
  seo_fix: { input: seoFix },
  drive_save: { input: driveSave },
  google_doc: { input: googleDoc },
}

export type ActionPayloadMap = {
  gbp_post: z.infer<typeof gbpPost>
  gbp_review_reply: z.infer<typeof gbpReviewReply>
  social_post: z.infer<typeof socialPost>
  wp_draft: z.infer<typeof wpDraft>
  wp_update_draft: z.infer<typeof wpUpdateDraft>
  seo_fix: z.infer<typeof seoFix>
  drive_save: z.infer<typeof driveSave>
  google_doc: z.infer<typeof googleDoc>
}

/** Pinned refusal texts reach staff verbatim, with no field prefix. */
const PINNED_REFUSALS = new Set(['Instagram posts need an image.'])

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
}
