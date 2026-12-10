// The calls the Content review components make, so the same components serve Tools → Content (the
// team actions below) and the agency portal's Content page (src/components/tool-pages/content). Same
// pattern as MapGridActions / LsaLeadActions.
import type { SocialChannel } from "@prisma/client";
import type { BlogDesign } from "@/lib/blog/template/brand";
import { getBlogPost, publishBlogPostTo, rejectBlogPost, shareBlogPostWithClient, updateBlogDraft } from "@/actions/blog";
import { getChooser } from "@/actions/blog-content";
import { approveKeywordResearch, listKeywordResearch, rejectKeywordResearch } from "@/actions/blog-research";

export type BlogPostView = NonNullable<Awaited<ReturnType<typeof getBlogPost>>> & {
  /** The featured image's URL when it isn't the team Drive thumbnail (the portal media route). */
  featuredSrc?: string;
};
export type ChooserView = NonNullable<Awaited<ReturnType<typeof getChooser>>>;
export type KeywordRunView = Awaited<ReturnType<typeof listKeywordResearch>>[number];

/** Where the component runs: "team" shows team-only parts (reviewer notes, video, Drive retry, downloads, share). */
export type ContentHost = "team" | "portal";

type Done = { ok: boolean; error?: string; status?: string };
type Targets = { wordpress: boolean; channels: SocialChannel[]; drive: boolean };

export type BlogPostActions = {
  load: (id: string) => Promise<BlogPostView | null>;
  save: (id: string, patch: { title?: string; metaDescription?: string; social?: Partial<Record<SocialChannel, string>> }) => Promise<Done>;
  publish: (id: string, targets: Targets) => Promise<Done>;
  reject: (id: string, note: string) => Promise<Done>;
  /** Share the draft with the client (team only). */
  share?: (id: string) => Promise<Done>;
};

export type ResearchActions = {
  approve: (researchId: string, keywords: string[]) => Promise<{ ok: true; message: string } | { ok: false; error: string }>;
  reject: (researchId: string, note: string) => Promise<{ ok: true } | { ok: false; error: string }>;
};

export type ChooserActions = ResearchActions & { load: (researchId: string) => Promise<ChooserView | null> };

export type KeywordHistoryActions = ResearchActions & { list: () => Promise<KeywordRunView[]> };

/** The portal sheet's settings: the WordPress password is a boolean only. */
export type PortalBlogSettings = {
  cadence: string;
  nextDueAt: string | null;
  autoPublish: boolean;
  approveTopicsFirst: boolean;
  deliverToDrive: boolean;
  wpSiteUrl: string | null;
  wpUsername: string | null;
  hasWpPassword: boolean;
  wpCategoryId: number | null;
  youtubeChannel: string | null;
  location: string | null;
  localAreas: string[];
  channels: SocialChannel[];
  design: BlogDesign | null;
  designFallback: BlogDesign;
  /** On Blog & Social (gets posts on its schedule). */
  scheduled: boolean;
  topics: { id: string; topic: string; keyword: string | null; notes: string | null; position: number }[];
  parked: { id: string; topic: string; keyword: string | null; notes: string | null; position: number }[];
};

export const teamBlogPostActions: BlogPostActions = {
  load: getBlogPost,
  save: updateBlogDraft,
  publish: publishBlogPostTo,
  reject: rejectBlogPost,
  share: shareBlogPostWithClient,
};

export const teamChooserActions: ChooserActions = {
  load: getChooser,
  approve: approveKeywordResearch,
  reject: rejectKeywordResearch,
};

/** Keyword history for Tools → Content (optionally one client), decided lists only. */
export function teamKeywordHistoryActions(clientAccountId?: string): KeywordHistoryActions {
  return {
    list: async () => (await listKeywordResearch(clientAccountId)).filter((r) => r.status !== "PENDING_APPROVAL"),
    approve: approveKeywordResearch,
    reject: rejectKeywordResearch,
  };
}
