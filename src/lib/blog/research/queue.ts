// Research rows → BlogTopic rows (the tracker + writing queue). Shared by the
// team's APPROVE (standalone keyword research) and the blog run's own research
// (auto-pick, so writing never waits for an approval).
import prisma from "@/lib/prisma";
import { signalsLabel, type ResearchRow } from "@/lib/blog/research/score";

export const UNSCORED_NOTE = "Picked without DataForSEO scoring";

const notesFor = (r: ResearchRow) =>
  (r.service ? `Service: ${r.service}. ` : "") +
  (r.skipped
    ? `${UNSCORED_NOTE} (${r.skipped})`
    : `${r.serpTop.slice(0, 3).map((s) => s.domain).join(", ") || "Weak SERP"} (${signalsLabel(r.signals)})`);

/**
 * The keyword a blog run writes about when nothing is queued (blog-pipeline
 * Step 2): highest-scoring Tier 1, else the best Tier 2, else (nothing could be
 * scored) the agent's first candidate, which it lists best first.
 */
export function pickKeyword(rows: ResearchRow[]): ResearchRow | null {
  const byScore = (t: ResearchRow["tier"]) => rows.filter((r) => r.tier === t).sort((a, b) => b.score - a.score)[0];
  return byScore("TIER_1") ?? byScore("TIER_2") ?? rows[0] ?? null;
}

/**
 * Tier 1 → QUEUED, Tier 2 → PARKED (entity-stack idea, never written), Skip →
 * dropped. `first` (the auto-picked keyword) goes to the top of the queue even
 * if it was Tier 2 or unscored. Returns the created topic ids by keyword.
 */
export async function createTopicsFromRows(input: {
  clientAccountId: string;
  researchId: string;
  rows: ResearchRow[];
  createdById: string;
  first?: ResearchRow | null;
  /** The team ticked keywords that couldn't be scored: keep them, parked. Automatic runs never pass this. */
  includeUnscored?: boolean;
}): Promise<Map<string, string>> {
  const { clientAccountId, researchId, createdById, first } = input;
  const rest = input.rows.filter((r) => (r.tier !== "SKIP" || (input.includeUnscored && r.skipped)) && r.keyword !== first?.keyword);
  const ordered = [...rest.filter((r) => r.tier === "TIER_1"), ...rest.filter((r) => r.tier === "TIER_2"), ...rest.filter((r) => r.tier === "SKIP")];

  const agg = await prisma.blogTopic.aggregate({
    where: { clientAccountId, status: "QUEUED" },
    _min: { position: true },
    _max: { position: true },
  });
  let position = (agg._max.position ?? -1) + 1;
  const ids = new Map<string, string>();

  const create = async (r: ResearchRow, status: "QUEUED" | "PARKED", pos: number) => {
    const t = await prisma.blogTopic.create({
      data: {
        clientAccountId,
        source: "RESEARCH",
        status,
        topic: r.workingTitle,
        keyword: r.keyword,
        notes: notesFor(r),
        angle: r.angle,
        serpScore: r.skipped ? null : r.score,
        currentRank: r.currentRank,
        paa: r.paa,
        aiOverview: r.aiOverview ?? undefined,
        researchId,
        position: pos,
        createdById,
      },
      select: { id: true },
    });
    ids.set(r.keyword, t.id);
  };

  if (first) await create(first, "QUEUED", (agg._min.position ?? 1) - 1);
  for (const r of ordered) await create(r, r.tier === "TIER_1" ? "QUEUED" : "PARKED", position++);
  return ids;
}
