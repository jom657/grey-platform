/**
 * LOCAL posts (Fooch parity phase 1): one neighborhood / town per post, taking
 * turns with the keyword (AUTHORITY) posts. Google treats city-swapped location
 * pages as doorway abuse, so a LOCAL post must rest on real local facts: reviews
 * that mention the area, job photos from it, search queries that name it.
 * Pure helpers only; the Prisma / magnet / Drive loading is in local-context.ts.
 */

import { parseServiceArea, stateFromAddress } from "@/lib/photos/service-area";

export type PostKind = "AUTHORITY" | "LOCAL";

export type AreaFacts = {
  reviews: { id: string; name: string; text: string }[];
  photos: { driveFileId: string; name: string; folder: string }[];
  gscQueries: { query: string; impressions: number; position: number }[];
};

export type LocalFact = { type: "review" | "photo" | "gsc" | "research"; ref?: string; text: string; sourceUrl?: string };

/** `last` = the client's latest non-rejected, non-manual post. */
export function nextPostKind(last: { kind: PostKind } | null): PostKind {
  return last?.kind === "AUTHORITY" ? "LOCAL" : "AUTHORITY";
}

/**
 * Local areas when Blog settings has no list: the client's service area, parsed
 * like Photos does ("Plano, Frisco, McKinney TX" → three "City, ST"), else its
 * plain lines (neighborhood names with no state).
 */
export function defaultLocalAreas(serviceArea: string | null | undefined, address: string | null | undefined): string[] {
  const cities = parseServiceArea(serviceArea, stateFromAddress(address));
  if (cities.length) return cities.map((c) => `${c.city}, ${c.state}`);
  return (serviceArea ?? "")
    .split(/[;|\n]+/)
    .map((s) => s.trim())
    .filter(Boolean);
}

/** "Tampa, FL" → "Tampa". */
export function areaName(area: string): string {
  return area.split(",")[0].trim().replace(/\s+/g, " ");
}

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * Whole-word, case-insensitive. Spaces in the area also match "-" and "_" so
 * slugged file and folder names ("sandpoint-id", "hyde_park") count.
 */
export function mentionsArea(text: string, area: string): boolean {
  const name = areaName(area).toLowerCase();
  if (!name) return false;
  const pattern = name.split(" ").map(escapeRe).join("[\\s_-]+");
  return new RegExp(`(^|[^a-z0-9])${pattern}([^a-z0-9]|$)`).test(text.toLowerCase());
}

export function factsForArea(area: string, src: AreaFacts): AreaFacts {
  return {
    reviews: src.reviews.filter((r) => mentionsArea(r.text, area)),
    photos: src.photos.filter((p) => mentionsArea(`${p.folder} ${p.name}`, area)),
    gscQueries: src.gscQueries.filter((q) => mentionsArea(q.query, area)),
  };
}

export function factCount(f: AreaFacts): number {
  return f.reviews.length + f.photos.length + f.gscQueries.length;
}

/**
 * Areas with at least one fact only. Never used first, then the one used longest
 * ago; ties → more facts, then list order. `usedAt` keys = lowercased area names.
 */
export function pickLocalArea(areas: string[], factsByArea: Map<string, AreaFacts>, usedAt: Map<string, Date>): string | null {
  const candidates = areas
    .map((area, i) => ({
      area,
      i,
      facts: factCount(factsByArea.get(area) ?? { reviews: [], photos: [], gscQueries: [] }),
      used: usedAt.get(areaName(area).toLowerCase())?.getTime() ?? -Infinity,
    }))
    .filter((c) => c.facts > 0);
  candidates.sort((a, b) => a.used - b.used || b.facts - a.facts || a.i - b.i);
  return candidates[0]?.area ?? null;
}

const pairKey = (service: string, area: string) => `${service.toLowerCase()}|${areaName(area).toLowerCase()}`;

/** How often the service's words appear in the area's facts (review text, photo names, queries). */
function serviceMentions(service: string, f: AreaFacts): number {
  const words = service.toLowerCase().split(/\s+/).filter((w) => w.length >= 3);
  if (!words.length) return 0;
  const texts = [...f.reviews.map((r) => r.text), ...f.photos.map((p) => `${p.folder} ${p.name}`), ...f.gscQueries.map((q) => q.query)];
  return texts.filter((t) => words.every((w) => t.toLowerCase().includes(w))).length;
}

