import type { GbpAutomationConfig } from "@prisma/client";

/** Everything a content provider needs to draft one post for a client. */
export type PostContext = {
  config: GbpAutomationConfig;
  /** The client's brand/business context (ClientAccount.aiContext). */
  businessInfo: string | null;
  /** The client's services, if known. */
  services: string[] | null;
};

/** A drafted (not-yet-published) post. */
export type DraftedPost = {
  body: string;
  /** The angle/topic used, for variety tracking + UI display. */
  angle: string;
  /** An optional CTA the provider suggests; the tick falls back to config defaults. */
  suggestedCta: { type: string; url: string | null } | null;
};

/** A pluggable content strategy. `key` matches the postContentStrategy enum value. */
export interface PostContentProvider {
  readonly key: string;
  generate(ctx: PostContext): Promise<DraftedPost>;
}
