/**
 * Plain slate tab icon for pages that must not show the platform: anything an agency or its
 * client opens, when the agency has no logo. Every such page sets `icons` itself, because it
 * would otherwise inherit the platform's from the root layout. `public/favicon.ico` is the same
 * plain square (browsers ask for it on their own), so never put the platform's icon there, and
 * never add `src/app/favicon.ico` or `src/app/icon.*`: Next links those on every page.
 */
export const NEUTRAL_ICON =
  "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 32 32'%3E%3Crect width='32' height='32' rx='7' fill='%23334155'/%3E%3C/svg%3E";
