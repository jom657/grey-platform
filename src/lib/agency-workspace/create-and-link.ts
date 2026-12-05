// Create and link (spec §5.3): for each ticked business, find or create the client and add
// the picked Google properties to it, one transaction per selection. agencyId comes from the
// caller's auth, never from the selections. Data-source ids are written only through
// addClientDataSourceId (one owner per id). Reaches the platform tables with @/lib/prisma:
// callers are the Add clients actions, which authorize first.
import prisma from "@/lib/prisma";
import { DataSourceIdTakenError, addClientDataSourceId, normalizeExternalId } from "@/lib/platform/data-source-ids";
import { afterClientCreated } from "@/lib/clients/post-create";
import { backfillNewSources } from "@/lib/analytics-store/backfill-kick";
import { parseReportDay } from "@/lib/clients/report-day";
import type { LoginRef } from "./lister";
import type { ServiceKey } from "./board";

export type Selection = {
  clientAccountId: string | null; // null = create new
  newClient?: { businessName: string; website: string | null; reportDay: number | null };
  picks: { service: ServiceKey; externalId: string; via: LoginRef }[];
};
export type CreateAndLinkResult = { created: number; linked: number; skipped: { businessName: string; reason: string }[] };

const NOT_AVAILABLE = "Not available to this agency";

export async function createAndLinkClients(agencyId: string, actorId: string, selections: Selection[]): Promise<CreateAndLinkResult> {
  const result: CreateAndLinkResult = { created: 0, linked: 0, skipped: [] };
  const newlyCreated: string[] = [];

  for (const sel of selections) {
    let name = sel.newClient?.businessName?.trim() ?? "";
    // An invalid reporting day is never silently dropped: skip the selection.
    let reportDay: number | null = null;
    if (!sel.clientAccountId) {
      try {
        reportDay = parseReportDay(sel.newClient?.reportDay ?? null);
      } catch {
        result.skipped.push({ businessName: name || "(unnamed)", reason: "Reporting day must be a day of the month (1-31)" });
        continue;
      }
    }
    try {
      await prisma.$transaction(async (tx) => {
        let clientId: string;
        let createdHere = false;
        if (sel.clientAccountId) {
          const c = await tx.clientAccount.findFirst({ where: { id: sel.clientAccountId, agencyId }, select: { id: true, businessName: true } });
          if (!c) {
            result.skipped.push({ businessName: name || "(unknown client)", reason: "Not this agency's client" });
            return;
          }
          clientId = c.id;
          name = c.businessName;
        } else {
          if (!name) {
            result.skipped.push({ businessName: "(unnamed)", reason: "Missing business name" });
            return;
          }
          const existing = await tx.clientAccount.findFirst({
            where: { agencyId, businessName: { equals: name, mode: "insensitive" } },
            select: { id: true },
            orderBy: { createdAt: "asc" },
          });
          if (existing) clientId = existing.id;
          else {
            const row = await tx.clientAccount.create({
              data: {
                agencyId,
                businessName: name,
                website: sel.newClient?.website?.trim() || null,
                reportDay,
              },
              select: { id: true },
            });
            clientId = row.id;
            createdHere = true;
          }
        }

        let linkedHere = 0;
        const skippedHere: CreateAndLinkResult["skipped"] = [];
        for (const pick of sel.picks) {
          if (pick.via.kind === "reporting") {
            const login = await tx.agencyGoogleLogin.findFirst({ where: { id: pick.via.loginId, agencyId, status: "CONNECTED" }, select: { id: true } });
            if (!login) {
              skippedHere.push({ businessName: name, reason: NOT_AVAILABLE });
              continue;
            }
          }
          const externalId = normalizeExternalId(pick.service, pick.externalId);
          const onThis = await tx.clientDataSourceId.findFirst({
            where: { service: pick.service, externalId, active: true, dataSource: { clientAccountId: clientId } },
            select: { id: true },
          });
          if (!onThis) {
            try {
              await addClientDataSourceId(tx, clientId, pick.service, pick.externalId);
            } catch (e) {
              if (e instanceof DataSourceIdTakenError) {
                skippedHere.push({ businessName: name, reason: "Already linked to another client" });
                continue;
              }
              throw e;
            }
            linkedHere++;
          }
          if (pick.via.kind === "reporting") {
            await tx.clientDataSource.updateMany({ where: { clientAccountId: clientId, service: pick.service }, data: { agencyLoginId: pick.via.loginId } });
          }
        }
        // Counted only once the transaction is certain to commit.
        result.skipped.push(...skippedHere);
        result.linked += linkedHere;
        if (createdHere) {
          result.created++;
          newlyCreated.push(clientId);
        }
      }, { timeout: 30_000 });
    } catch (e) {
      console.error("[add-clients] selection failed:", e instanceof Error ? e.message : e);
      result.skipped.push({ businessName: name || "(unnamed)", reason: "Something went wrong" });
    }
  }

  // After commit: Vault collection and Drive folder (both obey OUTBOUND_MODE).
  for (const id of newlyCreated) afterClientCreated(id);
  // The linked properties' 30 days of history, now (when backfills run here).
  backfillNewSources();
  console.info(`[add-clients] agency=${agencyId} actor=${actorId} created=${result.created} linked=${result.linked} skipped=${result.skipped.length}`);
  return result;
}
