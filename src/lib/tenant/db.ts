import prisma from "@/lib/prisma";
import { CATALOG_MODELS, TENANT_MODELS, TenantModelError, type TenantSpec } from "./model-paths";
import { scopeArgs, tenantWhere } from "./scope";
import { assertSafeRelations } from "./relations";
import { assertNoSecretArgs, stripSecretFields } from "./secrets";

// The only database handle agency (portal) code may use (spec §6.4; ESLint bans
// @/lib/prisma under src/app/(portal) and src/lib/portal).
//   - tenant models: every read/update/delete/count/aggregate is AND-filtered to
//     the agency; creates and re-parenting updates must point at the agency's
//     own parent record.
//   - catalog models: read only.
//   - everything else, raw SQL and $extends: refused.
//   - encrypted `...Enc` columns: stripped from results, refused in filters (./secrets.ts).
// Nested relation writes (connect/set/... inside data) are refused, apart from
// connecting the row's own parent, which is checked like its foreign key.

const READ_OPS = new Set(["findUnique", "findUniqueOrThrow", "findFirst", "findFirstOrThrow", "findMany", "count", "aggregate", "groupBy"]);
const CREATE_OPS = new Set(["create", "createMany", "createManyAndReturn"]);
const UPDATE_OPS = new Set(["update", "updateMany", "updateManyAndReturn"]);
const NESTED_WRITE_KEYS = new Set(["connect", "connectOrCreate", "set", "disconnect", "create", "createMany", "update", "updateMany", "upsert", "delete", "deleteMany"]);
const BLOCKED_CLIENT_METHODS = new Set(["$queryRaw", "$queryRawUnsafe", "$executeRaw", "$executeRawUnsafe", "$runCommandRaw", "$extends"]);

type Data = Record<string, unknown>;

function lowerFirst(s: string): string {
  return s.charAt(0).toLowerCase() + s.slice(1);
}

function relationName(spec: TenantSpec): string | null {
  return spec.parent?.relation ?? null;
}

/** The parent id this data points at (foreign key or `{ <relation>: { connect: { id } } }`), if any. */
function parentRef(spec: TenantSpec, data: Data): { present: boolean; id: unknown } {
  if (!spec.parent) return { present: false, id: undefined };
  if (spec.parent.fk in data) return { present: true, id: data[spec.parent.fk] };
  const rel = relationName(spec);
  const nested = rel ? (data[rel] as Data | undefined) : undefined;
  if (nested && typeof nested === "object") {
    const keys = Object.keys(nested);
    const connect = nested.connect as Data | undefined;
    if (keys.length === 1 && connect && typeof connect === "object" && Object.keys(connect).length === 1 && "id" in connect) {
      return { present: true, id: connect.id };
    }
    throw new TenantModelError(`Only { connect: { id } } is allowed for ${rel} through tenantDb`);
  }
  return { present: false, id: undefined };
}

/** Refuse relation writes nested anywhere in data, except the row's own (checked) parent relation. */
function refuseNestedWrites(model: string, spec: TenantSpec | null, data: Data): void {
  const parentRel = spec ? relationName(spec) : null;
  for (const [key, value] of Object.entries(data)) {
    if (key === parentRel) continue;
    if (value && typeof value === "object" && !Array.isArray(value) && !(value instanceof Date)) {
      if (Object.keys(value as Data).some((k) => NESTED_WRITE_KEYS.has(k))) {
        throw new TenantModelError(`Nested relation writes (${model}.${key}) aren't allowed through tenantDb`);
      }
    }
  }
}

async function assertParentOwned(spec: TenantSpec, id: unknown, agencyId: string): Promise<void> {
  if (!spec.parent) return;
  if (typeof id !== "string" || !id) throw new TenantModelError(`${spec.parent.fk} is required`);
  const delegate = (prisma as unknown as Record<string, { count: (a: unknown) => Promise<number> }>)[lowerFirst(spec.parent.model)];
  const owned = await delegate.count({ where: { id, ...tenantWhere(spec.parent.model, agencyId) } });
  if (owned !== 1) throw new TenantModelError(`${spec.parent.model} ${id} doesn't belong to this agency`);
}

async function checkCreate(model: string, spec: TenantSpec, data: Data, agencyId: string): Promise<Data> {
  refuseNestedWrites(model, spec, data);
  if (model === "ClientAccount") {
    if ("agency" in data) throw new TenantModelError("Set agencyId, not agency, through tenantDb");
    if (data.agencyId !== undefined && data.agencyId !== agencyId) throw new TenantModelError("A client can only be created for this agency");
    return { ...data, agencyId };
  }
  const ref = parentRef(spec, data);
  if (model === "AgentChat") {
    // Carries the agency itself. The client is optional (an agency-level chat has
    // none); when given, it must be this agency's and the composite FK ties them.
    if ("agency" in data) throw new TenantModelError("Set agencyId, not agency, through tenantDb");
    if (data.agencyId !== undefined && data.agencyId !== agencyId) throw new TenantModelError("A chat can only be created for this agency");
    if (ref.present && ref.id !== null && ref.id !== undefined) await assertParentOwned(spec, ref.id, agencyId);
    return { ...data, agencyId };
  }
  if (!ref.present) throw new TenantModelError(`${model} needs ${spec.parent?.fk} through tenantDb`);
  await assertParentOwned(spec, ref.id, agencyId);
  if (model === "Project") {
    // Carries the agency itself; the composite FK also ties it to the client's.
    if ("agency" in data) throw new TenantModelError("Set agencyId, not agency, through tenantDb");
    if (data.agencyId !== undefined && data.agencyId !== agencyId) throw new TenantModelError("A project can only be created for this agency");
    return { ...data, agencyId };
  }
  return data;
}

