// The client's access rows (spec "Data", "The client's page"): one ClientAccessItem per
// (client, item), read and written through tenantDb(agencyId) only. Verification lives in
// verify.ts; this file only creates rows, turns them off/on and resets them.
import { tenantDb } from "@/lib/tenant/db";
import { accessTargets } from "./targets";
import { ACCESS_ITEMS, ITEM_SERVICE, type AccessItemKey, type AccessState, type AccessTarget } from "./types";

export type AccessItemView = {
  item: AccessItemKey;
  state: AccessState;
  detail: string | null;
  target: AccessTarget;
  doneAt: string | null;
  skippedByClient: boolean;
  adsCustomerId: string | null;
};

type ItemRow = {
  item: string;
  state: string;
  detail: string | null;
  doneAt: Date | null;
  skippedByClient: boolean;
  adsCustomerId: string | null;
};

const serviceOf = (item: AccessItemKey) => (item === "WORDPRESS" ? null : ITEM_SERVICE[item]);

async function clientOf(agencyId: string, clientAccountId: string): Promise<{ unusedServices: string[] }> {
  const client = await tenantDb(agencyId).clientAccount.findUnique({
    where: { id: clientAccountId },
    select: { unusedServices: true },
  });
  if (!client) throw new Error("Client not found");
  return client;
}

/**
 * The offered rows, in ACCESS_ITEMS order. Missing rows are created: OFF when the service is
 * already in `unusedServices` (the board's "not used"), WAITING otherwise.
 */
export async function loadAccessItems(agencyId: string, clientAccountId: string): Promise<AccessItemView[]> {
  const db = tenantDb(agencyId);
  const client = await clientOf(agencyId, clientAccountId);
  const { offered, targets } = await accessTargets(agencyId);
  const keys = ACCESS_ITEMS.filter((k) => offered.includes(k));

  let rows = (await db.clientAccessItem.findMany({ where: { clientAccountId } })) as ItemRow[];
  const missing = keys.filter((k) => !rows.some((r) => r.item === k));
  if (missing.length) {
    await db.clientAccessItem.createMany({
      data: missing.map((item) => {
        const service = serviceOf(item);
        return { clientAccountId, item, state: service && client.unusedServices.includes(service) ? "OFF" : "WAITING" };
      }),
      skipDuplicates: true,
    });
    rows = (await db.clientAccessItem.findMany({ where: { clientAccountId } })) as ItemRow[];
  }

  return keys.flatMap((item) => {
    const r = rows.find((x) => x.item === item);
    if (!r) return [];
    return [{
      item,
      state: r.state as AccessState,
      detail: r.detail ?? null,
      target: targets[item],
      doneAt: r.doneAt ? new Date(r.doneAt).toISOString() : null,
      skippedByClient: !!r.skippedByClient,
      adsCustomerId: r.adsCustomerId ?? null,
    }];
  });
}

/** Add or remove a Google row's service in `unusedServices` (the one "not used" flag). */
async function setUnused(agencyId: string, clientAccountId: string, item: AccessItemKey, unused: boolean): Promise<void> {
  const service = serviceOf(item);
  if (!service) return;
  const { unusedServices } = await clientOf(agencyId, clientAccountId);
  const has = unusedServices.includes(service);
  if (has === unused) return;
  const next = unused ? [...unusedServices, service] : unusedServices.filter((s) => s !== service);
  await tenantDb(agencyId).clientAccount.updateMany({ where: { id: clientAccountId }, data: { unusedServices: next } });
}

async function writeRow(agencyId: string, clientAccountId: string, item: AccessItemKey, data: Record<string, unknown>, exists: boolean) {
  const db = tenantDb(agencyId);
  if (exists) await db.clientAccessItem.updateMany({ where: { clientAccountId, item }, data });
  else await db.clientAccessItem.create({ data: { clientAccountId, item, ...data } as never });
}

/**
 * "I don't use this" (client → SKIPPED, undo → WAITING) or the agency's Turn off / on
 * (OFF / WAITING). The client can't undo the agency's OFF or skip a DONE row.
 */
export async function setItemSkipped(
  agencyId: string,
  clientAccountId: string,
  item: AccessItemKey,
  skipped: boolean,
  by: "client" | "agency",
): Promise<void> {
  await clientOf(agencyId, clientAccountId);
  const row = (await tenantDb(agencyId).clientAccessItem.findFirst({ where: { clientAccountId, item } })) as ItemRow | null;
  const state = row?.state as AccessState | undefined;

  if (by === "client") {
    if (state === "OFF" || state === "DONE") return;
    if (!skipped && state !== "SKIPPED") return;
    await writeRow(agencyId, clientAccountId, item, { state: skipped ? "SKIPPED" : "WAITING", skippedByClient: skipped, detail: null }, !!row);
  } else {
    if (!skipped && state !== "OFF" && state !== "SKIPPED") return;
    await writeRow(agencyId, clientAccountId, item, { state: skipped ? "OFF" : "WAITING", skippedByClient: false, detail: null }, !!row);
  }
  await setUnused(agencyId, clientAccountId, item, skipped);
}

/**
 * The agency's Reset: back to WAITING so the client can redo the row (clears the typed Ads
 * id). Never deletes data sources or saved WordPress settings.
 */
export async function resetItem(agencyId: string, clientAccountId: string, item: AccessItemKey): Promise<void> {
  await clientOf(agencyId, clientAccountId);
  const row = await tenantDb(agencyId).clientAccessItem.findFirst({ where: { clientAccountId, item }, select: { id: true } });
  await writeRow(
    agencyId,
    clientAccountId,
    item,
    { state: "WAITING", adsCustomerId: null, detail: null, doneAt: null, checkedAt: null, skippedByClient: false },
    !!row,
  );
  // A WAITING Google row means the service is used again.
  await setUnused(agencyId, clientAccountId, item, false);
}

/** "2 of 5 done": rows the client skipped or the agency turned off don't count. */
export function accessSummary(items: Pick<AccessItemView, "state">[]): { done: number; offered: number } {
  const counted = items.filter((i) => i.state !== "SKIPPED" && i.state !== "OFF");
  return { done: counted.filter((i) => i.state === "DONE").length, offered: counted.length };
}
