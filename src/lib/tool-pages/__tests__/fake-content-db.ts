// In-memory stand-in for prisma / tenantDb(agencyId) over the Content models, for the Content tool page
// tests. `scoped(agencyId)` sees only rows whose client belongs to that agency (as tenantDb does) and
// refuses creates that point at another agency's client. Relations used in `where` / `include`
// (clientAccount, automation, socialPosts, agency) are non-enumerable getters on the rows, so they
// filter like Prisma's relation filters and never show up in a JSON payload unless the code copies them.
/* eslint-disable @typescript-eslint/no-explicit-any */
type Row = Record<string, any>;
export type ContentTables = {
  agency: Row[];
  clientAccount: Row[];
  automation: Row[];
  automationClient: Row[];
  blogAutomationConfig: Row[];
  blogTopic: Row[];
  blogPost: Row[];
  socialPost: Row[];
  /** Agent / portal social posts (W3 Task 9); an empty list when a test leaves it out. */
  clientSocialPost?: Row[];
  blogKeywordResearch: Row[];
  blogContentRun: Row[];
  portalRunNow: Row[];
};
type Tables = Record<string, Row[]>;

const OPS = new Set(["in", "notIn", "gt", "gte", "lt", "lte", "not", "has", "none", "some"]);
const isPlain = (v: unknown): v is Row => !!v && typeof v === "object" && !Array.isArray(v) && !(v instanceof Date);
const cmp = (a: any, b: any) => {
  const x = a instanceof Date ? a.getTime() : a;
  const y = b instanceof Date ? b.getTime() : b;
  return x < y ? -1 : x > y ? 1 : 0;
};

function matches(rec: Row | undefined, where: Row | undefined): boolean {
  if (!where) return true;
  if (!rec) return false;
  for (const [k, cond] of Object.entries(where)) {
    if (k === "AND") {
      if (!(cond as Row[]).every((c) => matches(rec, c))) return false;
      continue;
    }
    if (k === "OR") {
      if (!(cond as Row[]).some((c) => matches(rec, c))) return false;
      continue;
    }
    const v = rec[k];
    if (isPlain(cond) && Object.keys(cond).some((o) => OPS.has(o))) {
      for (const [op, arg] of Object.entries(cond)) {
        if (op === "in" && !(arg as unknown[]).includes(v)) return false;
        if (op === "notIn" && (arg as unknown[]).includes(v)) return false;
        if (op === "gt" && !(v != null && cmp(v, arg) > 0)) return false;
        if (op === "gte" && !(v != null && cmp(v, arg) >= 0)) return false;
        if (op === "lt" && !(v != null && cmp(v, arg) < 0)) return false;
        if (op === "lte" && !(v != null && cmp(v, arg) <= 0)) return false;
        if (op === "not" && (arg === null ? v == null : v === arg)) return false;
        if (op === "has" && !(Array.isArray(v) && v.includes(arg))) return false;
        if (op === "none" && (v as Row[]).some((r) => matches(r, arg as Row))) return false;
        if (op === "some" && !(v as Row[]).some((r) => matches(r, arg as Row))) return false;
      }
    } else if (isPlain(cond)) {
      if (!matches(v, cond)) return false;
    } else if (cond === null ? v != null : v !== cond) {
      // A field never set reads as null, as in Postgres.
      return false;
    }
  }
  return true;
}

function order(rows: Row[], orderBy: Row | Row[] | undefined): Row[] {
  if (!orderBy) return rows;
  const keys = (Array.isArray(orderBy) ? orderBy : [orderBy]).flatMap((o) => Object.entries(o));
  return [...rows].sort((a, b) => {
    for (const [k, dir] of keys) {
      const c = cmp(a[k] ?? -Infinity, b[k] ?? -Infinity);
      if (c) return dir === "desc" ? -c : c;
    }
    return 0;
  });
}

/** The Content tables' fake (see fakeToolDb). */
export function fakeContentDb(t: ContentTables) {
  if (!t.clientSocialPost) t.clientSocialPost = [];
  return fakeToolDb(t);
}

/**
 * The same fake over any tool's tables. `agency` and `automation` are platform tables (only the root
 * sees them); every other row belongs to the agency of its client (`clientAccountId`), a social post to
 * its blog post's and a data source id to its data source's.
 */
