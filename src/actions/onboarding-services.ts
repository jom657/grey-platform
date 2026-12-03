"use server";

import { revalidatePath } from "next/cache";
import { auth } from "@/lib/auth";
import prisma from "@/lib/prisma";

const SERVICES = ["GOOGLE_ADS", "LSA"] as const;
type UnusableService = (typeof SERVICES)[number];

/** Mark a client's Google Ads or LSA "not used" (or used again). ADMIN or MANAGER only. */
export async function setServiceUnused(
  clientAccountId: string,
  service: UnusableService,
  unused: boolean,
): Promise<{ ok: true } | { ok: false; error: string }> {
  const session = await auth();
  if (!session?.user?.id) return { ok: false, error: "Sign in first" };
  const user = await prisma.user.findUnique({ where: { id: session.user.id }, select: { role: true } });
  if (user?.role !== "ADMIN" && user?.role !== "MANAGER") return { ok: false, error: "Only an admin or manager can change this" };

  if (typeof clientAccountId !== "string" || !clientAccountId) return { ok: false, error: "Client is required" };
  if (!SERVICES.includes(service)) return { ok: false, error: "Only Google Ads and LSA can be marked not used" };
  if (typeof unused !== "boolean") return { ok: false, error: "Invalid value" };

  const client = await prisma.clientAccount.findUnique({ where: { id: clientAccountId }, select: { id: true, unusedServices: true } });
  if (!client) return { ok: false, error: "Client not found" };

  const rest = client.unusedServices.filter((s) => s !== service);
  await prisma.clientAccount.update({
    where: { id: clientAccountId },
    data: { unusedServices: unused ? [...rest, service] : rest },
  });
  revalidatePath("/health/onboarding");
  return { ok: true };
}
