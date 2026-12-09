import type { LucideIcon } from "lucide-react";
import type { ToolFeature } from "@/lib/agencies/constants";

/**
 * The tool pages in the portal nav, one per feature. Empty until each page ships (no links to pages
 * that don't exist); the tool-pages plan appends Business Profile, Local Services Ads, Content,
 * SEO Fixes and Map grids.
 */
export const PORTAL_TOOL_PAGES: readonly { feature: ToolFeature; title: string; href: string; icon: LucideIcon }[] = [];
