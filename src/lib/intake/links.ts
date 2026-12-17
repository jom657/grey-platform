import { createHash, randomBytes } from "crypto";
import prisma from "@/lib/prisma";
import { getPlatformBrand } from "@/lib/platform/brand";
import { decryptKey, encryptKey } from "@/lib/agents/security/crypto";

// One public intake link per agency. The token is 32 random bytes: its sha256
// is used for lookup, and an encrypted copy (tokenEnc) lets the agency copy the
// link again later, like the client access and report links. Rotating replaces
// both, which kills the old link.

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

function startUrl(token: string): string {
  return `${getPlatformBrand().url.replace(/\/$/, "")}/start/${token}`;
}

export async function rotateIntakeLink(agencyId: string): Promise<{ url: string }> {
  const token = randomBytes(32).toString("base64url");
  const tokenHash = hash(token);
  const tokenEnc = encryptKey(token);
  await prisma.agencyIntakeLink.upsert({
    where: { agencyId },
    create: { agencyId, tokenHash, tokenEnc },
    update: { tokenHash, tokenEnc, rotatedAt: new Date() },
  });
  return { url: startUrl(token) };
}

export async function findAgencyByIntakeToken(token: string): Promise<IntakeAgency | null> {
  if (!token || token.length < 20 || token.length > 100) return null;
  const link = await prisma.agencyIntakeLink.findUnique({
    where: { tokenHash: hash(token) },
    select: { agency: { select: { id: true, brandName: true, logoUrl: true, intakeOfferings: true, intakeForm: true, kind: true } } },
  });
  return link?.agency ?? null;
}

/**
 * The agency's link, or null when it has none. `url` is null when the link works but can't be
 * shown: made before the encrypted copy was kept, or the copy can't be decrypted.
 */
export async function currentIntakeLink(
  agencyId: string,
): Promise<{ url: string | null; createdAt: Date; rotatedAt: Date | null } | null> {
  const row = await prisma.agencyIntakeLink.findUnique({
    where: { agencyId },
    select: { tokenEnc: true, createdAt: true, rotatedAt: true },
  });
  if (!row) return null;
  const { tokenEnc, ...dates } = row;
  if (!tokenEnc) return { url: null, ...dates };
  try {
    return { url: startUrl(decryptKey(tokenEnc)), ...dates };
  } catch {
    console.error(`[intake-links] could not decrypt the link of agency ${agencyId}`);
    return { url: null, ...dates };
  }
}
