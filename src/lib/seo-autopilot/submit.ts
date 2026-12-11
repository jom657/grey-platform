// The agent's side of a scan: read the candidates (seo_fix_run_context) and
// hand back drafts (seo_fix_submit). Only candidate keys stored on the scan are
// accepted; every draft goes through validate.ts. First attempt: any invalid
// draft rejects the batch so the agent can fix it. Second attempt: valid
// drafts are stored, invalid ones dropped.
import type { Prisma, SeoFixType, SeoSkipReason } from "@prisma/client";
import prisma from "@/lib/prisma";
import { buildClientContext } from "@/lib/clients/brain-context";
import { readServiceList } from "@/lib/clients/service-list";
import { parseServiceArea, stateFromAddress } from "@/lib/photos/service-area";
import type { Candidate } from "./select";
import {
  validateRefreshDraft,
  validateSchemaDraft,
  validateTitleMeta,
  type Facts,
  type RefreshDraft,
  type SchemaDraft,
  type TitleMetaDraft,
} from "./validate";

export type RunContext = {
  scanId: string;
  clientName: string;
  services: string[];
  cities: string[];
  facts: Facts;
  brain: string;
  recentSkips: { type: SeoFixType; reason: SeoSkipReason | null; note: string | null; pageUrl: string }[];
  candidates: Candidate[];
};

export type SubmitItem = { key: string } & (
  | { titleMeta: TitleMetaDraft; schema?: never; refresh?: never }
  | { schema: SchemaDraft; titleMeta?: never; refresh?: never }
  | { refresh: RefreshDraft; titleMeta?: never; schema?: never }
);

export class SeoSubmitError extends Error {
  errors: { key: string; errors: string[] }[];
  constructor(errors: { key: string; errors: string[] }[]) {
    super(
      `Some drafts failed the app's checks. Fix only these items and submit again.\n${errors
        .map((x) => `- ${x.key}: ${x.errors.join("; ")}`)
        .join("\n")}`
    );
    this.errors = errors;
  }
}

const TIME = /\d{1,2}(:\d{2})?\s*(am|pm)\b|\b\d{1,2}:\d{2}\b|24\/7|24 hours/i;

