import { TENANT_MODELS, TenantModelError } from "./model-paths";

type Where = Record<string, unknown>;

/** The filter that keeps `model` rows inside `agencyId`: its path up to the nearest carrier's agencyId. */
export function tenantWhere(model: string, agencyId: string): Where {
  if (!agencyId) throw new TenantModelError("No agency on this request");
  const spec = TENANT_MODELS[model];
  if (!spec) throw new TenantModelError(`${model} is not reachable from the agency portal`);
  let where: Where = { agencyId };
  for (const rel of [...spec.path].reverse()) where = { [rel]: where };
  return where;
}

const SCOPED_OPERATIONS = new Set([
  "findUnique",
  "findUniqueOrThrow",
  "findFirst",
  "findFirstOrThrow",
  "findMany",
  "count",
  "aggregate",
  "groupBy",
  "update",
  "updateMany",
  "updateManyAndReturn",
  "delete",
  "deleteMany",
  "upsert",
]);

/**
 * AND-merges the tenant filter into `args.where` for every read, update,
 * delete and upsert. The caller's own filter (including a unique key, which
 * findUnique needs at the top level) is kept as is.
 */
export function scopeArgs<T extends Record<string, unknown>>(model: string, operation: string, args: T, agencyId: string): T & { where: Where } {
  if (!SCOPED_OPERATIONS.has(operation)) return args as T & { where: Where };
  const filter = tenantWhere(model, agencyId);
  const where: Where = { ...((args.where as Where | undefined) ?? {}) };
  const existing = where.AND;
  where.AND = [...(Array.isArray(existing) ? existing : existing ? [existing] : []), filter];
  return { ...args, where };
}
