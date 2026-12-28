import { ACTION_KINDS, profileApprovalSchema, type ActionKind, type ActionPayloadMap } from './kinds'
import {
  PROFILE_FIELD_LABEL,
  profileDiff,
  proposedFields,
  withDefaults,
  type ProfileDiffView,
  type ProfileField,
} from '../../gbp/profile-patch'

/** A client-safe description of a pending action, for the approval card. No vendor names. */

export type ActionPreview = {
  title: string
  fields: { label: string; value: string }[]
  body: string | null
  imageFile: string | null
  /** ISO. The UI formats it in the viewer's time zone. */
  scheduledFor: string | null
  via: string | null
  review: { reviewer: string; stars: number; comment: string } | null
  /** A Business Profile update's before → after view, its changed fields and the by-hand steps; null for other kinds. */
  profile: { diff: ProfileDiffView; fields: ProfileField[]; manualSteps: string[] } | null
}

/**
 * What really went out, read from the post itself: it can differ from the payload the agent proposed (a
 * Business Profile post can be edited in its queue before it is published).
 */
export type LiveTarget = {
  /** The post's image is still the run image the action saved. Unless true, the card has no image. */
  runImage?: boolean
  /** A Business Profile post as it was published. */
  post?: { body: string; ctaType: string | null; ctaUrl: string | null }
  /** A social post: the payload's channels that went out, and the route it took. */
  channels?: string[]
  via?: 'PLATFORM' | 'HIGHLEVEL'
}

export type DescribeExtras = { via?: 'PLATFORM' | 'HIGHLEVEL'; review?: ActionPreview['review'] }

export const CHANNEL_LABELS: Record<string, string> = {
  facebook: 'Facebook',
  instagram: 'Instagram',
  gbp: 'Business Profile',
  linkedin: 'LinkedIn',
  x: 'X',
  pinterest: 'Pinterest',
}

const VIA_TEXT = {
  HIGHLEVEL: 'Through HighLevel Social Planner',
  PLATFORM: "Through the client's connected channels",
} as const

export const CTA_LABELS: Record<string, string> = {
  BOOK: 'Book',
  ORDER: 'Order',
  SHOP: 'Shop',
  LEARN_MORE: 'Learn more',
  SIGN_UP: 'Sign up',
  CALL: 'Call',
}

type Field = { label: string; value: string }

function base(title: string): ActionPreview {
  return { title, fields: [], body: null, imageFile: null, scheduledFor: null, via: null, review: null, profile: null }
}

function push(fields: Field[], label: string, value: string | undefined | null) {
  if (value) fields.push({ label, value })
}

