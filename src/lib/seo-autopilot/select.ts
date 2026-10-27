import type { SeoFixStatus, SeoFixType } from "@prisma/client";
import type { SeoPlugin } from "./page-reader";
import type { PageKind } from "./urls";
import { normalizePageUrl } from "./urls";
import { COOLDOWN_DAYS, SKIP_SUPPRESS_DAYS } from "./constants";

export type Candidate = {
  /** `${type}:${pageUrl}` — the only id the agent may submit drafts for. */
  key: string;
  type: SeoFixType;
  pageUrl: string;
  pageUrlRaw: string;
  query: string | null;
  expectedGain: number;
  gainLabel: string | null;
  evidence: Record<string, unknown>;
  current: Record<string, unknown>;
  plugin: SeoPlugin;
  pageKind: PageKind;
  pageText?: string;
};

export type ExistingFix = {
  pageUrl: string;
  type: SeoFixType;
  status: SeoFixStatus;
  doneAt: Date | null;
  updatedAt: Date;
};

const DAY = 86_400_000;

/** Open fix on this page+type, done within the cooldown, or skipped within the suppression window. */
export function isSuppressed(existing: ExistingFix[], type: SeoFixType, pageUrl: string, now: Date): boolean {
  const key = normalizePageUrl(pageUrl);
  return existing.some((f) => {
    if (f.type !== type || normalizePageUrl(f.pageUrl) !== key) return false;
    if (f.status === "OPEN") return true;
    if (f.status === "DONE") return !!f.doneAt && now.getTime() - f.doneAt.getTime() < COOLDOWN_DAYS * DAY;
    return now.getTime() - f.updatedAt.getTime() < SKIP_SUPPRESS_DAYS * DAY;
  });
}

/** Top `cap` new candidates by expected gain, after dedupe + cooldown/suppression. */
export function selectCandidates(all: Candidate[], existing: ExistingFix[], opts: { cap: number; now: Date }): Candidate[] {
  const best = new Map<string, Candidate>();
  for (const c of all) {
    const pageUrl = normalizePageUrl(c.pageUrl);
    const key = `${c.type}:${pageUrl}`;
    if (isSuppressed(existing, c.type, pageUrl, opts.now)) continue;
    const prev = best.get(key);
    if (!prev || c.expectedGain > prev.expectedGain) best.set(key, { ...c, key, pageUrl });
  }
  return [...best.values()].sort((a, b) => b.expectedGain - a.expectedGain).slice(0, Math.max(0, opts.cap));
}
