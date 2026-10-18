// kw-weakness-finder Steps 3-7: MagnetOS scores the agent's candidates against the
// live SERP, stores the table, and asks the team to APPROVE (Tools → Content → Keywords).
import prisma from "@/lib/prisma";
import { buildBlogContext } from "@/lib/blog/context";
import { BlogSubmitError } from "@/lib/blog/validate";
import { fetchOrganicTop10 } from "@/lib/blog/research/serp";
import { mcpScraperExtras } from "@/lib/serp/providers/mcp-scraper";
import { fetchQueryPositions } from "@/lib/blog/topics";
import { isDataForSeoConfigured } from "@/lib/dataforseo/client";
import { BLOG_AUTOMATION_KEY } from "@/lib/blog/constants";
import { createTopicsFromRows, pickKeyword } from "@/lib/blog/research/queue";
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

/** `service` = the client's own service (blog_run_context.services) the keyword supports. */
export type ResearchCandidate = { keyword: string; workingTitle: string; service: string };

const clean = (s: string) => s.replace(/\s*[–—]\s*/g, ", ").replace(/\s+/g, " ").trim();
const msg = (e: unknown) => (e instanceof Error ? e.message : String(e));
const NO_SIGNALS = { forum: 0, social: 0, directory: 0, weakTitle: 0, nonAuth: 0 };
const CONCURRENCY = 5; // 10-15 live SERP lookups must fit inside one sidecar run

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

/** Auto-created topics are attributed to the Blog & Social automation's owner (else the first admin). */
async function automationOwnerId(): Promise<string> {
  const a = await prisma.automation.findUnique({ where: { key: BLOG_AUTOMATION_KEY }, select: { createdById: true } });
  if (a?.createdById) return a.createdById;
  const admin = await prisma.user.findFirst({ where: { role: "ADMIN" }, select: { id: true } });
  if (!admin) throw new BlogSubmitError("No admin user to own the auto-picked topics");
  return admin.id;
}

export async function submitKeywordResearch(input: {
  clientAccountId: string;
  candidates: ResearchCandidate[];
  notes?: string | null;
}): Promise<{
  headline: string;
  researchId: string;
  table: string;
  summary: ResearchSummary;
  picked: { keyword: string; workingTitle: string; tier: string; score: number; angle: string | null } | null;
}> {
  const ctx = await buildBlogContext(input.clientAccountId);
  if (ctx.blocked) throw new BlogSubmitError(ctx.blocked);
  if (ctx.mode !== "RESEARCH" || !ctx.research)
    throw new BlogSubmitError("This run is for writing (an approved keyword is queued). Use blog_submit.");
  const research = ctx.research;
  const auto = research.autoPick;
  // A blog run never stops for missing scoring (skill: fall back to web search);
  // standalone research has nothing to offer without it.
  const scoring = isDataForSeoConfigured();
  if (!scoring && !auto) throw new BlogSubmitError("DataForSEO isn't configured (DATAFORSEO_LOGIN / DATAFORSEO_PASSWORD)");

  // Relevance: every keyword must support one of the client's own services, so
  // research can't drift into topics the business doesn't do.
  const services = new Map(ctx.services.map((s) => [s.toLowerCase(), s]));
  const seen = new Set<string>();
  const candidates = (input.candidates ?? [])
    .map((c) => ({
      keyword: clean(c.keyword ?? "").toLowerCase(),
      workingTitle: clean(c.workingTitle ?? ""),
      service: clean(c.service ?? ""),
    }))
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
    if (!services.has(c.service.toLowerCase()))
      problems.push(
        `"${c.keyword}": service ${c.service ? `"${c.service}" is not` : "is missing, it must be"} one of the client's services (${ctx.services.join(", ")}); drop keywords that fit none`
      );
  }
  if (problems.length) throw new BlogSubmitError(problems.join("; "));

  if (!auto) {
    const pending = await prisma.blogKeywordResearch.findFirst({
      where: { clientAccountId: input.clientAccountId, status: "PENDING_APPROVAL" },
      select: { id: true },
    });
    if (pending) throw new BlogSubmitError("A keyword list is already waiting for approval for this client");
  }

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
      scoring
        ? fetchOrganicTop10(c.keyword, research.location).catch((e) => ({ error: msg(e) }))
        : Promise.resolve({ error: "DataForSEO not configured" }),
      mcpScraperExtras(c.keyword),
    ]);
    const base = {
      keyword: c.keyword,
      workingTitle: c.workingTitle,
      service: services.get(c.service.toLowerCase())!,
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
  // Auto (blog run): the run picks its own keyword (blog-pipeline Step 2); the
  // list is stored already approved so nothing waits on the team.
  const picked = auto ? pickKeyword(rows) : null;
  const created = await prisma.blogKeywordResearch.create({
    data: {
      clientAccountId: input.clientAccountId,
      seedTopic: research.seedTopic,
      location: locationUsed,
      rows,
      summary,
      notes: input.notes?.trim() || null,
      ...(auto
        ? { status: "APPROVED" as const, decidedAt: new Date(), steps: { auto: true, picked: picked?.keyword ?? null } }
        : {}),
    },
    select: { id: true },
  });
  if (auto) {
    await createTopicsFromRows({
      clientAccountId: input.clientAccountId,
      researchId: created.id,
      rows,
      createdById: await automationOwnerId(),
      first: picked,
    });
  } else {
    await prisma.blogAutomationConfig.updateMany({
      where: { clientAccountId: input.clientAccountId },
      data: { manualRequestedAt: null, manualMode: null, manualSeedTopic: null },
    });
  }

  const appUrl = process.env.NEXT_PUBLIC_APP_URL ?? "http://localhost:3000";
  await notifyDiscord("blog-syndication", {
    embeds: [
      {
        title: auto
          ? `Keyword research (blog run) · ${ctx.clientName} → ${picked?.keyword ?? "no keyword"}`
          : `Keyword research · ${ctx.clientName}`,
        description: [
          "```",
          table.slice(0, 3400),
          "```",
          `**${summary.tier1} Tier 1** · ${summary.tier2} Tier 2 · ${summary.skip} skip`,
          summary.top3.length ? `Publish first: ${summary.top3.join(", ")}` : "No Tier 1 keywords",
          ...summary.patterns.map((p) => `• ${p}`),
          auto
            ? `Writing about: ${picked?.keyword ?? "—"}. The rest are in the tracker: ${appUrl}/tools/content?tab=tracker`
            : `Approve in MagnetOS: ${appUrl}/tools/content?tab=keywords`,
        ].join("\n"),
      },
    ],
  });

  if (auto && !picked) throw new BlogSubmitError("None of the candidates could be used: send 10-15 new ones");
  return {
    headline: auto
      ? `PICKED "${picked!.keyword}" (${picked!.skipped ? "unscored" : `${picked!.tier.replace("_", " ")}, score ${picked!.score}`}). Now call blog_run_context again and WRITE about it.`
      : `RESEARCH: ${summary.tier1} Tier 1 keywords awaiting approval for ${ctx.clientName}`,
    researchId: created.id,
    table,
    summary,
    picked: picked
      ? { keyword: picked.keyword, workingTitle: picked.workingTitle, tier: picked.tier, score: picked.score, angle: picked.angle }
      : null,
  };
}
