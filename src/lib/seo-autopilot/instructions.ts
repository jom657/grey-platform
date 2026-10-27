import type { SeoFixType } from "@prisma/client";
import type { SeoPlugin } from "./page-reader";

/**
 * The label shown next to a fix. Built from the evidence at read time so older rows get it too.
 * Only title/meta is a monthly click estimate; schema shows the page's reach, decay the 3-month loss.
 */
export function gainLabelFor(type: SeoFixType, stored: string | null, evidence: Record<string, unknown>): string | null {
  if (type === "SCHEMA") {
    const n = Number(evidence.impressions90d);
    return Number.isFinite(n) && n > 0 ? `${n.toLocaleString("en-US")} impressions (90 days)` : "Structured data";
  }
  if (type === "REFRESH" || type === "CHECK_INDEXING") {
    const lost = Number(evidence.clicksPrior) - Number(evidence.clicksNow);
    return Number.isFinite(lost) ? `${lost} clicks lost (3 mo)` : stored;
  }
  return stored;
}

/** Step-by-step "how to apply" copy for the fix panel. Client-safe (no imports with side effects). */
export function howToApply(type: SeoFixType, plugin: SeoPlugin): string[] {
  switch (type) {
    case "TITLE_META":
      if (plugin === "yoast")
        return [
          "Open the page in WordPress (Pages → Edit).",
          "Scroll to the Yoast SEO box below the editor.",
          "Paste the new SEO title and meta description.",
          "Click Update.",
        ];
      if (plugin === "rankmath")
        return [
          "Open the page in WordPress (Pages → Edit).",
          "Open the Rank Math panel (top right) → Edit Snippet.",
          "Paste the new SEO title and meta description.",
          "Click Update.",
        ];
      return [
        "Open the page in your site editor.",
        "Find the page's SEO / meta settings.",
        "Paste the new title and meta description.",
        "Save and publish.",
      ];
    // The Rich Results Test only reports Google's rich-result types (it skips Service),
    // so the check is the Schema Markup Validator, which reads every type.
    case "SCHEMA": {
      const check = "Check the page in the Schema Markup Validator first: your SEO plugin or theme may already add some of this.";
      const verify = "Update, then re-check the page in the Schema Markup Validator.";
      if (plugin === "rankmath")
        return [
          check,
          "Click Copy JSON (Rank Math wants it without the script tag).",
          "Edit the page → Rank Math panel → Schema tab → Schema Generator → Custom Schema, paste it and save. (Custom Schema needs Rank Math PRO; on the free version add a Custom HTML block with Copy with script tag instead.)",
          verify,
        ];
      if (plugin === "yoast")
        return [
          check,
          "Click Copy with script tag.",
          "Edit the page and add a Custom HTML block at the bottom, then paste it there (Yoast has no custom schema box).",
          verify,
        ];
      return [
        check,
        "Click Copy with script tag.",
        "Paste it into the page: a Custom HTML block, or your site's header-scripts setting for site-wide schema.",
        verify,
      ];
    }
    case "REFRESH":
      return [
        "Download the refresh (Word / Markdown / HTML).",
        "Edit the page and replace or add the sections listed.",
        "Apply the date advice.",
        "Update the page.",
      ];
    case "CHECK_INDEXING":
      return [
        "Open the page in a browser and confirm it loads.",
        "Check the page isn't set to noindex (SEO plugin → Advanced).",
        "Check the canonical points to this page.",
        "Request indexing in Google Search Console → URL Inspection.",
      ];
  }
}
