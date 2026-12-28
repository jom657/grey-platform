"use server";

// "Link matching accounts" on an agency's Onboarding row (/admin/agencies).
// ADMIN or MANAGER only. The first action only reads (what could be linked);
// the second links what the team ticked, re-checked on the server.
import { revalidatePath } from "next/cache";
import { auth } from "@/lib/auth";
import prisma from "@/lib/prisma";
import {
  LINK_SERVICES,
  applyAccountLinks,
  proposeAccountLinks,
  type LinkPick,
  type LinkProposals,
  type LinkResult,
  type LinkService,
} from "@/lib/agencies/link-matching";

type Refused = { ok: false; error: string };
const MAX_PICKS = 500;

async function allowedAgency(agencyId: string): Promise<{ id: string } | Refused> {
  const session = await auth();
  if (!session?.user?.id) return { ok: false, error: "Sign in first" };
  const user = await prisma.user.findUnique({ where: { id: session.user.id }, select: { role: true } });
  if (user?.role !== "ADMIN" && user?.role !== "MANAGER") return { ok: false, error: "Only an admin or manager can do this" };
  if (typeof agencyId !== "string" || !agencyId) return { ok: false, error: "Agency not found" };
  const agency = await prisma.agency.findUnique({ where: { id: agencyId }, select: { id: true } });
  return agency ?? { ok: false, error: "Agency not found" };
}

/** What could be linked for this agency's clients. Links nothing. */
export async function findMatchingAccounts(agencyId: string): Promise<({ ok: true } & LinkProposals) | Refused> {
  const agency = await allowedAgency(agencyId);
  if ("ok" in agency) return agency;
  try {
    return { ok: true, ...(await proposeAccountLinks(agency.id)) };
  } catch (err) {
    console.error("[onboarding-links]", err instanceof Error ? err.message : err);
    return { ok: false, error: "Couldn't read the accounts. Try again." };
  }
}

/** Link the ticked accounts. */
export async function linkMatchingAccounts(agencyId: string, picks: LinkPick[]): Promise<({ ok: true } & LinkResult) | Refused> {
  const agency = await allowedAgency(agencyId);
  if ("ok" in agency) return agency;
  const clean: LinkPick[] = (Array.isArray(picks) ? picks : [])
    .filter(
      (p): p is LinkPick =>
        !!p &&
        typeof p.clientId === "string" &&
        p.clientId.length > 0 &&
        p.clientId.length <= 64 &&
        typeof p.id === "string" &&
        p.id.length > 0 &&
        p.id.length <= 300 &&
        LINK_SERVICES.includes(p.service as LinkService),
    )
    .slice(0, MAX_PICKS)
    .map((p) => ({ clientId: p.clientId, service: p.service, id: p.id }));
  if (clean.length === 0) return { ok: false, error: "Tick at least one account to link" };
  try {
    const result = await applyAccountLinks(agency.id, clean);
    revalidatePath("/admin/agencies");
    return { ok: true, ...result };
  } catch (err) {
    console.error("[onboarding-links]", err instanceof Error ? err.message : err);
    return { ok: false, error: "Couldn't link the accounts. Try again." };
  }
}