export function fakeToolDb<T extends Tables>(t: T) {
  type Model = keyof T & string;
  const client = (id: string) => t.clientAccount.find((c) => c.id === id);
  const agencyOfClient = (id: string) => client(id)?.agencyId;
  const getter = (row: Row, name: string, get: () => unknown) =>
    Object.defineProperty(row, name, { get, enumerable: false, configurable: true });
  /** Gives a row its relations (idempotent). */
  const link = (model: Model, row: Row): Row => {
    if (row.clientAccountId !== undefined && model !== "clientAccount") getter(row, "clientAccount", () => client(row.clientAccountId));
    if (model === "clientAccount") getter(row, "agency", () => t.agency.find((a) => a.id === row.agencyId));
    if (model === "automationClient") getter(row, "automation", () => t.automation.find((a) => a.id === row.automationId));
    if (model === "blogPost") getter(row, "socialPosts", () => (t.socialPost ?? []).filter((s) => s.blogPostId === row.id));
    if (model === "clientAccount" && t.clientDataSource) {
      getter(row, "dataSources", () => t.clientDataSource.filter((d) => d.clientAccountId === row.id));
    }
    if (model === "clientDataSource") getter(row, "ids", () => (t.clientDataSourceId ?? []).filter((i) => i.dataSourceId === row.id));
    return row;
  };
  for (const m of Object.keys(t) as Model[]) for (const r of t[m]) link(m, r);

  const ownerAgency = (model: Model, r: Row): string | undefined => {
    if (model === "clientAccount") return r.agencyId;
    if (model === "mapGridRun") return agencyOfClient(t.mapGrid?.find((g) => g.id === r.gridId)?.clientAccountId);
    if (model === "socialPost") return agencyOfClient(t.blogPost.find((p) => p.id === r.blogPostId)?.clientAccountId);
    if (model === "clientDataSourceId") return agencyOfClient(t.clientDataSource.find((d) => d.id === r.dataSourceId)?.clientAccountId);
    return agencyOfClient(r.clientAccountId);
  };

  const build = (agencyId: string | null) => {
    const d = (model: Model) => {
      const all = () => t[model].filter((r) => agencyId === null || (model !== "agency" && model !== "automation" && ownerAgency(model, r) === agencyId) || (model === "automation" && agencyId === null));
      const find = (args: Row = {}) => {
        let rows = order(all().filter((r) => matches(r, args.where)), args.orderBy);
        if (args.distinct) {
          const seen = new Set<string>();
          rows = rows.filter((r) => {
            const key = (args.distinct as string[]).map((k) => r[k]).join("|");
            if (seen.has(key)) return false;
            seen.add(key);
            return true;
          });
        }
        if (args.skip) rows = rows.slice(args.skip);
        if (args.take) rows = rows.slice(0, args.take);
        return rows;
      };
      const canParent = (data: Row) =>
        agencyId === null || (model === "socialPost" ? true : agencyOfClient(data.clientAccountId) === agencyId);
      const make = (data: Row) => {
        if (!canParent(data)) throw new Error("Tenant parent refused");
        const row = link(model, { id: `new-${model}-${t[model].length + 1}`, createdAt: new Date(), updatedAt: new Date(), ...data });
        (t[model] as Row[]).push(row);
        return row;
      };
      return {
        findMany: jest.fn(async (args?: Row) => find(args)),
        findFirst: jest.fn(async (args?: Row) => find(args)[0] ?? null),
        findUnique: jest.fn(async (args?: Row) => find(args)[0] ?? null),
        count: jest.fn(async (args?: Row) => find(args).length),
        aggregate: jest.fn(async (args: Row) => {
          const rows = find({ where: args.where });
          const out: Row = {};
          if (args._max) {
            out._max = {};
            for (const f of Object.keys(args._max)) out._max[f] = rows.map((r) => r[f]).filter((x) => x != null).sort(cmp).pop() ?? null;
          }
          return out;
        }),
        groupBy: jest.fn(async (args: Row) => {
          const groups = new Map<string, Row[]>();
          for (const r of find({ where: args.where })) {
            const key = args.by.map((b: string) => r[b]).join("|");
            groups.set(key, [...(groups.get(key) ?? []), r]);
          }
          return [...groups.values()].map((rs) => {
            const out: Row = {};
            for (const b of args.by) out[b] = rs[0][b];
            if (args._count) out._count = { _all: rs.length };
            if (args._max) {
              out._max = {};
              for (const f of Object.keys(args._max)) out._max[f] = rs.map((r) => r[f]).filter((x) => x != null).sort(cmp).pop() ?? null;
            }
            return out;
          });
        }),
        create: jest.fn(async ({ data }: Row) => make(data)),
        update: jest.fn(async ({ where, data }: Row) => {
          const row = all().find((r) => matches(r, where));
          if (!row) throw new Error("Record to update not found");
          return Object.assign(row, data);
        }),
        updateMany: jest.fn(async ({ where, data }: Row) => {
          const rows = all().filter((r) => matches(r, where));
          for (const r of rows) Object.assign(r, data);
          return { count: rows.length };
        }),
        upsert: jest.fn(async ({ where, create, update }: Row) => {
          const flat = where.automationId_clientAccountId ?? where;
          const row = all().find((r) => matches(r, flat));
          return row ? Object.assign(row, update) : make(create);
        }),
        deleteMany: jest.fn(async ({ where }: Row) => {
          const gone = all().filter((r) => matches(r, where));
          (t as Tables)[model] = t[model].filter((r) => !gone.includes(r));
          return { count: gone.length };
        }),
      };
    };
    const models = Object.fromEntries((Object.keys(t) as Model[]).map((m) => [m, d(m)])) as Record<Model, ReturnType<typeof d>>;
    return { ...models, $transaction: jest.fn(async (ops: unknown[]) => Promise.all(ops)) };
  };
  const cache = new Map<string, ReturnType<typeof build>>();
  return {
    /** Like prisma: sees everything. */
    root: build(null),
    /** Like tenantDb(agencyId): the same handle per agency, so its calls can be inspected. */
    scoped: (agencyId: string) => {
      if (!cache.has(agencyId)) cache.set(agencyId, build(agencyId));
      return cache.get(agencyId)!;
    },
  };
}
/* eslint-enable @typescript-eslint/no-explicit-any */
