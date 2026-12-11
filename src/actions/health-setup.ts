"use server";

import { auth } from "@/lib/auth";
import prisma from "@/lib/prisma";
import { onboardingMatrix } from "@/lib/platform-health/onboarding";
import { setupDetails, type SetupDetails } from "@/lib/platform-health/view";

/** The most agencies one Expand all asks for. */
const MAX_AGENCIES = 200;

/**
 * Setup to finish details for the Health page (2026-12-11): each agency's client
 * grid, capped at 10 clients, loaded when a row is first opened. One call for
 * one agency or, for Expand all, for every agency at once (one matrix read
 * either way). Team only: ADMIN, MANAGER and MEMBER, like the page.
 */
export async function loadSetupDetails(
  agencyIds: string[],
): Promise<{ ok: true; details: SetupDetails[] } | { ok: false; error: string }> {
  const session = await auth();
  if (!session?.user?.id) return { ok: false, error: "Sign in first" };
  const user = await prisma.user.findUnique({ where: { id: session.user.id }, select: { role: true } });
  if (user?.role !== "ADMIN" && user?.role !== "MANAGER" && user?.role !== "MEMBER") {
    return { ok: false, error: "Only the platform team can see this" };
  }
  if (!Array.isArray(agencyIds) || agencyIds.some((id) => typeof id !== "string" || !id)) {
    return { ok: false, error: "Invalid agencies" };
  }
  const ids = [...new Set(agencyIds)];
  if (ids.length === 0) return { ok: true, details: [] };
  if (ids.length > MAX_AGENCIES) return { ok: false, error: "Too many agencies at once" };

  const matrix = await onboardingMatrix({ agencyId: null, agencyIds: ids });
  return { ok: true, details: matrix.map(setupDetails) };
}
