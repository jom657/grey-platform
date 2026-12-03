"use server";

// "Preview as agency": a platform ADMIN opens an agency's portal and sees what
// its OWNER sees, read-only. Start and stop are written to AgencyPreviewAudit.
// The preview itself is a signed, httpOnly, 60-minute cookie bound to the
// admin (src/lib/agencies/preview-token.ts) that only the portal auth helper honours;
// every portal write refuses during it (src/lib/portal/write-guard.ts).
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { z } from "zod";
import { auth } from "@/lib/auth";
import prisma from "@/lib/prisma";
import {
  PREVIEW_COOKIE,
  PREVIEW_COOKIE_PATH,
  PREVIEW_TTL_SECONDS,
  signPreviewToken,
  verifyPreviewToken,
} from "@/lib/agencies/preview-token";

/** ADMIN only, checked against the database (the JWT role alone isn't trusted). */
export async function startAgencyPreview(agencyId: string): Promise<{ ok: false; error: string }> {
  const session = await auth();
  const adminUserId = session?.user?.id;
  if (!adminUserId) return { ok: false, error: "Please sign in again." };
  const user = await prisma.user.findUnique({ where: { id: adminUserId }, select: { role: true, isActive: true } });
  if (user?.role !== "ADMIN" || !user.isActive) return { ok: false, error: "Only admins can preview an agency." };

  const id = z.string().min(1).max(64).safeParse(agencyId);
  if (!id.success) return { ok: false, error: "Agency not found" };
  const agency = await prisma.agency.findUnique({ where: { id: id.data }, select: { id: true } });
  if (!agency) return { ok: false, error: "Agency not found" };

  const token = signPreviewToken({ agencyId: agency.id, adminUserId });
  if (!token) return { ok: false, error: "Preview isn't available: the server has no signing secret." };

  await prisma.agencyPreviewAudit.create({ data: { agencyId: agency.id, adminUserId, event: "START" } });
  (await cookies()).set(PREVIEW_COOKIE, token, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: PREVIEW_COOKIE_PATH,
    maxAge: PREVIEW_TTL_SECONDS,
  });
  redirect("/portal");
}

/**
 * Exit preview: always clears the cookie. Logs the stop (even after the hour
 * ran out) when the cookie is genuine and belongs to the signed-in admin, then
 * returns to that agency's page.
 */
export async function stopAgencyPreview(): Promise<void> {
  const store = await cookies();
  const preview = verifyPreviewToken(store.get(PREVIEW_COOKIE)?.value, { allowExpired: true });
  store.delete({ name: PREVIEW_COOKIE, path: PREVIEW_COOKIE_PATH });
  const session = await auth();
  if (preview && session?.user?.id && session.user.id === preview.adminUserId) {
    await prisma.agencyPreviewAudit.create({
      data: { agencyId: preview.agencyId, adminUserId: preview.adminUserId, event: "STOP" },
    });
    redirect(`/admin/agencies/${encodeURIComponent(preview.agencyId)}`);
  }
  redirect("/admin/agencies");
}