export function describeAction<K extends ActionKind>(kind: K, data: ActionPayloadMap[K], extras?: DescribeExtras): ActionPreview {
  switch (kind) {
    case 'gbp_post': {
      const d = data as ActionPayloadMap['gbp_post']
      const p = base('Business Profile post')
      p.body = d.body
      p.imageFile = d.imageFile ?? null
      p.scheduledFor = d.scheduledFor ?? null
      if (d.locationId) push(p.fields, 'Location', d.locationTitle ? `${d.locationTitle} (${d.locationId})` : d.locationId)
      if (d.ctaType) push(p.fields, 'Button', CTA_LABELS[d.ctaType] ?? d.ctaType)
      push(p.fields, 'Button link', d.ctaUrl)
      return p
    }
    case 'gbp_review_reply': {
      const d = data as ActionPayloadMap['gbp_review_reply']
      const p = base('Reply to a review')
      p.body = d.text
      p.review = extras?.review ?? null
      return p
    }
    case 'social_post': {
      const d = data as ActionPayloadMap['social_post']
      const p = base('Social post')
      p.body = d.text
      p.imageFile = d.imageFile ?? null
      p.scheduledFor = d.scheduledFor ?? null
      push(p.fields, 'Channels', d.channels.map((c) => CHANNEL_LABELS[c] ?? c).join(', '))
      push(p.fields, 'Link', d.link)
      if (extras?.via) p.via = VIA_TEXT[extras.via]
      return p
    }
    case 'wp_draft': {
      const d = data as ActionPayloadMap['wp_draft']
      const p = base(d.type === 'page' ? 'WordPress draft page' : 'WordPress draft post')
      push(p.fields, 'Title', d.title)
      p.body = d.markdown
      return p
    }
    case 'wp_update_draft': {
      const d = data as ActionPayloadMap['wp_update_draft']
      const p = base('Update a WordPress draft')
      push(p.fields, 'Draft', `${d.type === 'page' ? 'Page' : 'Post'} ${d.wordpressPostId}`)
      push(p.fields, 'Title', d.title)
      p.body = d.markdown ?? null
      return p
    }
    case 'seo_fix': {
      const d = data as ActionPayloadMap['seo_fix']
      if (d.type === 'TITLE_META') {
        const p = base('SEO fix: title and meta')
        push(p.fields, 'Page', d.pageUrl)
        push(p.fields, 'Search', d.query)
        push(p.fields, 'Title', d.title)
        push(p.fields, 'Description', d.metaDescription)
        push(p.fields, 'Alternative title', d.altTitle)
        push(p.fields, 'Alternative description', d.altMetaDescription)
        p.body = d.why
        return p
      }
      const p = base('SEO fix: schema')
      push(p.fields, 'Page', d.pageUrl)
      push(p.fields, 'Notes', d.notes)
      push(p.fields, 'Missing facts', d.missingFacts.join('; '))
      p.body = JSON.stringify(d.jsonLd, null, 2)
      return p
    }
    case 'drive_save': {
      const d = data as ActionPayloadMap['drive_save']
      const p = base('Save a file to Drive')
      push(p.fields, 'File', d.fileName)
      push(p.fields, 'Folder', d.folder)
      return p
    }
    case 'google_doc': {
      const d = data as ActionPayloadMap['google_doc']
      const p = base('Google Doc')
      push(p.fields, 'Title', d.title)
      push(p.fields, 'Folder', d.folder)
      p.body = d.markdown
      return p
    }
    case 'gbp_profile_update': {
      const d = data as ActionPayloadMap['gbp_profile_update']
      const p = base('Business Profile update')
      const fields = proposedFields(d)
      push(p.fields, 'Location', d.current?.locationTitle)
      push(p.fields, 'Changes', fields.map((f) => PROFILE_FIELD_LABEL[f]).join(', '))
      p.body = d.reason
      p.profile = {
        diff: profileDiff(withDefaults(d.current?.before ?? {}), withDefaults(d), fields, d.current ?? {}),
        fields,
        manualSteps: d.manualSteps ?? [],
      }
      return p
    }
    default: {
      const never: never = kind
      throw new Error(`Unknown action kind: ${String(never)} (expected one of ${ACTION_KINDS.join(', ')})`)
    }
  }
}

/**
 * Our team's live action as an agency sees it: only what went out (`out`, from the post). A Business
 * Profile post is its published text and button, its location without the Google id; a social post keeps
 * the channels that went out and the route it took; a profile update keeps the fields staff ticked
 * (`approval`; none when it can't be read) and loses the agent's reason and the steps for staff. No
 * schedule: it is out. Each kind is written out here, so a kind that gets a `live` later must be added
 * on purpose.
 */
export function describeTeamWork<K extends ActionKind>(
  kind: K,
  data: ActionPayloadMap[K],
  out: LiveTarget & { approval?: unknown },
  extras?: DescribeExtras,
): ActionPreview {
  switch (kind) {
    case 'gbp_post': {
      const d = data as ActionPayloadMap['gbp_post']
      if (!out.post) throw new Error('No published post')
      const { body, ctaUrl, ctaType } = out.post
      // The button as publishClaimedGbpPost sends it: none without a link, Learn more without a type.
      const button = ctaUrl ? { ctaUrl, ctaType: (ctaType ?? 'LEARN_MORE') as typeof d.ctaType } : {}
      const p = describeAction('gbp_post', { body, ...button, imageFile: out.runImage ? d.imageFile : undefined }, extras)
      if (d.locationTitle) p.fields.unshift({ label: 'Location', value: d.locationTitle })
      return p
    }
    case 'gbp_review_reply':
      return describeAction(kind, data, extras)
    case 'social_post': {
      const d = data as ActionPayloadMap['social_post']
      const sent = {
        ...d,
        channels: d.channels.filter((c) => out.channels?.includes(c)),
        imageFile: out.runImage ? d.imageFile : undefined,
        scheduledFor: undefined,
      }
      return describeAction('social_post', sent, { ...extras, via: out.via })
    }
    case 'gbp_profile_update': {
      const d = data as ActionPayloadMap['gbp_profile_update']
      const approval = profileApprovalSchema.safeParse(out.approval)
      const ticked = proposedFields(d).filter((f) => approval.success && approval.data.fields.includes(f))
      const sent = Object.fromEntries(ticked.map((f) => [f, d[f]]))
      const p = describeAction('gbp_profile_update', { ...sent, current: d.current, reason: '' }, extras)
      p.body = null
      return p
    }
    default:
      throw new Error(`No agency view for ${kind}`)
  }
}
