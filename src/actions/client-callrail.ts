"use server";

import { revalidatePath } from "next/cache";
import { auth } from "@/lib/auth";
import prisma from "@/lib/prisma";
import { getConnectionSecrets } from "@/lib/agencies/connections";
import { listAccounts, listCompanies } from "@/lib/callrail/client";

async function requireManager(): Promise<void> {
  const session = await auth();
  const user = session?.user?.id
    ? await prisma.user.findUnique({ where: { id: session.user.id }, select: { role: true } })
    : null;
  if (user?.role !== "ADMIN" && user?.role !== "MANAGER") throw new Error("Forbidden");
}

export type CallrailCompanyOption = {
  accountId: string;
  companyId: string;
  name: string;
  accountName: string;
};

/** Every CallRail company the client's agency can reach. */
export async function listCallrailCompanies(clientAccountId: string): Promise<CallrailCompanyOption[]> {
  await requireManager();
  const client = await prisma.clientAccount.findUnique({
    where: { id: clientAccountId },
    select: { agency: { select: { id: true } } },
  });
  if (!client) throw new Error("Client not found");
  const { apiKey } = await getConnectionSecrets(client.agency.id, "CALLRAIL");
  const accounts = await listAccounts(apiKey);
  const lists = await Promise.all(
    accounts.map(async (a) =>
      (await listCompanies(apiKey, a.id)).map((c) => ({
        accountId: a.id,
        companyId: c.id,
        name: c.name,
        accountName: a.name,
      })),
    ),
  );
  return lists.flat();
}

export async function setClientCallrail(
  clientAccountId: string,
  input: { accountId: string | null; companyId: string | null; leadsEnabled: boolean },
): Promise<{ ok: true; noGroup?: boolean } | { ok: false; error: string }> {
  await requireManager();
  const client = await prisma.clientAccount.findUnique({
    where: { id: clientAccountId },
    select: {
      callrailCompanyId: true,
      callrailLeadsEnabledAt: true,
      agency: { select: { kind: true } },
      project: { select: { whatsappGroup: { select: { id: true } } } },
    },
  });
  if (!client) return { ok: false, error: "Client not found" };
  if (client.agency.kind !== "WHITE_LABEL") {
    return { ok: false, error: "CallRail leads are only for white label clients" };
  }
  if (input.leadsEnabled && !input.companyId) {
    return { ok: false, error: "Choose a CallRail company first" };
  }

  // Only calls after this time go out. It stays put across saves, and moves when
  // the company changes, so turning this on never sends a group old calls.
  const keepTime = client.callrailLeadsEnabledAt && client.callrailCompanyId === input.companyId;
  const enabledAt = !input.leadsEnabled
    ? null
    : keepTime
      ? client.callrailLeadsEnabledAt
      : new Date();

  try {
    await prisma.clientAccount.update({
      where: { id: clientAccountId },
      data: {
        callrailAccountId: input.accountId,
        callrailCompanyId: input.companyId,
        callrailLeadsEnabledAt: enabledAt,
      },
    });
  } catch (e) {
    if ((e as { code?: string }).code === "P2002") {
      return { ok: false, error: "That CallRail company is already linked to another client" };
    }
    throw e;
  }
  revalidatePath("/analytics/clients");
  return input.leadsEnabled && !client.project?.whatsappGroup ? { ok: true, noGroup: true } : { ok: true };
}
