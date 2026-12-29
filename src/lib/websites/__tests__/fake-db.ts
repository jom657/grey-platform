// A small in-memory prisma for the Websites tests. Reads return only what `select` names (all columns
// without one), relations are looked up, and a filter it doesn't know throws instead of being ignored.
// `websiteBuild.update` inside a transaction holds that row until the transaction ends, like PostgreSQL.
type Row = Record<string, unknown>;
type Args = { where?: Row; select?: Row; include?: Row; orderBy?: unknown; take?: number; data?: Row | Row[] };

const MODELS = ["user", "agency", "clientAccount", "websiteBuild", "websiteMessage", "websiteFile", "notification", "aiUsageEvent", "agentUsage"] as const;
type Model = (typeof MODELS)[number];

/** relation name -> the model it leads to and the column that holds its id */
const RELATIONS: Partial<Record<Model, Record<string, [Model, string]>>> = {
  clientAccount: { agency: ["agency", "agencyId"] },
  websiteBuild: { agency: ["agency", "agencyId"], clientAccount: ["clientAccount", "clientAccountId"] },
  websiteMessage: { build: ["websiteBuild", "buildId"] },
};
const DEFAULTS: Partial<Record<Model, Row>> = {
  websiteBuild: { stage: null, stagingUrl: null, sessionId: null },
  websiteMessage: {
    content: "", toolEvents: [], status: null, startedAt: null, finishedAt: null, error: null, createdById: null,
    inputTokens: null, outputTokens: null, cacheReadTokens: null, cacheWriteTokens: null, costUsd: null, numTurns: null,
  },
};

const val = (v: unknown) => (v instanceof Date ? v.getTime() : v) as number | string;

function matches(row: Row, where: Row = {}): boolean {
  return Object.entries(where).every(([key, cond]) => {
    if (cond === undefined) return true;
    if (key === "OR") return (cond as Row[]).some((w) => matches(row, w));
    const v = row[key] ?? null;
    if (cond === null || typeof cond !== "object" || cond instanceof Date) return val(v) === val(cond);
    return Object.entries(cond as Row).every(([op, x]) => {
      switch (op) {
        case "in":
          return (x as unknown[]).includes(v);
        case "not":
          return v !== x;
        case "lt":
          return v !== null && val(v) < val(x);
        case "lte":
          return v !== null && val(v) <= val(x);
        case "contains":
          return (cond as Row).mode === "insensitive"
            ? String(v).toLowerCase().includes(String(x).toLowerCase())
            : String(v).includes(String(x));
        case "mode":
          return true;
        default:
          throw new Error(`The fake database doesn't know the filter ${key}.${op}`);
      }
    });
  });
}

function sorted(rows: Row[], orderBy: unknown): Row[] {
  const order = [orderBy ?? []].flat() as Record<string, "asc" | "desc">[];
  return [...rows].sort((a, b) => {
    for (const [key, dir] of order.flatMap((o) => Object.entries(o))) {
      const [x, y] = [val(a[key]), val(b[key])];
      if (x !== y) return (x < y ? -1 : 1) * (dir === "asc" ? 1 : -1);
    }
    return 0;
  });
}

export function createFakeDb() {
  const rows = Object.fromEntries(MODELS.map((m) => [m, [] as Row[]])) as Record<Model, Row[]>;
  /** Every call, so a test can see that nothing was read or written, or what a read asked for. */
  const calls: { model: Model; method: string; args: Args }[] = [];
  const locks = new Map<string, Promise<void>>();
  let seq = 0;

  function project(model: Model, row: Row, a: Args): Row {
    const wanted = a.select ?? a.include;
    const out: Row = a.select ? {} : { ...row };
    for (const [key, want] of Object.entries(wanted ?? {})) {
      if (!want) continue;
      const relation = RELATIONS[model]?.[key];
      if (!relation) {
        if (!(key in row)) throw new Error(`The fake ${model} has no column ${key}`);
        out[key] = row[key];
        continue;
      }
      const target = rows[relation[0]].find((r) => r.id === row[relation[1]]);
      out[key] = target ? project(relation[0], target, want === true ? {} : (want as Args)) : null;
    }
    return out;
  }

  function add(model: Model, data: Row): Row {
    const now = new Date();
    const row = { id: `${model}-${++seq}`, createdAt: now, updatedAt: now, ...DEFAULTS[model], ...data };
    rows[model].push(row);
    return row;
  }

  function model(name: Model, lock?: (id: string) => Promise<void>) {
    const find = (a: Args) => sorted(rows[name].filter((r) => matches(r, a.where)), a.orderBy).slice(0, a.take ?? Infinity);
    const change = (list: Row[], data: Row) =>
      list.forEach((r) => Object.assign(r, name === "websiteBuild" ? { updatedAt: new Date() } : {}, data));
    const methods = {
      findUnique: async (a: Args) => find(a).map((r) => project(name, r, a))[0] ?? null,
      findFirst: async (a: Args) => find(a).map((r) => project(name, r, a))[0] ?? null,
      findMany: async (a: Args) => find(a).map((r) => project(name, r, a)),
      count: async (a: Args) => find(a).length,
      create: async (a: Args) => project(name, add(name, a.data as Row), a),
      createMany: async (a: Args) => ({ count: (a.data as Row[]).map((d) => add(name, d)).length }),
      update: async (a: Args) => {
        await lock?.((a.where as { id: string }).id);
        const [row] = find(a);
        if (!row) throw new Error("Record to update not found");
        change([row], a.data as Row);
        return project(name, row, a);
      },
      updateMany: async (a: Args) => {
        const list = find(a);
        change(list, a.data as Row);
        return { count: list.length };
      },
      updateManyAndReturn: async (a: Args) => {
        const list = find(a);
        change(list, a.data as Row);
        return list.map((r) => project(name, r, a));
      },
    };
    return Object.fromEntries(
      Object.entries(methods).map(([method, fn]) => [
        method,
        jest.fn(async (args: Args = {}) => {
          calls.push({ model: name, method, args });
          await new Promise((r) => setImmediate(r)); // a round trip, so calls made at once take turns
          return fn(args);
        }),
      ]),
    );
  }

  const client = {
    ...Object.fromEntries(MODELS.map((m) => [m, model(m)])),
    $transaction: async (fn: (tx: unknown) => Promise<unknown>) => {
      const held = new Map<string, () => void>();
      const lock = async (id: string) => {
        if (held.has(id)) return;
        while (locks.has(id)) await locks.get(id);
        let release = () => {};
        locks.set(id, new Promise<void>((r) => (release = r)));
        held.set(id, release);
      };
      const tx = { ...client, websiteBuild: model("websiteBuild", lock) };
      try {
        return await fn(tx);
      } finally {
        for (const [id, release] of held) {
          locks.delete(id);
          release();
        }
      }
    },
  } as unknown as Record<Model, Record<string, jest.Mock>>;

  return {
    client,
    rows,
    calls,
    add,
    row: (m: Model, id: string) => rows[m].find((r) => r.id === id) as Row,
    clear() {
      for (const m of MODELS) rows[m].length = 0;
      calls.length = 0;
      seq = 0;
    },
  };
}
