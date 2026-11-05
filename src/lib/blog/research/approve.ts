// kw-weakness-finder Steps 8-9, after the team's APPROVE. MagnetOS is the tracker
// (replaces the SEO sheet "Blogs" tab): Tier 1 → writing queue, Tier 2 → parked
// (entity-stack ideas, tracked but never written as blog posts).
import prisma from "@/lib/prisma";
import { createBoardTask } from "@/lib/blog/board";
import { notifyDiscord } from "@/lib/notifications/discord";
import type { ResearchRow, ResearchSummary } from "@/lib/blog/research/score";
import { createTopicsFromRows } from "@/lib/blog/research/queue";

const msg = (e: unknown) => (e instanceof Error ? e.message : String(e));

export async function approveResearch(id: string, keywords: string[], userId: string) {
  const research = await prisma.blogKeywordResearch.findUnique({
    where: { id },
    select: { id: true, clientAccountId: true, status: true, rows: true, summary: true },
  });
  if (!research) throw new Error("Research not found");
  const claim = await prisma.blogKeywordResearch.updateMany({
    where: { id, status: "PENDING_APPROVAL" },
    data: { status: "APPROVED", decidedById: userId, decidedAt: new Date() },
  });
  if (claim.count !== 1) throw new Error("This keyword list was already approved or rejected");

  const pick = new Set(keywords.map((k) => k.toLowerCase()));
  // A row that couldn't be scored is SKIP with a `skipped` reason: the team can still keep it.
  const rows = (research.rows as ResearchRow[]).filter((r) => (r.tier !== "SKIP" || r.skipped) && pick.has(r.keyword.toLowerCase()));
  const tier1 = rows.filter((r) => r.tier === "TIER_1");
  const tier2 = rows.filter((r) => r.tier !== "TIER_1");

  // Tier 1 → queue (in order), Tier 2 → parked.
  await createTopicsFromRows({ clientAccountId: research.clientAccountId, researchId: research.id, rows, createdById: userId, includeUnscored: true });

  const client = await prisma.clientAccount.findUnique({
    where: { id: research.clientAccountId },
    select: { businessName: true, project: { select: { id: true } } },
  });

  const summary = research.summary as ResearchSummary;
  const steps = { task: "" };
  if (!client?.project) steps.task = "Skipped: no project linked to this client";
  else {
    try {
      await createBoardTask({
        projectId: client.project.id,
        title: `Keyword research: ${client.businessName} (${new Date().toISOString().slice(0, 10)})`,
        description: [
          `${summary.tier1} Tier 1, ${summary.tier2} Tier 2, ${summary.skip} skipped.`,
          `Queued for writing: ${tier1.map((r) => r.keyword).join(", ") || "none"}.`,
          tier2.length ? `Parked (Tier 2, entity stack): ${tier2.map((r) => r.keyword).join(", ")}.` : "",
          ...summary.patterns,
          `Tracker: ${process.env.NEXT_PUBLIC_APP_URL ?? ""}/projects/${client.project.id}?tab=content`,
        ]
          .filter(Boolean)
          .join("\n"),
        column: "done",
      });
      steps.task = "Task created";
    } catch (e) {
      steps.task = `Failed: ${msg(e)}`;
    }
  }

  await prisma.blogKeywordResearch.update({ where: { id }, data: { steps } });
  await notifyDiscord("blog-syndication", {
    content: `Keywords approved for ${client?.businessName ?? "client"}: ${tier1.length} queued for writing, ${tier2.length} parked (Tier 2). Task: ${steps.task}.`,
  });
  return { queued: tier1.length, parked: tier2.length, steps };
}
