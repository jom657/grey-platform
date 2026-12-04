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

// GSC rows carry no website; their id is the site (sc-domain:x or a URL prefix), which names the domain.
function domainOf(p: FoundProperty): string | null {
  return normalizeDomain(p.website) ?? (p.service === "GOOGLE_GSC" ? normalizeDomain(p.externalId) : null);
}

type Group = { key: string; domain: string | null; props: FoundProperty[] };

export function matchBusinesses(input: {
  properties: FoundProperty[];
  clients: { id: string; businessName: string; website: string | null }[];
  owners: Map<string, Owner>;
  agencyId: string;
  viewer: "team" | "agency";
}): MatchRow[] {
  const { clients, owners, viewer } = input;

  const clientsByDomain = new Map<string, Ref[]>();
  for (const c of clients) {
    const d = normalizeDomain(c.website); // no website: never matches by domain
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

  // Grey visibility: the grey account sees every agency's shared properties, so an agency viewer
  // keeps a grey property only when its domain is one of its own clients' domains.
  const visible = unique.filter((p) => {
    if (viewer !== "agency" || p.via.kind !== "grey") return true;
    const d = domainOf(p);
    return d === null || clientsByDomain.has(d); // domain-less grey rows are judged by name below
  });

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
    const target = n ? [...groups.values()].find((g) => groupNames(g).has(n)) : undefined;
    if (target) {
      target.props.push(p);
      continue;
    }
    if (viewer === "agency" && p.via.kind === "grey") continue;
    const key = `name:${n}`;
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