/**
 * The service least used in LOCAL posts for this area. Unused first (ties: most
 * mentioned in the facts, then list order); all used → the pair used longest ago.
 * `usedPairs` key = `${service}|${areaName}` lowercased.
 */
export function pickLocalService(
  services: string[],
  area: string,
  facts: AreaFacts,
  usedPairs: Map<string, Date>
): { service: string; reused: boolean } {
  const ranked = services
    .map((service, i) => ({ service, i, used: usedPairs.get(pairKey(service, area))?.getTime(), mentions: serviceMentions(service, facts) }))
    .sort((a, b) => {
      if ((a.used === undefined) !== (b.used === undefined)) return a.used === undefined ? -1 : 1;
      if (a.used !== undefined && b.used !== undefined && a.used !== b.used) return a.used - b.used;
      return b.mentions - a.mentions || a.i - b.i;
    });
  const top = ranked[0];
  return { service: top.service, reused: top.used !== undefined };
}

const FACT_TYPES = ["review", "photo", "gsc", "research"] as const;

/** Checks the writer's local facts against the facts MagnetOS gave it. */
export function validateLocalFacts(
  raw: unknown,
  ctx: { facts: AreaFacts; requireDataFact: boolean }
): { facts: LocalFact[]; problems: string[] } {
  const problems: string[] = [];
  const list = Array.isArray(raw) ? raw : [];
  const known = {
    review: new Set(ctx.facts.reviews.map((r) => r.id)),
    photo: new Set(ctx.facts.photos.map((p) => p.driveFileId)),
    gsc: new Set(ctx.facts.gscQueries.map((q) => q.query.toLowerCase())),
  };
  const facts: LocalFact[] = [];
  list.forEach((item, idx) => {
    const o = (item && typeof item === "object" ? item : {}) as Record<string, unknown>;
    const n = idx + 1;
    const type = String(o.type ?? "") as LocalFact["type"];
    if (!FACT_TYPES.includes(type)) {
      problems.push(`localFacts[${n}]: type must be review, photo, gsc or research`);
      return;
    }
    const text = String(o.text ?? "").trim();
    if (text.length < 10 || text.length > 300) problems.push(`localFacts[${n}]: text must be 10-300 characters`);
    const ref = typeof o.ref === "string" && o.ref.trim() ? o.ref.trim() : undefined;
    const sourceUrl = typeof o.sourceUrl === "string" && o.sourceUrl.trim() ? o.sourceUrl.trim() : undefined;
    if (type === "research") {
      if (!sourceUrl || !/^https:\/\//.test(sourceUrl)) problems.push(`localFacts[${n}]: a research fact needs an https:// sourceUrl`);
    } else {
      const ok = ref && (type === "gsc" ? known.gsc.has(ref.toLowerCase()) : known[type].has(ref));
      if (!ok) problems.push(`localFacts[${n}]: ref "${ref ?? ""}" is not one of local.facts.${type === "gsc" ? "gscQueries" : `${type}s`}`);
    }
    facts.push({ type, text, ...(ref ? { ref } : {}), ...(sourceUrl ? { sourceUrl } : {}) });
  });
  if (facts.length < 2) problems.push("localFacts: send at least 2 local facts");
  if (ctx.requireDataFact && !facts.some((f) => f.type !== "research"))
    problems.push("localFacts: at least one must be a review, photo or gsc fact from local.facts");
  return { facts, problems };
}

/** Markdown appended to the post's reviewer notes (team-only, never published). */
export function localFactsNote(area: string, service: string, facts: LocalFact[]): string {
  const lines = facts.map((f) => {
    const src = f.type === "research" ? ` (${f.sourceUrl})` : f.ref ? ` [${f.type}: ${f.ref}]` : ` [${f.type}]`;
    return `- ${f.text}${src}`;
  });
  return [`**Local post:** ${service} in ${area}`, "**Local facts used:**", ...lines].join("\n");
}

export function normKeyword(k: string): string {
  return k.toLowerCase().replace(/\s+/g, " ").trim();
}
