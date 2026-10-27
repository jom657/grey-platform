import type { SeoFixType } from "@prisma/client";
import type { SeoPlugin } from "./page-reader";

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
    case "SCHEMA":
      return [
        "Run Google's Rich Results Test on the page first: your SEO plugin may already add schema.",
        "Copy the JSON-LD block.",
        'Add it to the page inside <script type="application/ld+json"> (WordPress: a Custom HTML block, or your header-scripts plugin for site-wide schema).',
        "Update, then re-run the Rich Results Test.",
      ];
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
