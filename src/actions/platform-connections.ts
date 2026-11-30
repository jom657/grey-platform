"use server";

// The platform grey account card (Settings → Agencies). ADMIN only.
import { revalidatePath } from "next/cache";
import { requireAdmin } from "@/lib/agents/auth";
import { clearAgencyGoogleCache } from "@/lib/agencies/google";
import { deletePlatformConnection, platformConnectionStatus } from "@/lib/platform/connections";
import { clearPlatformGoogleCache, platformGoogleClient } from "@/lib/platform/google";

export type PlatformAccountView = {
  configured: boolean;
  accountEmail: string | null;
  status: "CONNECTED" | "BROKEN" | null;
  lastError: string | null;
  updatedAt: string | null;
};

/** What the card shows. Never the secrets. */
export async function getPlatformAccount(): Promise<PlatformAccountView> {
  await requireAdmin();
  const row = await platformConnectionStatus("GOOGLE");
  return {
    configured: !!platformGoogleClient(),
    accountEmail: row?.accountEmail ?? null,
    status: row ? (row.status === "CONNECTED" ? "CONNECTED" : "BROKEN") : null,
    lastError: row?.lastError ?? null,
    updatedAt: row?.updatedAt.toISOString() ?? null,
  };
}

/**
 * Removes the stored grant. Agencies without their own login stop GBP, Drive
 * and email on the grey account until it's connected again (never Magnet's).
 */
export async function disconnectPlatformAccount(): Promise<{ ok: true } | { ok: false; error: string }> {
  try {
    await requireAdmin();
  } catch {
    return { ok: false, error: "Only admins can change the platform account" };
  }
  await deletePlatformConnection("GOOGLE");
  clearPlatformGoogleCache();
  clearAgencyGoogleCache();
  revalidatePath("/admin/agencies");
  return { ok: true };
}
