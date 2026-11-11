import prisma from "@/lib/prisma";
import { hashMuseToken, isKeyUsable, readBearer } from "./token";

export type MuseContext = {
  keyId: string;
  projectId: string;
};

/** Resolve the request's key to its project. Null for any missing, unknown,
 *  revoked or expired key (callers answer 401 without saying which). */
export async function authenticateMuse(req: Request, ip: string | null): Promise<MuseContext | null> {
  const token = readBearer(req);
  if (!token) return null;
  const key = await prisma.museKey.findUnique({
    where: { tokenHash: hashMuseToken(token) },
    select: {
      id: true,
      projectId: true,
      revokedAt: true,
      expiresAt: true,
      project: { select: { clientAccount: { select: { agency: { select: { kind: true } } } } } },
    },
  });
  if (!key || !isKeyUsable(key)) return null;
  // Muse is branded as ours ("MagBot"): a white-label client never reaches it,
  // even with a key made before its client moved to the agency.
  if (key.project?.clientAccount?.agency.kind === "WHITE_LABEL") return null;

  prisma.museKey
    .update({ where: { id: key.id }, data: { lastUsedAt: new Date(), lastUsedIp: ip } })
    .catch(() => {});

  return { keyId: key.id, projectId: key.projectId };
}
