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

/** Where a build is, for the list and the panel: "Homepage (4 of 10)". */
export function stageLabel(stage: string | null): string {
  if (!isWebsiteStage(stage)) return "No stage yet";
  if (stage === "complete") return STAGE_LABELS.complete;
  return `${STAGE_LABELS[stage]} (${WEBSITE_STAGES.indexOf(stage) + 1} of ${WEBSITE_STAGES.length})`;
}

export type StageStep = { key: string; label: string; state: "done" | "current" | "next" };

/** The ten stages in order, each done, current or still to come. */
export function stageSteps(stage: string | null): StageStep[] {
  const at = stage === "complete" ? WEBSITE_STAGES.length : (WEBSITE_STAGES as readonly (string | null)[]).indexOf(stage);
  return WEBSITE_STAGES.map((key, i) => ({ key, label: STAGE_LABELS[key], state: i < at ? "done" : i === at ? "current" : "next" }));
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
