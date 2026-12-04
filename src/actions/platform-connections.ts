"use server";

// The platform grey account card (Settings → Agencies). ADMIN only.
import { revalidatePath } from "next/cache";
import { requireAdmin } from "@/lib/agents/auth";
import { clearAgencyGoogleCache } from "@/lib/agencies/google";
import { deletePlatformConnection, platformConnectionState, platformConnectionStatus } from "@/lib/platform/connections";
import { clearLoginCache } from "@/lib/platform/client-login";
import { clearPlatformGbpCache } from "@/lib/platform/gbp-account";
import { clearPlatformGoogleCache, platformGbpClient, platformGoogleClient } from "@/lib/platform/google";

export type PlatformAccountView = {
  configured: boolean;
  accountEmail: string | null;
  status: "CONNECTED" | "BROKEN" | null;
  lastError: string | null;
  updatedAt: string | null;
  /** The grey Google Ads manager's customer id (not a secret), or null when none is saved. */
  adsManagerId: string | null;
  /** The platform GBP account (PLATFORM_GBP_CLIENT_*, PlatformConnection GOOGLE_GBP). */
  gbp: {
    configured: boolean;
    accountEmail: string | null;
    status: "CONNECTED" | "BROKEN" | null;
    lastError: string | null;
  };
};

/** What the card shows. Never the secrets. */
export async function getPlatformAccount(): Promise<PlatformAccountView> {
  await requireAdmin();
  const [row, ads, gbp] = await Promise.all([
    platformConnectionStatus("GOOGLE"),
    platformConnectionState("GOOGLE_ADS"),
    platformConnectionStatus("GOOGLE_GBP"),
  ]);
  return {
    configured: !!platformGoogleClient(),
    accountEmail: row?.accountEmail ?? null,
    status: row ? (row.status === "CONNECTED" ? "CONNECTED" : "BROKEN") : null,
    lastError: row?.lastError ?? null,
    updatedAt: row?.updatedAt.toISOString() ?? null,
    adsManagerId: ads?.secrets.managerCustomerId || null,
    gbp: {
      configured: !!platformGbpClient(),
      accountEmail: gbp?.accountEmail ?? null,
      status: gbp ? (gbp.status === "CONNECTED" ? "CONNECTED" : "BROKEN") : null,
      lastError: gbp?.lastError ?? null,
    },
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

/**
 * Removes the platform GBP account. Grey GBP goes back to the platform Google
 * account (which has no Business Profile access until Google approves it).
 */
export async function disconnectPlatformGbpAccount(): Promise<{ ok: true } | { ok: false; error: string }> {
  try {
    await requireAdmin();
  } catch {
    return { ok: false, error: "Only admins can change the platform account" };
  }
  await deletePlatformConnection("GOOGLE_GBP");
  clearPlatformGbpCache();
  clearLoginCache();
  clearAgencyGoogleCache();
  revalidatePath("/admin/agencies");
  return { ok: true };
}