/** First line of the client's context that states opening hours (a time or 24/7), if any. */
export function findHours(...texts: (string | null | undefined)[]): string | null {
  for (const t of texts) {
    for (const line of (t ?? "").split("\n")) {
      const l = line.replace(/^[\s#-]+/, "").trim();
      if (/\b(hours|open)\b/i.test(l) && TIME.test(l)) return l.slice(0, 160);
    }
  }
  return null;
}

export async function loadClient(clientAccountId: string) {
  const client = await prisma.clientAccount.findUnique({
    where: { id: clientAccountId },
    select: { businessName: true, phone: true, address: true, website: true, serviceArea: true, brain: true, aiContext: true },
  });
  if (!client) throw new Error("Client not found");
  const brain = (await buildClientContext(clientAccountId)).trim();
  const facts: Facts = {
    businessName: client.businessName,
    phone: client.phone,
    address: client.address,
    website: client.website,
    hours: findHours(brain, client.aiContext),
  };
  return {
    client,
    brain,
    facts,
    services: readServiceList(client),
    cities: parseServiceArea(client.serviceArea, stateFromAddress(client.address)).map((c) => c.city),
  };
}

async function loadRunningScan(clientAccountId: string, scanId: string) {
  const scan = await prisma.seoScan.findUnique({ where: { id: scanId } });
  if (!scan || scan.clientAccountId !== clientAccountId || scan.kind !== "SCAN") throw new Error("Scan not found or finished");
  return scan;
}

export async function buildSeoRunContext(clientAccountId: string, scanId: string): Promise<RunContext> {
  const scan = await loadRunningScan(clientAccountId, scanId);
  if (scan.status !== "RUNNING") throw new Error("Scan not found or finished");
  const { client, brain, facts, services, cities } = await loadClient(clientAccountId);
  const skips = await prisma.seoFix.findMany({
    where: { clientAccountId, status: "SKIPPED" },
    orderBy: { updatedAt: "desc" },
    take: 20,
    select: { type: true, skipReason: true, skipNote: true, pageUrl: true },
  });
  return {
    scanId,
    clientName: client.businessName,
    services,
    cities,
    facts,
    brain,
    recentSkips: skips.map((s) => ({ type: s.type, reason: s.skipReason, note: s.skipNote, pageUrl: s.pageUrl })),
    candidates: ((scan.candidates ?? []) as unknown as Candidate[]).filter((c) => c.type !== "CHECK_INDEXING"),
  };
}

const KIND: Record<string, "titleMeta" | "schema" | "refresh"> = { TITLE_META: "titleMeta", SCHEMA: "schema", REFRESH: "refresh" };

/** The feature's own checks for one draft of a fix type. Shared by the scan submit and the agent action. */
export function validateDraft(type: string, draft: Record<string, unknown>, query: string | null, facts: Facts): string[] {
  if (type === "TITLE_META") return validateTitleMeta(draft as TitleMetaDraft, { query });
  if (type === "SCHEMA") return validateSchemaDraft(draft as SchemaDraft, facts);
  return validateRefreshDraft(draft as RefreshDraft);
}

/** Validate one draft against its candidate. Returns [draft, errors]. */
export function checkItem(item: SubmitItem, cand: Candidate, facts: Facts): [Record<string, unknown> | null, string[]] {
  const want = KIND[cand.type];
  const draft = (item as Record<string, unknown>)[want] as Record<string, unknown> | undefined;
  if (!want || !draft) return [null, [`${cand.type} expects a ${want ?? "different"} draft`]];
  return [draft, validateDraft(cand.type, draft, cand.query, facts)];
}

export async function submitSeoFixes(
  clientAccountId: string,
  scanId: string,
  items: SubmitItem[]
): Promise<{ added: number; dropped: string[] }> {
  const scan = await loadRunningScan(clientAccountId, scanId);
  if (scan.status !== "RUNNING") throw new Error("These fixes were already submitted for this scan.");
  const { facts, brain } = await loadClient(clientAccountId);
  const byKey = new Map(((scan.candidates ?? []) as unknown as Candidate[]).map((c) => [c.key, c]));

  const dropped: string[] = [];
  const invalid: { key: string; errors: string[] }[] = [];
  const valid: { cand: Candidate; draft: Record<string, unknown> }[] = [];
  const seen = new Set<string>();
  for (const item of items) {
    const cand = byKey.get(item.key);
    if (!cand || seen.has(item.key)) {
      dropped.push(item.key);
      continue;
    }
    seen.add(item.key);
    const [draft, errors] = checkItem(item, cand, facts);
    if (errors.length || !draft) invalid.push({ key: item.key, errors });
    else valid.push({ cand, draft });
  }

  const attempt = scan.submitAttempts + 1;
  if (invalid.length && attempt === 1) {
    await prisma.seoScan.update({ where: { id: scanId }, data: { submitAttempts: 1 } });
    throw new SeoSubmitError(invalid);
  }
  dropped.push(...invalid.map((i) => i.key));

  const thin = brain.length === 0;
  await prisma.$transaction(async (tx) => {
    if (valid.length) {
      // skipDuplicates + the partial unique index (one OPEN fix per page + type)
      // keep overlapping scans from queueing the same fix twice.
      await tx.seoFix.createMany({
        skipDuplicates: true,
        data: valid.map(({ cand, draft }) => ({
          clientAccountId,
          scanId,
          type: cand.type,
          pageUrl: cand.pageUrl,
          pageUrlRaw: cand.pageUrlRaw,
          query: cand.query,
          evidence: { ...cand.evidence, ...(thin ? { thinContext: true } : {}) } as Prisma.InputJsonValue,
          // Refresh fixes keep the page text so Regenerate can work from it.
          current: { ...cand.current, ...(cand.type === "REFRESH" && cand.pageText ? { pageText: cand.pageText } : {}) } as Prisma.InputJsonValue,
          draft: draft as Prisma.InputJsonValue,
          expectedGain: cand.expectedGain,
          gainLabel: cand.gainLabel,
          plugin: cand.plugin,
        })),
      });
    }
    await tx.seoScan.update({
      where: { id: scanId },
      data: {
        status: "DONE",
        submitAttempts: attempt,
        message: `${valid.length} fixes${dropped.length ? ` (${dropped.length} dropped)` : ""}`,
        finishedAt: new Date(),
      },
    });
  });
  return { added: valid.length, dropped };
}
