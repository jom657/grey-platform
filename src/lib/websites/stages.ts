// The website builder's stages, and the check on what it reports back. Plain code, safe in the browser.
export const WEBSITE_STAGES = ["intake", "brief", "direction", "homepage", "motion", "template", "plan", "bulk", "qa", "launch"] as const;

export type WebsiteStage = (typeof WEBSITE_STAGES)[number] | "complete";

export const STAGE_LABELS: Record<WebsiteStage, string> = {
  intake: "Intake",
  brief: "Brief",
  direction: "Direction",
  homepage: "Homepage",
  motion: "Motion",
  template: "Template",
  plan: "Page plan",
  bulk: "All pages",
  qa: "Quality check",
  launch: "Launch",
  complete: "Complete",
};

export function isWebsiteStage(v: unknown): v is WebsiteStage {
  return v === "complete" || (WEBSITE_STAGES as readonly unknown[]).includes(v);
}

const MAX_URL_LENGTH = 300;

/** A staging link safe to show and click: https, no login in it, not overlong. Null otherwise. */
export function safeStagingUrl(v: unknown): string | null {
  if (typeof v !== "string") return null;
  let u: URL;
  try {
    u = new URL(v);
  } catch {
    return null;
  }
  if (u.protocol !== "https:" || u.username || u.password || u.href.length > MAX_URL_LENGTH) return null;
  return u.href;
}
