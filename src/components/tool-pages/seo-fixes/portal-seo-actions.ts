// The fix panel's calls on the agency portal's SEO Fixes page: the portal actions (tenant-scoped).
// A team ADMIN / MANAGER viewing the portal (host "team") also gets Regenerate, a team action.
import { getPortalSeoFix, markPortalSeoFixDone, reopenPortalSeoFix, skipPortalSeoFix } from "@/actions/portal-tools/seo-fixes";
import { regenerateSeoFix } from "@/actions/seo-fixes";
import type { SeoFixActions } from "@/components/tools/seo-fixes/seo-fix-actions";

export const portalSeoFixActions: SeoFixActions = {
  load: getPortalSeoFix,
  markDone: markPortalSeoFixDone,
  skip: skipPortalSeoFix,
  reopen: reopenPortalSeoFix,
};

export const teamHostSeoFixActions: SeoFixActions = { ...portalSeoFixActions, regenerate: regenerateSeoFix };
