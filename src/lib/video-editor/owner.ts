// Whose Drive a video editor project's files live in: its client's (house env
// Drive, or the grey account for agency clients); no client = house work.
import prisma from "@/lib/prisma";
import type { DriveOwner } from "@/lib/platform/client-drive";

export async function videoProjectOwner(videoProjectId: string): Promise<DriveOwner> {
  const p = await prisma.videoProject.findUnique({ where: { id: videoProjectId }, select: { clientAccountId: true } });
  return { clientAccountId: p?.clientAccountId ?? null };
}
