import { Grid3x3, Megaphone, Newspaper, Star, Wrench, type LucideIcon } from "lucide-react";
import type { ToolFeature } from "@/lib/agencies/constants";

/**
 * The tool pages in the portal nav, one per feature (no links to pages that don't exist yet); the
 * tool-pages plan appends Local Services Ads, Content, SEO Fixes and Map grids as each page ships.
 */
export const PORTAL_TOOL_PAGES: readonly { feature: ToolFeature; title: string; href: string; icon: LucideIcon }[] = [
  { feature: "tool:gbp", title: "Business Profile", href: "/portal/tools/gbp", icon: Star },
  { feature: "tool:lsa", title: "Local Services Ads", href: "/portal/tools/lsa", icon: Megaphone },
  { feature: "tool:content", title: "Content", href: "/portal/tools/content", icon: Newspaper },
  { feature: "tool:seo-fixes", title: "SEO Fixes", href: "/portal/tools/seo-fixes", icon: Wrench },
  { feature: "tool:map-grids", title: "Map grids", href: "/portal/tools/map-grids", icon: Grid3x3 },
];
