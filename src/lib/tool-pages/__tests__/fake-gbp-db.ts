// In-memory stand-in for prisma / tenantDb(agencyId) over the GBP models, for the tool page tests.
// `scoped(agencyId)` sees only rows whose client belongs to that agency (as tenantDb does), and refuses
// creates that point at another agency's client. Supports the small `where` subset the code uses.
/* eslint-disable @typescript-eslint/no-explicit-any */
type Row = Record<string, any>;
export type FakeTables = {
  clientAccount: Row[];
  gbpPost: Row[];
  gbpReviewRecord: Row[];
  gbpAutomationConfig: Row[];
  portalRunNow: Row[];
  agency: Row[];
};

const OPS = new Set(["in", "gt", "gte", "lt", "lte", "not", "has"]);

function isPlain(v: unknown): v is Row {
  return !!v && typeof v === "object" && !Array.isArray(v) && !(v instanceof Date);
}

function cmp(a: any, b: any): number {
  const x = a instanceof Date ? a.getTime() : a;
  const y = b instanceof Date ? b.getTime() : b;
  return x < y ? -1 : x > y ? 1 : 0;
}

export function matches(rec: Row | undefined, where: Row | undefined): boolean {
  if (!where) return true;
  if (!rec) return false;
  for (const [k, cond] of Object.entries(where)) {
    if (k === "AND") {
      if (!(cond as Row[]).every((c) => matches(rec, c))) return false;
      continue;
    }
    const v = rec[k];
    if (isPlain(cond) && Object.keys(cond).some((o) => OPS.has(o))) {
      for (const [op, arg] of Object.entries(cond)) {
        if (op === "in" && !(arg as unknown[]).includes(v)) return false;
        if (op === "gt" && !(v != null && cmp(v, arg) > 0)) return false;
        if (op === "gte" && !(v != null && cmp(v, arg) >= 0)) return false;
        if (op === "lt" && !(v != null && cmp(v, arg) < 0)) return false;
        if (op === "lte" && !(v != null && cmp(v, arg) <= 0)) return false;
        if (op === "not" && (arg === null ? v == null : v === arg)) return false;
        if (op === "has" && !(Array.isArray(v) && v.includes(arg))) return false;
      }
    } else if (isPlain(cond)) {
      if (!matches(v, cond)) return false;
    } else if (v !== cond && !(cond === null && v === undefined)) {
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

export function delegate(all: () => Row[], push: (r: Row) => void, canParent: (data: Row) => boolean) {
  const find = (args: Row = {}) => {
    let rows = order(all().filter((r) => matches(r, args.where)), args.orderBy);
    if (args.skip) rows = rows.slice(args.skip);
    if (args.take) rows = rows.slice(0, args.take);
    return rows;
  };
  return {
    findMany: jest.fn(async (args?: Row) => find(args)),
    findFirst: jest.fn(async (args?: Row) => find(args)[0] ?? null),
    findUnique: jest.fn(async (args?: Row) => find(args)[0] ?? null),
    count: jest.fn(async (args?: Row) => find(args).length),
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
        if (args._min) {
          out._min = {};
          for (const f of Object.keys(args._min)) {
            out._min[f] = rs.map((r) => r[f]).filter((x) => x != null).sort(cmp)[0] ?? null;
          }
        }
        if (args._max) {
          out._max = {};
          for (const f of Object.keys(args._max)) {
            out._max[f] = rs.map((r) => r[f]).filter((x) => x != null).sort(cmp).pop() ?? null;
          }
        }
        return out;
      });
    }),
    create: jest.fn(async ({ data }: Row) => {
      if (!canParent(data)) throw new Error("Tenant parent refused");
      const row = { id: `new-${all().length + 1}`, createdAt: new Date(), updatedAt: new Date(), ...data };
      push(row);
      return row;
    }),
    update: jest.fn(async ({ where, data }: Row) => {
      const row = all().find((r) => matches(r, where));
      if (!row) throw new Error("Record to update not found");
      Object.assign(row, data);
      return row;
    }),
    upsert: jest.fn(async ({ where, create, update }: Row) => {
      const row = all().find((r) => matches(r, where));
      if (row) return Object.assign(row, update);
      if (!canParent(create)) throw new Error("Tenant parent refused");
      const created = { id: `new-${all().length + 1}`, createdAt: new Date(), updatedAt: new Date(), ...create };
      push(created);
      return created;
    }),
    updateMany: jest.fn(async ({ where, data }: Row) => {
      const rows = all().filter((r) => matches(r, where));
      for (const r of rows) Object.assign(r, data);
      return { count: rows.length };
    }),
    updateManyAndReturn: jest.fn(async ({ where, data }: Row) => {
      const rows = all().filter((r) => matches(r, where));
      for (const r of rows) Object.assign(r, data);
      return rows.map((r) => ({ ...r }));
    }),
  };
}

export function fakeGbpDb(t: FakeTables) {
  const agencyOfClient = (id: string) => t.clientAccount.find((c) => c.id === id)?.agencyId;
  const build = (agencyId: string | null) => {
    const visible = (r: Row, model: keyof FakeTables) => {
      if (agencyId === null) return true;
      if (model === "clientAccount") return r.agencyId === agencyId;
      if (model === "agency") return false;
      return agencyOfClient(r.clientAccountId) === agencyId;
    };
    const d = (model: keyof FakeTables) =>
      delegate(
        () => t[model].filter((r) => visible(r, model)),
        (r) => t[model].push(r),
        (data) => agencyId === null || agencyOfClient(data.clientAccountId) === agencyId,
      );
    return {
      clientAccount: d("clientAccount"),
      gbpPost: d("gbpPost"),
      gbpReviewRecord: d("gbpReviewRecord"),
      gbpAutomationConfig: d("gbpAutomationConfig"),
      portalRunNow: d("portalRunNow"),
      agency: d("agency"),
    };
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
