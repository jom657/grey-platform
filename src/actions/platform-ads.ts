"use server";

// The grey Google Ads manager (parity spec §6.1 "Grey Ads"). ADMIN only, like the
// rest of the platform account card (Settings → Agencies) that calls it.
import { revalidatePath } from "next/cache";
import { requireAdmin } from "@/lib/agents/auth";
import { clearAgencyGoogleCache } from "@/lib/agencies/google";
import { PlatformConnectionError } from "@/lib/platform/connections";
import { savePlatformAdsManager } from "@/lib/platform/google";
import { PLATFORM_FIX_SELECTORS, reconcileAfterFix } from "@/lib/platform-health/after-fix";

type Result = { ok: true } | { ok: false; error: string };

/** Save the grey Ads manager's customer id (10 digits; the grey Google account must be connected). */
export async function savePlatformAdsManagerAction(managerCustomerId: string): Promise<Result> {
  try {
    await requireAdmin();
  } catch {
    return { ok: false, error: "Only admins can change the platform account" };
  }
  try {
    await savePlatformAdsManager(String(managerCustomerId ?? ""));
  } catch (err) {
    if (err instanceof PlatformConnectionError) {
      return { ok: false, error: "Connect the platform Google account first" };
    }
    return { ok: false, error: err instanceof Error ? err.message : "Couldn't save the Ads manager" };
  }
  // The resolver's grey Ads step reads it fresh; cached tokens are per login.
  clearAgencyGoogleCache();
  await reconcileAfterFix(PLATFORM_FIX_SELECTORS);
  revalidatePath("/admin/agencies");
  return { ok: true };
}
