"use server";

// Releasing a mistyped or unused client data-source id (B3 review). Team only.
import { revalidatePath } from "next/cache";
import { requireAdminOrManager } from "@/lib/agents/auth";
import {
  DataSourceIdReleaseError,
  externalIdHasData,
  releaseDataSourceId,
  type DataSourceIdService,
} from "@/lib/platform/data-source-ids";

const SERVICES: readonly DataSourceIdService[] = ["GOOGLE_GBP", "GOOGLE_ADS", "GOOGLE_GA", "GOOGLE_GSC"];

type Result = { ok: true } | { ok: false; error: string };

/**
 * Release one of a client's inactive ids that never held data, so its real owner
 * can add it. The row stays with the client (the C2 trigger forbids deleting or
 * moving it); its externalId is renamed with a "~released~" suffix.
 */
export async function releaseDataSourceIdAction(
  clientAccountId: string,
  service: DataSourceIdService,
  externalId: string,
): Promise<Result> {
  await requireAdminOrManager();
  if (!SERVICES.includes(service)) return { ok: false, error: "Unknown service" };
  try {
    await releaseDataSourceId(clientAccountId, service, externalId, (key, id) => externalIdHasData(service, key, id));
  } catch (err) {
    if (err instanceof DataSourceIdReleaseError) return { ok: false, error: err.message };
    console.error("[data-sources] release failed:", err instanceof Error ? err.message : "error");
    return { ok: false, error: "Couldn't check whether this id has data, so it wasn't released" };
  }
  revalidatePath("/analytics/clients");
  return { ok: true };
}
