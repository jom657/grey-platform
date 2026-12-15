import { createHash, randomBytes } from "crypto";
import prisma from "@/lib/prisma";
import { getPlatformBrand } from "@/lib/platform/brand";

// One public intake link per agency. The token is 32 random bytes; only its
// sha256 is stored, so the URL is shown once. Rotating replaces the hash,
// which kills the old link. Pattern from src/lib/agencies/sign-in-links.ts.

export interface IntakeAgency {
  id: string;
  brandName: string;
  logoUrl: string | null;
  intakeOfferings: string[];
  intakeForm: unknown;
  kind: string;
}

function hash(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

export async function rotateIntakeLink(agencyId: string): Promise<{ url: string }> {
  const token = randomBytes(32).toString("base64url");
  const tokenHash = hash(token);
  await prisma.agencyIntakeLink.upsert({
    where: { agencyId },
    create: { agencyId, tokenHash },
    update: { tokenHash, rotatedAt: new Date() },
  });
  const base = getPlatformBrand().url.replace(/\/$/, "");
  return { url: `${base}/start/${token}` };
}

export async function findAgencyByIntakeToken(token: string): Promise<IntakeAgency | null> {
  if (!token || token.length < 20 || token.length > 100) return null;
  const link = await prisma.agencyIntakeLink.findUnique({
    where: { tokenHash: hash(token) },
    select: { agency: { select: { id: true, brandName: true, logoUrl: true, intakeOfferings: true, intakeForm: true, kind: true } } },
  });
  return link?.agency ?? null;
}

/** Whether the agency has a link (the URL itself can't be read back). */
export async function hasIntakeLink(agencyId: string): Promise<{ createdAt: Date; rotatedAt: Date | null } | null> {
  return prisma.agencyIntakeLink.findUnique({ where: { agencyId }, select: { createdAt: true, rotatedAt: true } });
}