async function checkUpdate(model: string, spec: TenantSpec, data: Data, agencyId: string): Promise<void> {
  refuseNestedWrites(model, spec, data);
  if (model === "ClientAccount" && ("agencyId" in data || "agency" in data)) {
    throw new TenantModelError("A client's agency can't be changed through tenantDb");
  }
  if (model === "Project" && ("agencyId" in data || "agency" in data)) {
    throw new TenantModelError("A project's agency follows its client; it can't be changed through tenantDb");
  }
  if (model === "AgentChat" && ("agencyId" in data || "agency" in data)) {
    throw new TenantModelError("A chat's agency can't be changed through tenantDb");
  }
  const ref = parentRef(spec, data);
  if (ref.present) await assertParentOwned(spec, ref.id, agencyId);
}

type QueryFn = (args: unknown) => Promise<unknown>;

async function scopedOperation(agencyId: string, model: string, operation: string, args: unknown, query: QueryFn): Promise<unknown> {
  if (CATALOG_MODELS.includes(model)) {
    if (READ_OPS.has(operation)) return query(args);
    throw new TenantModelError(`${model} is read-only from the agency portal`);
  }
  const spec = TENANT_MODELS[model];
  if (!spec) throw new TenantModelError(`${model} is not reachable from the agency portal`);

  const a = (args ?? {}) as Data & { data?: Data | Data[]; create?: Data; update?: Data };
  if (CREATE_OPS.has(operation)) {
    if (Array.isArray(a.data)) {
      const rows = [];
      for (const row of a.data) rows.push(await checkCreate(model, spec, row, agencyId));
      return query({ ...a, data: rows });
    }
    return query({ ...a, data: await checkCreate(model, spec, (a.data ?? {}) as Data, agencyId) });
  }
  if (UPDATE_OPS.has(operation)) await checkUpdate(model, spec, (a.data ?? {}) as Data, agencyId);
  if (operation === "upsert") {
    await checkUpdate(model, spec, (a.update ?? {}) as Data, agencyId);
    const create = await checkCreate(model, spec, (a.create ?? {}) as Data, agencyId);
    return query(scopeArgs(model, operation, { ...a, create }, agencyId));
  }
  return query(scopeArgs(model, operation, a, agencyId));
}

function buildTenantClient(agencyId: string) {
  if (!agencyId) throw new TenantModelError("No agency on this request");
  return prisma.$extends({
    name: `tenant:${agencyId}`,
    query: {
      $allModels: {
        async $allOperations({ model, operation, args, query }) {
          assertSafeRelations(model, args);
          // Encrypted credential columns never come back (B2: ClientConnection.secretsEnc).
          assertNoSecretArgs(model, args);
          const result: unknown = await scopedOperation(agencyId, model, operation, args, query as QueryFn);
          // `never`, not Awaited<ReturnType<typeof query>>: that type sends tsc past its
          // instantiation depth (TS2589). Callers' types come from the Prisma client, not
          // from this return, so TenantDb is unchanged; the value is the query's result
          // minus its `...Enc` fields.
          return stripSecretFields<unknown>(result) as never;
        },
      },
    },
  });
}

export type TenantDb = ReturnType<typeof buildTenantClient>;

function guard<T extends object>(client: T): T {
  return new Proxy(client, {
    get(target, prop, receiver) {
      if (typeof prop === "string" && BLOCKED_CLIENT_METHODS.has(prop)) {
        return () => {
          throw new TenantModelError(`${prop} isn't allowed through tenantDb`);
        };
      }
      const value = Reflect.get(target, prop, receiver);
      if (prop === "$transaction" && typeof value === "function") {
        // Interactive transactions hand out a client too: guard it the same way.
        return (arg: unknown, ...rest: unknown[]) =>
          typeof arg === "function"
            ? (value as (fn: unknown, ...r: unknown[]) => unknown).call(target, (tx: object) => (arg as (t: object) => unknown)(guard(tx)), ...rest)
            : (value as (a: unknown, ...r: unknown[]) => unknown).call(target, arg, ...rest);
      }
      return value;
    },
  });
}

/** The agency-scoped database client. `agencyId` must come from agencyAuth(), never from a request. */
export function tenantDb(agencyId: string): TenantDb {
  return guard(buildTenantClient(agencyId));
}
