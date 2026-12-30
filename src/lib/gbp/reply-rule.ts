// Which reviews get their reply posted by itself. No imports, so the scheduler and the pages that
// explain the rule read the same one.
export type ReplyRule = { replyMode: "MANUAL" | "AUTO_DRAFT" | "AUTO_POST"; autoPostMinStars: number; negativeThreshold: number };

/** Guardrail: auto-post only in AUTO_POST mode, at/above minStars, and strictly
 *  above the negative threshold. Negatives are never auto-posted. */
export function canAutoPost(stars: number, cfg: ReplyRule): boolean {
  return cfg.replyMode === "AUTO_POST" && stars >= cfg.autoPostMinStars && stars > cfg.negativeThreshold;
}

/** What happens to the reply of a new review: posted, drafted for approval, or left to a person. */
export type ReplyOutcome = "post" | "draft" | "hand";

export function replyOutcome(stars: number, cfg: ReplyRule): ReplyOutcome {
  if (cfg.replyMode === "MANUAL") return "hand";
  return canAutoPost(stars, cfg) ? "post" : "draft";
}
