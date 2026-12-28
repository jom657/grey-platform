"use server";

// "Create missing Drive folders" on an agency's Onboarding row (/admin/agencies).
// ADMIN or MANAGER only. Folders go in the agency's Drive login (its own, else
// the platform account), exactly where client creation puts them.
import { revalidatePath } from "next/cache";
import { auth } from "@/lib/auth";
import prisma from "@/lib/prisma";
import { createMissingClientFolders, type MissingFoldersResult } from "@/lib/agencies/drive-folders";

const MAX_SKIP = 500;

/**
 * One batch of this agency's clients that have no Drive folder. The page calls
 * it again (passing the clients that failed as `skipIds`) while `remaining` > 0.
 */
export async function createMissingDriveFolders(
  agencyId: string,
  skipIds: string[] = [],
): Promise<({ ok: true } & MissingFoldersResult) | { ok: false; error: string }> {
  const session = await auth();
  if (!session?.user?.id) return { ok: false, error: "Sign in first" };
  const user = await prisma.user.findUnique({ where: { id: session.user.id }, select: { role: true } });
  if (user?.role !== "ADMIN" && user?.role !== "MANAGER") return { ok: false, error: "Only an admin or manager can do this" };

  if (typeof agencyId !== "string" || !agencyId) return { ok: false, error: "Agency not found" };
  const agency = await prisma.agency.findUnique({ where: { id: agencyId }, select: { id: true } });
  if (!agency) return { ok: false, error: "Agency not found" };

  const skip = (Array.isArray(skipIds) ? skipIds : [])
    .filter((s): s is string => typeof s === "string" && s.length > 0 && s.length <= 64)
    .slice(0, MAX_SKIP);
  try {
    const result = await createMissingClientFolders(agency.id, { skipIds: skip });
    revalidatePath("/admin/agencies");
    return { ok: true, ...result };
  } catch (err) {
    console.error("[onboarding-drive]", err instanceof Error ? err.message : err);
    return { ok: false, error: "Couldn't create the folders. Try again." };
  }
}
