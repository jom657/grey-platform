// kw-weakness-finder Steps 3-7: MagnetOS scores the agent's candidates against the
// live SERP, stores the table, and asks the team to APPROVE (Tools → Content → Keywords).
import prisma from "@/lib/prisma";
import { buildBlogContext } from "@/lib/blog/context";
import { BlogSubmitError } from "@/lib/blog/validate";
import { fetchOrganicTop10 } from "@/lib/blog/research/serp";
import { mcpScraperExtras } from "@/lib/serp/providers/mcp-scraper";
import { fetchQueryPositions } from "@/lib/blog/topics";
import { isDataForSeoConfigured } from "@/lib/dataforseo/client";
import { notifyDiscord } from "@/lib/notifications/discord";
import {
  scoreSerp,
  tierOf,
  angleOf,
  summarizeResearch,
  formatResearchTable,
  type ResearchRow,
  type ResearchSummary,
} from "@/lib/blog/research/score";

export type ResearchCandidate = { keyword: string; workingTitle: string };

const clean = (s: string) => s.replace(/\s*[–—]\s*/g, ", ").replace(/\s+/g, " ").trim();
const msg = (e: unknown) => (e instanceof Error ? e.message : String(e));
const NO_SIGNALS = { forum: 0, social: 0, directory: 0, weakTitle: 0, nonAuth: 0 };
const CONCURRENCY = 3;

async function mapLimit<T, R>(items: T[], fn: (t: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(CONCURRENCY, items.length) }, async () => {
      while (next < items.length) {
        const i = next++;
        out[i] = await fn(items[i]);
      }
    })
  );
  return out;
}

export async function submitKeywordResearch(input: {
  clientAccountId: string;
  candidates: ResearchCandidate[];
  notes?: string | null;
}): Promise<{ headline: string; researchId: string; table: string; summary: ResearchSummary }> {
  const ctx = await buildBlogContext(input.clientAccountId);
  if (ctx.blocked) throw new BlogSubmitError(ctx.blocked);
  if (ctx.mode !== "RESEARCH" || !ctx.research)
    throw new BlogSubmitError("This run is for writing (an approved keyword is queued). Use blog_submit.");
  if (!isDataForSeoConfigured()) throw new BlogSubmitError("DataForSEO isn't configured (DATAFORSEO_LOGIN / DATAFORSEO_PASSWORD)");
  const research = ctx.research;

  const seen = new Set<string>();
  const candidates = (input.candidates ?? [])
    .map((c) => ({ keyword: clean(c.keyword ?? "").toLowerCase(), workingTitle: clean(c.workingTitle ?? "") }))
    .filter((c) => {
      if (!c.keyword || seen.has(c.keyword)) return false;
      seen.add(c.keyword);
      return true;
    });
  const problems: string[] = [];
  if (candidates.length < 10 || candidates.length > 15)
    problems.push(`send 10-15 distinct candidate keywords (got ${candidates.length})`);
  for (const c of candidates) {
    if (c.keyword.length > 100) problems.push(`"${c.keyword.slice(0, 40)}…" is too long`);
    if (c.workingTitle.length < 10 || c.workingTitle.length > 90)
      problems.push(`working title for "${c.keyword}" must be 10-90 characters`);
  }
  if (problems.length) throw new BlogSubmitError(problems.join("; "));

  const pending = await prisma.blogKeywordResearch.findFirst({
    where: { clientAccountId: input.clientAccountId, status: "PENDING_APPROVAL" },
    select: { id: true },
  });
  if (pending) throw new BlogSubmitError("A keyword list is already waiting for approval for this client");

  const client = await prisma.clientAccount.findUnique({
    where: { id: input.clientAccountId },
    select: { magnetClientId: true },
  });
  const positions = client?.magnetClientId
    ? await fetchQueryPositions(client.magnetClientId, candidates.map((c) => c.keyword)).catch(() => new Map<string, number>())
    : new Map<string, number>();

  let locationUsed = research.location ?? "United States";
  const rows: ResearchRow[] = await mapLimit(candidates, async (c): Promise<ResearchRow> => {
    const [serp, extras] = await Promise.all([
      fetchOrganicTop10(c.keyword, research.location).catch((e) => ({ error: msg(e) })),
      mcpScraperExtras(c.keyword),
    ]);
    const base = {
      keyword: c.keyword,
      workingTitle: c.workingTitle,
      currentRank: positions.get(c.keyword) ?? null,
      paa: extras?.paa ?? [],
      aiOverview: extras?.aiOverview ?? null,
    };
    if ("error" in serp)
      return { ...base, score: 0, signals: NO_SIGNALS, tier: "SKIP", angle: null, serpTop: [], skipped: `SERP error: ${serp.error}` };
    locationUsed = serp.location;
    const serpTop = serp.rows.slice(0, 5).map((r) => ({ domain: r.domain, title: r.title }));
    if (serp.rows.length === 0)
      return { ...base, score: 0, signals: NO_SIGNALS, tier: "SKIP", angle: null, serpTop, skipped: "no SERP results" };
    const { score, signals } = scoreSerp(c.keyword, serp.rows);
    const tier = tierOf(score);
    return { ...base, score, signals, tier, angle: tier === "SKIP" ? null : angleOf(c.keyword), serpTop };
  });

  const summary = summarizeResearch(rows);
  const table = formatResearchTable(rows);
  const created = await prisma.blogKeywordResearch.create({
    data: {
      clientAccountId: input.clientAccountId,
      seedTopic: research.seedTopic,
      location: locationUsed,
      rows,
      summary,
      notes: input.notes?.trim() || null,
    },
    select: { id: true },
  });
  await prisma.blogAutomationConfig.updateMany({
    where: { clientAccountId: input.clientAccountId },
    data: { manualRequestedAt: null, manualMode: null, manualSeedTopic: null },
  });

  const appUrl = process.env.NEXT_PUBLIC_APP_URL ?? "http://localhost:3000";
  await notifyDiscord("blog-syndication", {
    embeds: [
      {
        title: `Keyword research · ${ctx.clientName}`,
        description: [
          "```",
          table.slice(0, 3400),
          "```",
          `**${summary.tier1} Tier 1** · ${summary.tier2} Tier 2 · ${summary.skip} skip`,
          summary.top3.length ? `Publish first: ${summary.top3.join(", ")}` : "No Tier 1 keywords",
          ...summary.patterns.map((p) => `• ${p}`),
          `Approve in MagnetOS: ${appUrl}/tools/content?tab=keywords`,
        ].join("\n"),
      },
    ],
  });

  return {
    headline: `RESEARCH: ${summary.tier1} Tier 1 keywords awaiting approval for ${ctx.clientName}`,
    researchId: created.id,
    table,
    summary,
  };
}
