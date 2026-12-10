// In-memory stand-in for prisma / tenantDb(agencyId) over the LSA models, for the LSA tool page tests.
// LSA models are platform-only (keyed by Ads customer id), so only `root` sees them; `scoped(agencyId)`
// (tenantDb) sees the agency's clients and their PortalRunNow rows. `ids` stands in for
// ClientDataSourceId (GOOGLE_ADS): the helpers in @/lib/platform/data-source-ids are mocked over it.
/* eslint-disable @typescript-eslint/no-explicit-any */
import { delegate, matches } from "./fake-gbp-db";

type Row = Record<string, any>;
export type LsaTables = {
  agency: Row[];
  clientAccount: Row[];
  /** { clientAccountId, externalId, linkStatus } */
  ids: Row[];
  lsaAutomationConfig: Row[];
  lsaLead: Row[];
  lsaMessage: Row[];
  portalRunNow: Row[];
};

export function fakeLsaDb(t: LsaTables) {
  const agencyOfClient = (id: string) => t.clientAccount.find((c) => c.id === id)?.agencyId;
  // Client rows carry their agency like `select: { agency: { … } }` would.
  const clients = () => t.clientAccount.map((c) => Object.assign(c, { agency: t.agency.find((a) => a.id === c.agencyId), project: null }));
  const leadOf = (id: string) => t.lsaLead.find((l) => l.id === id);
  const root = {
    agency: delegate(() => t.agency, (r) => t.agency.push(r), () => true),
    clientAccount: delegate(clients, (r) => t.clientAccount.push(r), () => true),
    lsaAutomationConfig: delegate(() => t.lsaAutomationConfig, (r) => t.lsaAutomationConfig.push(r), () => true),
    lsaLead: delegate(() => t.lsaLead, (r) => t.lsaLead.push(r), () => true),
    // A message row can be filtered by its lead (`where: { lead: { … } }`).
    lsaMessage: delegate(
      () => t.lsaMessage.map((m) => ({ ...m, lead: leadOf(m.leadId) })),
      (r) => t.lsaMessage.push(r),
      () => true,
    ),
    portalRunNow: delegate(() => t.portalRunNow, (r) => t.portalRunNow.push(r), () => true),
  };
  const cache = new Map<string, Row>();
  const scoped = (agencyId: string) => {
    if (!cache.has(agencyId)) {
      cache.set(agencyId, {
        clientAccount: delegate(() => clients().filter((c) => c.agencyId === agencyId), (r) => t.clientAccount.push(r), () => true),
        portalRunNow: delegate(
          () => t.portalRunNow.filter((r) => agencyOfClient(r.clientAccountId) === agencyId),
          (r) => t.portalRunNow.push(r),
          (data) => agencyOfClient(data.clientAccountId) === agencyId,
        ),
      });
    }
    return cache.get(agencyId)!;
  };

  const digits = (s: string) => (s ?? "").replace(/\D/g, "");
  /** externalIdRow("GOOGLE_ADS", raw) over `ids`. */
  const externalIdRow = async (_s: string, raw: string) => {
    const d = digits(raw);
    const r = d ? t.ids.find((x) => x.externalId === d) : undefined;
    return r ? { clientAccountId: r.clientAccountId, agencyId: agencyOfClient(r.clientAccountId)!, externalId: r.externalId, linkStatus: r.linkStatus ?? null } : null;
  };
  /** externalIdsByClient("GOOGLE_ADS", where) over `ids`, `where` matched against the client row. */
  const externalIdsByClient = async (_s: string, where: Row = {}) => {
    const out = new Map<string, Row>();
    for (const r of t.ids) {
      const c = clients().find((x) => x.id === r.clientAccountId);
      if (!c || !matches(c, where)) continue;
      const e = out.get(c.id) ?? { clientAccountId: c.id, agencyId: c.agencyId, ids: [], linkStatus: {} };
      e.ids.push(r.externalId);
      e.linkStatus[r.externalId] = r.linkStatus ?? null;
      out.set(c.id, e);
    }
    return [...out.values()];
  };
  return { root, scoped, externalIdRow, externalIdsByClient };
}
/* eslint-enable @typescript-eslint/no-explicit-any */
