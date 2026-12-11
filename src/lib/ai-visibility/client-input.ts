// What a check needs about one client: status, the agency's switch, its questions and its brand.
import prisma from "@/lib/prisma";
import { AI_VISIBILITY_FEATURE } from "@/lib/agencies/constants";
import { agencyHasFeature } from "@/lib/agencies/features";
import { brandNames, siteDomain } from "./match";
import { buildQuestions } from "./questions";
import type { AiQuestion } from "./types";

export type CheckInput = {
  status: string;
  featureOn: boolean;
  questions: AiQuestion[];
  brand: { names: string[]; domain: string | null };
  competitors: string[];
};

function competitorNames(brain: unknown): string[] {
  const list = (brain as { competitorList?: unknown } | null)?.competitorList;
  return Array.isArray(list) ? list.map((c) => (c && typeof c === "object" ? String((c as { name?: unknown }).name ?? "").trim() : "")).filter(Boolean) : [];
}

export async function loadCheckInput(clientAccountId: string): Promise<CheckInput | null> {
  const c = await prisma.clientAccount.findUnique({
    where: { id: clientAccountId },
    select: {
      status: true,
      businessName: true,
      website: true,
      brain: true,
      serviceArea: true,
      address: true,
      agency: { select: { kind: true, features: true } },
      gbpLocationLinks: { select: { title: true } },
    },
  });
  if (!c) return null;
  return {
    status: c.status,
    featureOn: agencyHasFeature(c.agency, AI_VISIBILITY_FEATURE),
    questions: buildQuestions({ brain: c.brain, serviceArea: c.serviceArea, address: c.address }),
    brand: { names: brandNames(c.businessName, c.gbpLocationLinks.map((l) => l.title)), domain: siteDomain(c.website) },
    competitors: competitorNames(c.brain),
  };
}
