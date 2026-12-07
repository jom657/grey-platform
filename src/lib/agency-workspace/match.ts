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
/** The normalised domain, or null when missing or on a shared host (never matched by domain). */
export function matchableDomain(raw: string | null | undefined): string | null {
  const d = normalizeDomain(raw);
  return d && !isSharedHost(d) ? d : null;
}

// GSC rows carry no website; their id is the site (sc-domain:x or a URL prefix), which names the domain.
function domainOf(p: FoundProperty): string | null {
  return matchableDomain(p.website) ?? (p.service === "GOOGLE_GSC" ? matchableDomain(p.externalId) : null);
}

type Group = { key: string; domain: string | null; props: FoundProperty[] };

/**
 * Two normalised domains overlap when they are equal or one is a subdomain of the other
 * (acme.com ~ order.acme.com, never notacme.com). There is no public-suffix library in the repo,
 * so this compares labels rather than registrable domains.
 */
export function domainsOverlap(a: string, b: string): boolean {
  return a === b || a.endsWith(`.${b}`) || b.endsWith(`.${a}`);
}

// Common multi-part public suffixes: never searched for on their own (they would match every site under them).
const MULTI_PART_SUFFIXES = new Set([
  "co.uk", "org.uk", "me.uk", "ltd.uk", "plc.uk", "com.au", "net.au", "org.au", "co.nz", "org.nz",
  "co.za", "com.br", "com.mx", "co.in", "co.jp", "com.sg", "com.hk",
]);

/**
 * The search terms that find every website overlapping `domain`: the domain itself (catches its
 * subdomains by substring) and each parent with at least two labels (catches an apex client),
 * skipping bare public suffixes. Callers filter the hits with domainsOverlap.
 */
export function overlapSearchTerms(domain: string): string[] {
  const labels = domain.split(".");
  const terms: string[] = [];
  for (let i = 0; i <= labels.length - 2; i++) {
    const t = labels.slice(i).join(".");
    if (i > 0 && MULTI_PART_SUFFIXES.has(t)) break;
    terms.push(t);
  }
  return terms;
}

/** The domain a found property names, or null (shared hosts and domain-less rows). */
export function propertyDomain(p: FoundProperty): string | null {
  return domainOf(p);
}

/**
 * The one rule for what the shared (grey) account may show an agency viewer (spec §5.3). The grey
 * account sees every agency's shared properties, so an agency keeps a grey property only when:
 * - no other agency's client already owns it, and
 * - its domain is the website of one of the agency's own clients, and
 * - no other agency has a client (in any status) on an overlapping domain (`domainsOverlap`: equal,
 *   or one a subdomain of the other). No first-come: when two agencies both have a client on
 *   overlapping domains, neither sees the shared properties for them.
 * A grey property with no domain (Ads, a GBP or GA without a website) is judged by the row it would
 * join (`joinRow`): it passes only when that row has a domain, the row holds a grey property on that
 * domain, and the domain passes this rule. Never by name alone, never onto a row made only of the
 * agency's own reporting-login properties. The agency's own reporting logins are never filtered.
 * matchBusinesses uses it, and createAndLink re-validates picks against the rows it builds.
 */
export function greyVisibleToAgency(
  p: FoundProperty,
  ctx: {
    agencyId: string;
    owners: Map<string, Owner>;
    /** The agency's own (ACTIVE) clients' normalised domains. */
    ownDomains: Set<string>;
    /** Normalised website domains of other agencies' clients (any status) that may overlap. */
    foreignClaims: Set<string>;
  },
  joinRow?: { domain: string | null; props: FoundProperty[] },
): boolean {
  const owner = ctx.owners.get(`${p.service}:${p.externalId}`);
  if (owner && owner.agencyId !== ctx.agencyId) return false;
  // Own side stays an exact match (never widens what the agency sees); the foreign side overlaps.
  const domainOk = (d: string) => ctx.ownDomains.has(d) && ![...ctx.foreignClaims].some((f) => domainsOverlap(f, d));
  const d = domainOf(p);
  if (d !== null) return domainOk(d);
  if (!joinRow?.domain) return false;
  const rowDomain = joinRow.domain;
  return joinRow.props.some((q) => q.via.kind === "grey" && domainOf(q) === rowDomain) && domainOk(rowDomain);
}

export function matchBusinesses(input: {
  properties: FoundProperty[];
  clients: { id: string; businessName: string; website: string | null }[];
  owners: Map<string, Owner>;
  agencyId: string;
  viewer: "team" | "agency";
  /** Normalised website domains of other agencies' clients in any status (agency viewer only); compared with domainsOverlap. */
  foreignClaims?: Set<string>;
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
  // against these rows, so the action enforces the same rule. Domain-less grey properties are
  // judged when they try to join a row, below.
  const greyCtx = {
    agencyId: input.agencyId,
    owners,
    ownDomains: new Set([...clientsByDomain.keys()]),
    foreignClaims: input.foreignClaims ?? new Set<string>(),
  };
  const judgeGrey = viewer === "agency";
  const visible = unique.filter((p) => !judgeGrey || p.via.kind !== "grey" || !domainOf(p) || greyVisibleToAgency(p, greyCtx));

  const groups = new Map<string, Group>();
  const withDomain = visible.filter((p) => domainOf(p));
  for (const p of withDomain) {
    const d = domainOf(p)!;
    const g = groups.get(d) ?? { key: d, domain: d, props: [] };
    g.props.push(p);
    groups.set(d, g);
  }

  // No domain (Ads, and any GBP/GA without a website): join a group by name equality, else form a name: group.
  // Non-grey first. For an agency viewer a grey no-domain property joins only a domain row that
  // greyVisibleToAgency accepts; otherwise it is dropped (never its own name: row).
  const noDomain = visible.filter((p) => !domainOf(p)).sort((a, b) => Number(a.via.kind === "grey") - Number(b.via.kind === "grey"));
  const groupNames = (g: Group) => new Set(g.props.map((p) => normalizeName(p.label)).filter(Boolean));
  for (const p of noDomain) {
    const n = normalizeName(p.label);
    // Join only when exactly one group has that name; several means ambiguous, so never guess.
    const matches = n ? [...groups.values()].filter((g) => groupNames(g).has(n)) : [];
    const grey = judgeGrey && p.via.kind === "grey";
    if (matches.length === 1 && (!grey || greyVisibleToAgency(p, greyCtx, matches[0]))) {
      matches[0].props.push(p);
      continue;
    }
    if (grey) continue;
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
