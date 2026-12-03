import { TenantModelError } from "./model-paths";

// Encrypted credential columns (ClientConnection.secretsEnc, and every other
// `...Enc` column) never leave tenantDb, the same rule as the vault redact
// helpers (src/lib/vault/redact.ts): reads, includes and write results have them
// removed, and filtering, ordering or selecting on them is refused (a filter on
// ciphertext would still be an oracle).

export function isSecretField(key: string): boolean {
  return /Enc$/.test(key);
}

function isPlainObject(v: unknown): v is Record<string, unknown> {
  if (!v || typeof v !== "object" || Array.isArray(v)) return false;
  const proto = Object.getPrototypeOf(v);
  return proto === Object.prototype || proto === null;
}

/** A copy of a query result with every secret field removed, at any depth. */
export function stripSecretFields<T>(value: T): T {
  if (Array.isArray(value)) return value.map((v) => stripSecretFields(v)) as T;
  if (!isPlainObject(value)) return value;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value)) {
    if (!isSecretField(k)) out[k] = stripSecretFields(v);
  }
  return out as T;
}

/** Write payloads may set a secret; nothing else in the arguments may name one. */
const WRITE_KEYS = new Set(["data", "create", "update"]);

function findSecretKey(v: unknown): string | null {
  if (Array.isArray(v)) {
    for (const x of v) {
      const hit = findSecretKey(x);
      if (hit) return hit;
    }
    return null;
  }
  if (!isPlainObject(v)) return null;
  for (const [k, x] of Object.entries(v)) {
    if (isSecretField(k)) return k;
    const hit = findSecretKey(x);
    if (hit) return hit;
  }
  return null;
}

export function assertNoSecretArgs(model: string, args: unknown): void {
  if (!isPlainObject(args)) return;
  for (const [k, v] of Object.entries(args)) {
    if (WRITE_KEYS.has(k)) continue;
    const hit = findSecretKey(v);
    if (hit) throw new TenantModelError(`${model}.${hit} can't be read, filtered or selected through tenantDb`);
  }
}
