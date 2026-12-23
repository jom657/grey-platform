// "Link matching accounts" on an agency's Onboarding row (/admin/agencies): for
// every active client with no Search Console site or GA4 property, find the one
// its login can already see, by the client's website (GA4 also by name), and
// offer it. Nothing is linked until the team confirms the list.
//
// Callers authorize; nothing here does. Reads only until applyAccountLinks.
// Business Profile is left out on purpose: its names are too loose to match
// without a person looking (the Data sources picker covers it).
import prisma from "@/lib/prisma";
import { domainsOverlap, matchableDomain } from "@/lib/agency-workspace/match";
import { ClientLoginError, resolveClientLogin, type ResolvedLogin } from "@/lib/platform/client-login";
import { saveDataSourceIds } from "@/lib/platform/data-source-card";
import { createLimiter } from "@/lib/platform/limit";
import { pickerMatch } from "@/lib/platform/picker-match";
import { gaProperties, gscSites } from "@/lib/platform/visible-properties";

export const LINK_SERVICES = ["GOOGLE_GSC", "GOOGLE_GA"] as const;
export type LinkService = (typeof LINK_SERVICES)[number];

export type LinkOption = { id: string; label: string };
/** One client and service with something to link; several options = the team picks one. */
export type LinkProposal = {
  clientId: string;
  clientName: string;
  service: LinkService;
  reason: "website" | "name";
  options: LinkOption[];
};
export type LinkProposals = {
  proposals: LinkProposal[];
  /** Clients left out because another client has the same website (one property can't be split). */
  sharedSite: number;
  /** Clients with no working login to look with. */
  noLogin: number;
  /** Google's own messages for lists that couldn't be read. */
  errors: string[];
};
export type LinkPick = { clientId: string; service: LinkService; id: string };
export type LinkResult = { linked: number; failed: { name: string; error: string }[]; skipped: number };

type Listed = LinkOption & { website?: string | null };
type ClientRow = { id: string; businessName: string; website: string | null; missing: LinkService[] };

/** At most this many Google calls in flight (GA4 reads one stream per property). */
const GOOGLE_CALLS = 5;

function matchesFor(service: LinkService, client: ClientRow, items: Listed[]): { reason: "website" | "name"; options: Listed[] } | null {
  const domain = matchableDomain(client.website);
  const onSite = domain
    ? items.filter((i) => {
        const theirs = matchableDomain(service === "GOOGLE_GSC" ? i.id : i.website);
        return !!theirs && domainsOverlap(domain, theirs);
      })
    : [];
  if (service === "GOOGLE_GSC") {
    // Several entries for one site: the domain property covers the rest.
    const domainProps = onSite.filter((i) => i.id.startsWith("sc-domain:"));
    const options = onSite.length > 1 && domainProps.length === 1 ? domainProps : onSite;
    return options.length ? { reason: "website", options } : null;
  }
  if (onSite.length) return { reason: "website", options: onSite };
  const named = items.filter((i) => pickerMatch(service, i, { website: client.website, businessName: client.businessName }) === "name");
  return named.length ? { reason: "name", options: named } : null;
}

