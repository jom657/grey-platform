// Pure matcher behind "Add clients" (spec §5.3): groups the Google properties an agency's
// logins can see into businesses, matches them to the agency's clients and says which rows
// are pre-ticked and which properties are already owned. No I/O.
import type { FoundProperty } from "./lister";
import type { ServiceKey } from "./board";

const SERVICES: ServiceKey[] = ["GOOGLE_GBP", "GOOGLE_ADS", "GOOGLE_GA", "GOOGLE_GSC"];
const NAME_SUFFIXES = new Set(["llc", "inc", "pllc", "pc", "ltd", "co"]);

export function normalizeDomain(raw: string | null | undefined): string | null {
  if (!raw) return null;
  let s = raw.trim().toLowerCase();
  s = s.replace(/^sc-domain:/, "").replace(/^[a-z][a-z0-9+.-]*:\/\//, "");
  s = s.split(/[/?#]/)[0].replace(/:\d+$/, "").replace(/^www\./, "").replace(/\.+$/, "");
  return s || null;
}

/** Lower-case, punctuation and spaces removed, trailing legal suffixes (llc|inc|pllc|pc|ltd|co) dropped. */
export function normalizeName(raw: string): string {
  const tokens = raw
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, "")
    .split(/\s+/)
    .filter(Boolean);
  while (tokens.length > 1 && NAME_SUFFIXES.has(tokens[tokens.length - 1])) tokens.pop();
  return tokens.join("");
}

export type Confidence = "website_and_name" | "website" | "name_only" | "new";
type Ref = { id: string; businessName: string };
type Owner = { clientAccountId: string; agencyId: string; businessName: string };

export type MatchRow = {
  key: string; // domain or "name:<normalized>"
  businessName: string;
  properties: Partial<Record<ServiceKey, FoundProperty[]>>; // >1 = offer a picker
  client: Ref | null;
  candidates: Ref[]; // every client that matched (length 1 when unambiguous, 2+ when ambiguous)
  confidence: Confidence;
  ticked: boolean;
  blocked: Partial<Record<ServiceKey, "linked_to_other_client" | "used_by_other_agency">>;
  blockedClientName: Partial<Record<ServiceKey, string>>; // only for same-agency owners
  alreadyLinked: Partial<Record<ServiceKey, string[]>>; // externalIds already owned by the matched client
};

// Hosts many unrelated businesses share (social pages, link pages, builder and listing sites).
// A website on one of these says nothing about the business, so it never groups or matches by
// domain; the property falls to name matching (name_only, unticked). Subdomains count too.
const SHARED_HOSTS = [
  "facebook.com", "instagram.com", "linktr.ee", "google.com", "g.page", "business.site",
  "wixsite.com", "square.site", "yelp.com",
];
function isSharedHost(d: string): boolean {
  return SHARED_HOSTS.some((h) => d === h || d.endsWith(`.${h}`));
}
function matchableDomain(raw: string | null | undefined): string | null {
  const d = normalizeDomain(raw);
  return d && !isSharedHost(d) ? d : null;
}

// GSC rows carry no website; their id is the site (sc-domain:x or a URL prefix), which names the domain.
function domainOf(p: FoundProperty): string | null {
  return matchableDomain(p.website) ?? (p.service === "GOOGLE_GSC" ? matchableDomain(p.externalId) : null);
}

type Group = { key: string; domain: string | null; props: FoundProperty[] };

/** The domain a found property names, or null (shared hosts and domain-less rows). */
export function propertyDomain(p: FoundProperty): string | null {
  return domainOf(p);
}

/**
 * The one rule for what the shared (grey) account may show an agency viewer (spec §5.3). The grey
 * account sees every agency's shared properties, so an agency keeps a grey property only when:
 * - no other agency's client already owns it, and
 * - its domain is the website of one of the agency's own clients (domain-less rows are judged by
 *   name later), and
 * - no other agency had a client with that domain first. A client added later with someone
 *   else's website therefore can't pull that agency's unlinked shared properties across.
 * The agency's own reporting logins are never filtered by this.
 */
export function greyVisibleToAgency(
  p: FoundProperty,
  ctx: {
    agencyId: string;
    owners: Map<string, Owner>;
    /** Own clients' normalised domain → earliest createdAt (null when unknown). */
    ownEarliest: Map<string, Date | null>;
    foreignClaims: Map<string, Date>;
  },
): boolean {
  const owner = ctx.owners.get(`${p.service}:${p.externalId}`);
  if (owner && owner.agencyId !== ctx.agencyId) return false;
  const d = domainOf(p);
  if (d === null) return true;
  if (!ctx.ownEarliest.has(d)) return false;
  const foreign = ctx.foreignClaims.get(d);
  if (!foreign) return true;
  const own = ctx.ownEarliest.get(d);
  return own != null && own < foreign; // a tie or an unknown date fails closed
}

export function matchBusinesses(input: {
  properties: FoundProperty[];
  clients: { id: string; businessName: string; website: string | null; createdAt?: Date }[];
  owners: Map<string, Owner>;
  agencyId: string;
  viewer: "team" | "agency";
  /** Normalised domain → earliest createdAt of another agency's ACTIVE client with that website. */
  foreignClaims?: Map<string, Date>;
}): MatchRow[] {
  const { clients, owners, viewer } = input;

  const clientsByDomain = new Map<string, Ref[]>();
  for (const c of clients) {
    const d = matchableDomain(c.website); // no website: never matches by domain
    if (!d) continue;
    clientsByDomain.set(d, [...(clientsByDomain.get(d) ?? []), { id: c.id, businessName: c.businessName }]);
  }

  // The same property can be seen through several logins: keep one, preferring a non-grey login.
  const ordered = [...input.properties].sort((a, b) => Number(a.via.kind === "grey") - Number(b.via.kind === "grey"));
  const seen = new Set<string>();
  const unique = ordered.filter((p) => {
    const k = `${p.service}:${p.externalId}`;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });

  // Grey visibility (spec §5.3): one rule, greyVisibleToAgency. createAndLink re-validates picks
  // against these rows, so the action enforces the same rule.
  const ownEarliest = new Map<string, Date | null>();
  for (const c of clients) {
    const d = matchableDomain(c.website);
    if (!d) continue;
    const at = c.createdAt ?? null;
    const prev = ownEarliest.get(d);
    if (prev === undefined || (at && (!prev || at < prev))) ownEarliest.set(d, at);
  }
  const visible = unique.filter(
    (p) =>
      viewer !== "agency" ||
      p.via.kind !== "grey" ||
      greyVisibleToAgency(p, { agencyId: input.agencyId, owners, ownEarliest, foreignClaims: input.foreignClaims ?? new Map() }),
  );

  const groups = new Map<string, Group>();
  const withDomain = visible.filter((p) => domainOf(p));
  for (const p of withDomain) {
    const d = domainOf(p)!;
    const g = groups.get(d) ?? { key: d, domain: d, props: [] };
    g.props.push(p);
    groups.set(d, g);
  }

  // No domain (Ads, and any GBP/GA without a website): join a group by name equality, else form a name: group.
  // Non-grey first so a grey no-domain property can only join a group that already survives:
  // for an agency viewer a grey Ads with no equal-name kept group is dropped.
  const noDomain = visible.filter((p) => !domainOf(p)).sort((a, b) => Number(a.via.kind === "grey") - Number(b.via.kind === "grey"));
  const groupNames = (g: Group) => new Set(g.props.map((p) => normalizeName(p.label)).filter(Boolean));
  for (const p of noDomain) {
    const n = normalizeName(p.label);
    // Join only when exactly one group has that name; several means ambiguous, so never guess.
    const matches = n ? [...groups.values()].filter((g) => groupNames(g).has(n)) : [];
    if (matches.length === 1) {
      matches[0].props.push(p);
      continue;
    }
    if (viewer === "agency" && p.via.kind === "grey") continue;
    // A blank name must not collapse unrelated properties into one group: key it by its own id.
    const key = n ? `name:${n}` : `id:${p.service}:${p.externalId}`;
    const g = groups.get(key) ?? { key, domain: null, props: [] };
    g.props.push(p);
    groups.set(key, g);
  }

  return [...groups.values()].map((g) => toRow(g, clients, clientsByDomain, owners, input.agencyId));
}

function toRow(
  g: Group,
  clients: { id: string; businessName: string }[],
  clientsByDomain: Map<string, Ref[]>,
  owners: Map<string, Owner>,
  agencyId: string,
): MatchRow {
  const gbp = g.props.find((p) => p.service === "GOOGLE_GBP");
  const businessName = gbp?.label || g.props[0]?.label || g.domain || "";
  const nameKey = normalizeName(businessName);

  let candidates: Ref[] = [];
  let confidence: Confidence = "new";
  if (g.domain && clientsByDomain.has(g.domain)) {
    candidates = clientsByDomain.get(g.domain)!;
    confidence = candidates.length === 1 && normalizeName(candidates[0].businessName) === nameKey ? "website_and_name" : "website";
  } else if (nameKey) {
    candidates = clients.filter((c) => normalizeName(c.businessName) === nameKey).map((c) => ({ id: c.id, businessName: c.businessName }));
    if (candidates.length) confidence = "name_only";
  }
  const single = candidates.length === 1 ? candidates[0] : null;
  // Doubtful matches are never ticked: only one website candidate, never name_only or new.
  const ticked = single !== null && (confidence === "website_and_name" || confidence === "website");

  const blocked: MatchRow["blocked"] = {};
  const blockedClientName: MatchRow["blockedClientName"] = {};
  const alreadyLinked: MatchRow["alreadyLinked"] = {};
  const properties: MatchRow["properties"] = {};
  for (const service of SERVICES) {
    const list = g.props.filter((p) => p.service === service);
    if (!list.length) continue;
    const free: FoundProperty[] = [];
    const blockedHere: { reason: "linked_to_other_client" | "used_by_other_agency"; name?: string }[] = [];
    for (const p of list) {
      const owner = owners.get(`${service}:${p.externalId}`);
      if (!owner) free.push(p);
      else if (single && owner.clientAccountId === single.id) {
        free.push(p);
        (alreadyLinked[service] ??= []).push(p.externalId);
      } else if (owner.agencyId !== agencyId) blockedHere.push({ reason: "used_by_other_agency" });
      else blockedHere.push({ reason: "linked_to_other_client", name: owner.businessName });
    }
    if (free.length) {
      // Blocked ones can't be chosen: leave them out of the picker when something else is free.
      properties[service] = free;
    } else {
      properties[service] = list;
      blocked[service] = blockedHere[0].reason;
      if (blockedHere[0].name) blockedClientName[service] = blockedHere[0].name;
    }
  }

  return { key: g.key, businessName, properties, client: single, candidates, confidence, ticked, blocked, blockedClientName, alreadyLinked };
}
