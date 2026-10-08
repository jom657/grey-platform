import prisma from "@/lib/prisma";

export type MuseAuditEntry = {
  keyId: string | null;
  projectId: string | null;
  method: string;
  path: string;
  status: number;
  ip: string | null;
  durationMs: number;
  idempotencyKey?: string | null;
  responseBody?: string | null;
};

/** Record one Muse call. Never throws: an audit failure must not fail the
 *  request, but it is logged so gaps are visible. */
export async function writeMuseAudit(entry: MuseAuditEntry): Promise<void> {
  try {
    await prisma.museAuditLog.create({
      data: {
        keyId: entry.keyId,
        projectId: entry.projectId,
        method: entry.method,
        path: entry.path.slice(0, 300),
        status: entry.status,
        ip: entry.ip,
        durationMs: entry.durationMs,
        idempotencyKey: entry.idempotencyKey ?? null,
        responseBody: entry.responseBody ?? null,
      },
    });
  } catch (e) {
    console.error("[muse] audit write failed:", (e as Error).message);
  }
}

/** A stored response for (key, Idempotency-Key), if this write already ran. */
export async function findIdempotentReplay(
  keyId: string,
  idempotencyKey: string
): Promise<{ status: number; body: unknown } | null> {
  const row = await prisma.museAuditLog.findUnique({
    where: { keyId_idempotencyKey: { keyId, idempotencyKey } },
    select: { status: true, responseBody: true },
  });
  if (!row || row.responseBody == null) return null;
  try {
    return { status: row.status, body: JSON.parse(row.responseBody) };
  } catch {
    return null;
  }
}
