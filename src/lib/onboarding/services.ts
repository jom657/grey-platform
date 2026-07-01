import { ServiceCode } from "@prisma/client";
import prisma from "@/lib/prisma";
import { getPackages, type ServiceSelection } from "@/lib/onboarding/catalog";

const ALL_CODES = new Set<string>(Object.values(ServiceCode));

/**
 * Normalize the client email used as the provisioning dedup key + client
 * linkage key. Lowercased + trimmed so case/whitespace variants of the same
 * address collapse to one project (the stored `Project.clientEmail` column is
 * always normalized, so its case-sensitive unique index is safe). Returns null
 * for missing/blank input.
 */
export function normalizeClientEmail(input: unknown): string | null {
  if (typeof input !== "string") return null;
  const v = input.trim().toLowerCase();
  return v.length > 0 ? v : null;
}

/**
 * Build the compound provisioning dedup key `<normEmail>::<normName>`. One
 * client (email) may own several projects, but each must be a distinct
 * business name — so dedup is keyed on (client, business name), not email
 * alone. The name is trimmed, internal whitespace collapsed, and lowercased so
 * casing/spacing variants of the SAME name collapse, while a genuinely
 * different name ("Bloom Roofing" vs "Bloom Roofing LLC") stays separate.
 * Returns null when there's no email (no email → no dedup → always create).
 */
export function buildClientDedupKey(
  email: string | null,
  name: string,
): string | null {
  if (!email) return null;
  return `${email}::${normalizeBusinessName(name)}`;
}

/**
 * Normalize a business name for comparison: trim, collapse internal whitespace,
 * lowercase. The name half of the compound dedup key uses this, and the POST
 * route reuses it to match a keyless legacy project by (linked client + name).
 */
export function normalizeBusinessName(name: string): string {
  return name.trim().replace(/\s+/g, " ").toLowerCase();
}

/**
 * Normalize + validate an incoming list of service codes (e.g. from the n8n
 * provisioning payload). Codes are upper-cased and de-duplicated. Unknown
 * codes are returned in `invalid` so the route can reject rather than silently
 * drop them.
 */
export function parseServiceCodes(input: unknown): {
  valid: ServiceCode[];
  invalid: string[];
} {
  const valid: ServiceCode[] = [];
  const invalid: string[] = [];
  if (!Array.isArray(input)) return { valid, invalid };

  for (const raw of input) {
    if (typeof raw !== "string") {
      invalid.push(String(raw));
      continue;
    }
    const code = raw.trim().toUpperCase();
    if (ALL_CODES.has(code)) {
      if (!valid.includes(code as ServiceCode)) valid.push(code as ServiceCode);
    } else {
      invalid.push(raw);
    }
  }
  return { valid, invalid };
}

/**
 * Parse an incoming services list (e.g. from the n8n provisioning payload).
 * Each entry is either a bare code string ("SEO") or an object
 * `{ code, package }`. Codes are upper-cased + validated against ServiceCode;
 * package keys are validated against SERVICE_PACKAGES for that code. Invalid
 * entries are returned in `invalid` (code as-is, or "CODE:package" for a bad
 * package) so routes can 400. Duplicate codes collapse to the first occurrence.
 */
export function parseServiceSelections(input: unknown): {
  valid: ServiceSelection[];
  invalid: string[];
} {
  const valid: ServiceSelection[] = [];
  const invalid: string[] = [];
  if (!Array.isArray(input)) return { valid, invalid };

  for (const raw of input) {
    const codeRaw =
      typeof raw === "string"
        ? raw
        : raw && typeof raw === "object" && typeof (raw as { code?: unknown }).code === "string"
          ? (raw as { code: string }).code
          : null;
    if (!codeRaw) {
      invalid.push(String(raw));
      continue;
    }

    const code = codeRaw.trim().toUpperCase();
    if (!ALL_CODES.has(code)) {
      invalid.push(codeRaw);
      continue;
    }
    const sc = code as ServiceCode;

    const pkgRaw =
      raw && typeof raw === "object" ? (raw as { package?: unknown }).package : undefined;
    let packageKey: string | null = null;
    if (typeof pkgRaw === "string" && pkgRaw.trim()) {
      const key = pkgRaw.trim();
      if (!getPackages(sc).some((p) => p.key === key)) {
        invalid.push(`${code}:${key}`);
        continue;
      }
      packageKey = key;
    }

    if (!valid.some((v) => v.code === sc)) valid.push({ code: sc, packageKey });
  }
  return { valid, invalid };
}

/**
 * Idempotently attach services to a project. Safe to call repeatedly (n8n
 * retries) — existing (projectId, code) rows are skipped. Returns the number
 * of newly-inserted rows.
 */
export async function addProjectServices(
  projectId: string,
  selections: ServiceSelection[]
): Promise<number> {
  if (selections.length === 0) return 0;
  const res = await prisma.projectService.createMany({
    data: selections.map((s) => ({ projectId, code: s.code, packageKey: s.packageKey })),
    skipDuplicates: true,
  });
  return res.count;
}
