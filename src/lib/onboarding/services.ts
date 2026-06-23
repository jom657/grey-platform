import { ServiceCode } from "@prisma/client";
import prisma from "@/lib/prisma";

const ALL_CODES = new Set<string>(Object.values(ServiceCode));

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
 * Idempotently attach services to a project. Safe to call repeatedly (n8n
 * retries) — existing (projectId, code) rows are skipped. Returns the number
 * of newly-inserted rows.
 */
export async function addProjectServices(
  projectId: string,
  codes: ServiceCode[]
): Promise<number> {
  if (codes.length === 0) return 0;
  const res = await prisma.projectService.createMany({
    data: codes.map((code) => ({ projectId, code })),
    skipDuplicates: true,
  });
  return res.count;
}
