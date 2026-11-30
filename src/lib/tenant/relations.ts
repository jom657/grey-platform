import { Prisma } from "@prisma/client";
import { CATALOG_MODELS, TENANT_MODELS, TenantModelError } from "./model-paths";

// include/select through tenantDb may only walk relations that stay inside the
// scoped client: the model's own parent link (upward along its tenant chain)
// and its direct tenant children (models whose parent is this model). Any
// other relation (platform models like User/Agency, siblings, self links) is
// refused. Catalog models are reachable but give scalar fields only.

type Args = Record<string, unknown>;

const relationTargets = new Map<string, Map<string, string>>();
for (const m of Prisma.dmmf.datamodel.models) {
  relationTargets.set(m.name, new Map(m.fields.filter((f) => f.kind === "object").map((f) => [f.name, f.type])));
}

function allowedTarget(model: string, field: string, target: string): boolean {
  const spec = TENANT_MODELS[model];
  if (spec) {
    if (spec.chain[0] === field) return true; // own parent
    const child = TENANT_MODELS[target];
    if (child?.parent?.model === model && child.chain[0] && relationTargets.get(target)) {
      // the child's parent relation must point back at this model
      return relationTargets.get(target)!.get(child.chain[0]) === model;
    }
    return CATALOG_MODELS.includes(target);
  }
  return false; // catalog (or anything else) roots: scalars only
}

function walk(model: string, args: unknown, path: string): void {
  if (!args || typeof args !== "object") return;
  const a = args as Args;
  for (const key of ["include", "select"] as const) {
    const sel = a[key];
    if (!sel || typeof sel !== "object") continue;
    for (const [field, value] of Object.entries(sel as Args)) {
      if (value === false || value === undefined) continue;
      if (field === "_count") throw new TenantModelError(`${path}._count isn't allowed through tenantDb`);
      const target = relationTargets.get(model)?.get(field);
      if (!target) continue; // scalar field
      if (!allowedTarget(model, field, target)) {
        throw new TenantModelError(`${path}.${field} (${target}) isn't reachable through tenantDb`);
      }
      if (CATALOG_MODELS.includes(target)) {
        if (value && typeof value === "object") {
          const inner = value as Args;
          if (inner.include) throw new TenantModelError(`${path}.${field}: catalog models give scalar fields only`);
          for (const [f, v] of Object.entries((inner.select ?? {}) as Args)) {
            if (v && (f === "_count" || relationTargets.get(target)?.has(f))) {
              throw new TenantModelError(`${path}.${field}.${f}: catalog models give scalar fields only`);
            }
          }
        }
        continue;
      }
      walk(target, value, `${path}.${field}`);
    }
  }
}

/** Throws TenantModelError when args' include/select would leave the scoped client. */
export function assertSafeRelations(model: string, args: unknown): void {
  walk(model, args, model);
}
