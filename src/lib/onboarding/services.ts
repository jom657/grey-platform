import { HOUSE_AGENCY_ID } from "@/lib/agencies/constants";
import { ServiceCode } from "@prisma/client";
import prisma from "@/lib/prisma";
import { enqueueVaultCollection } from "@/lib/vault/queue";
import { queueClientDriveFolder } from "@/lib/agencies/drive-folders";
import { getPackages, type Catalog, type ServiceSelection } from "@/lib/onboarding/catalog";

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
export function parseServiceSelections(catalog: Catalog, input: unknown): {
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
      if (!getPackages(catalog, sc).some((p) => p.key === key)) {
        invalid.push(`${code}:${key}`);
        continue;
      }
      packageKey = key;
    }

    // À-la-carte: dedup by the full offering (code + packageKey), not by code,
    // so a client can hold several offerings in the same group.
    if (!valid.some((v) => v.code === sc && v.packageKey === packageKey)) {
      valid.push({ code: sc, packageKey });
    }
  }
  return { valid, invalid };
}

export class ClientAgencyConflictError extends Error {
  constructor() {
    super("This client already exists under another agency. Move it there first, or check the details.");
    this.name = "ClientAgencyConflictError";
  }
}

/**
 * Find-or-create the canonical ClientAccount for a (business, contact) pair.
 * Dedups on `<normEmail>::<normBusinessName>` so one contact can own several
 * businesses while the same business isn't duplicated. When no email is given
 * there's no deterministic key — a new client is created.
 */
export async function ensureClientAccount(input: {
  businessName: string;
  contactEmail?: string | null;
  contactName?: string | null;
  agencyId?: string;
}): Promise<{ id: string; created: boolean }> {
  const email = normalizeClientEmail(input.contactEmail);
  const dedupKey = buildClientDedupKey(email, input.businessName);
  if (dedupKey) {
    const existing = await prisma.clientAccount.findUnique({
      where: { dedupKey },
      select: { id: true, agencyId: true },
    });
    if (existing) {
      // Attaching to it would quietly put this client under the wrong agency.
      if (input.agencyId && existing.agencyId !== input.agencyId) {
        throw new ClientAgencyConflictError();
      }
      return { id: existing.id, created: false };
    }
  }
  const created = await prisma.clientAccount.create({
    data: {
      businessName: input.businessName.trim(),
      contactEmail: email,
      contactName: input.contactName ?? null,
      dedupKey,
      agencyId: input.agencyId ?? HOUSE_AGENCY_ID,
    },
    select: { id: true },
  });
  void enqueueVaultCollection(created.id);
  queueClientDriveFolder(created.id);
  return { id: created.id, created: true };
}

/**
 * Idempotently attach services to a client. Safe to call repeatedly — existing
 * (clientAccountId, code) rows are skipped. Returns newly-inserted count.
 */
export async function addClientServices(
  clientAccountId: string,
  selections: ServiceSelection[]
): Promise<number> {
  if (selections.length === 0) return 0;
  const res = await prisma.clientService.createMany({
    // `code` is a string group-key; the column is still the ServiceCode enum
    // (enum→string is a coordinated prod migration, deferred). Cast bridges it.
    data: selections.map((s) => ({
      clientAccountId,
      code: s.code as ServiceCode,
      packageKey: s.packageKey,
    })),
    skipDuplicates: true,
  });
  // Observability: a write that lands fewer rows than requested is either a
  // legitimate idempotent skip (offering already on the client) or a silent
  // drop. Either way it must not vanish — callers throw the count away and the
  // API historically reported the *requested* count as success. Emit the full
  // context so the process log can answer "why didn't this service land?"
  // instead of leaving only a millisecond-timestamp trail to reconstruct.
  if (res.count < selections.length) {
    console.warn(
      "[services] addClientServices wrote fewer rows than requested",
      JSON.stringify({
        clientAccountId,
        requested: selections.map((s) => `${s.code}:${s.packageKey ?? "(no-tier)"}`),
        inserted: res.count,
      })
    );
  }
  return res.count;
}

/**
 * List a project's services (resolved through its ClientAccount), in stable
 * code order. Empty for INTERNAL projects. Project-facing so REST/MCP read-backs
 * don't need the client hop.
 */
export async function listProjectServiceRows(
  projectId: string
): Promise<{ code: ServiceCode; packageKey: string | null }[]> {
  const project = await prisma.project.findUnique({
    where: { id: projectId },
    select: { clientAccountId: true },
  });
  if (!project?.clientAccountId) return [];
  return prisma.clientService.findMany({
    where: { clientAccountId: project.clientAccountId },
    select: { code: true, packageKey: true },
    orderBy: { code: "asc" },
  });
}

/**
 * Idempotently attach services to a project by resolving its ClientAccount —
 * services are client-owned. Throws if the project has no linked client
 * (INTERNAL projects have no services). Kept project-facing so callers (n8n
 * POST, MCP, onboarding) don't need to know about the client hop.
 */
export async function addProjectServices(
  projectId: string,
  selections: ServiceSelection[]
): Promise<number> {
  if (selections.length === 0) return 0;
  const project = await prisma.project.findUnique({
    where: { id: projectId },
    select: { clientAccountId: true },
  });
  if (!project?.clientAccountId) {
    throw new Error(
      "Project has no linked client — services are managed on the client. Link or create a client first."
    );
  }
  return addClientServices(project.clientAccountId, selections);
}