export async function proposeAccountLinks(agencyId: string): Promise<LinkProposals> {
  const rows = await prisma.clientAccount.findMany({
    where: { agencyId, status: "ACTIVE" },
    orderBy: { businessName: "asc" },
    select: {
      id: true,
      businessName: true,
      website: true,
      dataSources: { select: { service: true, ids: { where: { active: true }, select: { id: true }, take: 1 } } },
    },
  });
  const clients: ClientRow[] = rows
    .map((c) => ({
      id: c.id,
      businessName: c.businessName ?? "",
      website: c.website ?? null,
      missing: LINK_SERVICES.filter((s) => !c.dataSources.some((d) => d.service === s && d.ids.length > 0)),
    }))
    .filter((c) => c.missing.length > 0);
  const out: LinkProposals = { proposals: [], sharedSite: 0, noLogin: 0, errors: [] };
  if (clients.length === 0) return out;

  // A website two clients share (a brand's locations) names neither of them.
  const sites = await prisma.clientAccount.findMany({
    where: { status: "ACTIVE", website: { not: null } },
    select: { id: true, website: true },
  });
  const perDomain = new Map<string, Set<string>>();
  for (const s of sites) {
    const d = matchableDomain(s.website);
    if (d) perDomain.set(d, (perDomain.get(d) ?? new Set()).add(s.id));
  }
  const sharesSite = (c: ClientRow) => {
    const d = matchableDomain(c.website);
    return !!d && (perDomain.get(d)?.size ?? 0) > 1;
  };
  const candidates = clients.filter((c) => !sharesSite(c));
  out.sharedSite = clients.length - candidates.length;

  // Each Google login is listed once, however many clients resolve to it.
  const limit = createLimiter(GOOGLE_CALLS);
  const lists = new Map<string, Promise<Listed[] | null>>();
  const errors = new Set<string>();
  const listFor = (service: LinkService, login: ResolvedLogin) => {
    const key = `${service}:${login.credentialKey}`;
    let list = lists.get(key);
    if (!list) {
      list = (service === "GOOGLE_GSC" ? limit(() => gscSites(login)) : gaProperties(login, true, limit)).catch((err) => {
        errors.add(err instanceof Error ? err.message : "Google didn't answer");
        return null;
      });
      lists.set(key, list);
    }
    return list;
  };

  const noLogin = new Set<string>();
  const found: (LinkProposal & { options: Listed[] })[] = [];
  for (const client of candidates) {
    for (const service of client.missing) {
      let login: ResolvedLogin;
      try {
        login = await resolveClientLogin(client.id, service);
      } catch (err) {
        if (!(err instanceof ClientLoginError)) throw err;
        noLogin.add(client.id);
        continue;
      }
      const items = await listFor(service, login);
      const match = items && matchesFor(service, client, items);
      if (match) found.push({ clientId: client.id, clientName: client.businessName, service, ...match });
    }
  }
  out.noLogin = noLogin.size;
  out.errors = [...errors];

  // An id belongs to one client: drop what another client has (active or not),
  // and what matched two clients here.
  const ids = [...new Set(found.flatMap((f) => f.options.map((o) => o.id)))];
  const owned = ids.length
    ? await prisma.clientDataSourceId.findMany({
        where: { service: { in: [...LINK_SERVICES] }, externalId: { in: ids } },
        select: { service: true, externalId: true, dataSource: { select: { clientAccountId: true } } },
      })
    : [];
  const owner = new Map(owned.map((o) => [`${o.service}|${o.externalId}`, o.dataSource.clientAccountId]));
  const wantedBy = new Map<string, Set<string>>();
  for (const f of found) {
    for (const o of f.options) {
      const key = `${f.service}|${o.id}`;
      wantedBy.set(key, (wantedBy.get(key) ?? new Set()).add(f.clientId));
    }
  }
  for (const f of found) {
    const options = f.options
      .filter((o) => {
        const key = `${f.service}|${o.id}`;
        const has = owner.get(key);
        return (!has || has === f.clientId) && wantedBy.get(key)!.size === 1;
      })
      .map((o) => ({ id: o.id, label: o.label }));
    if (options.length) out.proposals.push({ clientId: f.clientId, clientName: f.clientName, service: f.service, reason: f.reason, options });
  }
  return out;
}

/**
 * Link the chosen accounts. Every pick is checked against a fresh match, so a
 * request can only link what the list would offer for this agency right now.
 */
export async function applyAccountLinks(agencyId: string, picks: LinkPick[]): Promise<LinkResult> {
  const { proposals } = await proposeAccountLinks(agencyId);
  const result: LinkResult = { linked: 0, failed: [], skipped: 0 };
  const done = new Set<string>();
  for (const pick of picks) {
    const key = `${pick.clientId}|${pick.service}`;
    const proposal = proposals.find((p) => p.clientId === pick.clientId && p.service === pick.service);
    const option = proposal?.options.find((o) => o.id === pick.id);
    if (!proposal || !option || done.has(key)) {
      result.skipped++;
      continue;
    }
    done.add(key);
    try {
      const saved = await saveDataSourceIds(pick.clientId, pick.service, [option]);
      if (saved.ok) result.linked++;
      else result.failed.push({ name: proposal.clientName, error: saved.error });
    } catch (err) {
      console.error("[link-matching]", pick.clientId, pick.service, err instanceof Error ? err.message : err);
      result.failed.push({ name: proposal.clientName, error: "Couldn't save" });
    }
  }
  return result;
}
