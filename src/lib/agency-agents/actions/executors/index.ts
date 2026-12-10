import type { ActionKind } from '../kinds'
import type { ActionExecutor } from './types'
import { gbpPostExecutor, gbpReviewReplyExecutor } from './gbp'
import { gbpProfileExecutor } from './gbp-profile'
import { socialPostExecutor } from './social'
import { driveSaveExecutor, googleDocExecutor } from './drive'
import { seoFixExecutor } from './seo'
import { wpDraftExecutor, wpUpdateDraftExecutor } from './wordpress'

/**
 * One executor per action kind. Tasks 8 to 13 each add their lines; a kind with no executor answers
 * "This kind of action isn't available yet." on Approve.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- each executor is typed by its own kind
export const ACTION_EXECUTORS: Partial<Record<ActionKind, ActionExecutor<any>>> = {
  gbp_post: gbpPostExecutor,
  gbp_review_reply: gbpReviewReplyExecutor,
  social_post: socialPostExecutor,
  wp_draft: wpDraftExecutor,
  wp_update_draft: wpUpdateDraftExecutor,
  seo_fix: seoFixExecutor,
  drive_save: driveSaveExecutor,
  google_doc: googleDocExecutor,
  gbp_profile_update: gbpProfileExecutor,
}
