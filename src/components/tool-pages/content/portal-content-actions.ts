// The agency portal's Content actions in the shape the shared Content components take
// (src/components/tools/content/content-actions.ts). Every one is a portal action: it checks the
// session's agency owns the record. Share with client is team-only and left out.
import {
  approvePortalResearch,
  getPortalBlogPost,
  getPortalChooser,
  listPortalKeywordResearch,
  publishPortalBlogPost,
  rejectPortalBlogPost,
  rejectPortalResearch,
  updatePortalBlogDraft,
} from "@/actions/portal-tools/content";
import type { BlogPostActions, ChooserActions, KeywordHistoryActions } from "@/components/tools/content/content-actions";

export const portalBlogPostActions: BlogPostActions = {
  load: getPortalBlogPost,
  save: updatePortalBlogDraft,
  publish: publishPortalBlogPost,
  reject: rejectPortalBlogPost,
};

export const portalChooserActions: ChooserActions = {
  load: getPortalChooser,
  approve: approvePortalResearch,
  reject: rejectPortalResearch,
};

/** One client's earlier keyword lists. */
export function portalKeywordHistoryActions(clientAccountId: string): KeywordHistoryActions {
  return {
    list: () => listPortalKeywordResearch(clientAccountId),
    approve: approvePortalResearch,
    reject: rejectPortalResearch,
  };
}
