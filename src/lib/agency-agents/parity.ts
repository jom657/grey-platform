// Parity check helpers (pure): compare a platform agent's output with the Discord agent's
// output for the same job. Used by `npm run agent:try -- --parity <slug>`.

export const PARITY_JOBS = ["onboarding-audit", "monthly-seo-report", "gbp-audit-and-posts", "social-batch", "ads-report"] as const;

const SLUG = /^[a-z0-9][a-z0-9-]{0,60}$/;

export function paritySlugOk(s: string): boolean {
  return SLUG.test(s);
}

/** `<YYYY-MM-DD>-<slug>`, the date taken in UTC. */
export function parityFolderName(now: Date, slug: string): string {
  return `${now.toISOString().slice(0, 10)}-${slug}`;
}

export type ParityMeta = {
  job: string;
  agencyName: string;
  clientAccountId: string | null;
  agentKey: string;
  channel: string;
  date: string;
  prompt: string;
};

const CHECKS = ["Correct facts", "Complete", "Format", "Would the team send it"] as const;

/**
 * The review checklist. It names the job, agent, channel and date only: the agency name, the
 * client id and the prompt text stay out of it so the sheet can be shared without client details.
 */
export function parityChecklist(meta: ParityMeta): string {
  const lines = [
    `# Parity check: ${meta.job}`,
    "",
    `Agent: ${meta.agentKey}   Channel: ${meta.channel}   Date: ${meta.date}`,
    "",
    "Compare platform.md with discord.md (the prompt is in prompt.txt).",
    "",
  ];
  for (const c of CHECKS) {
    lines.push(`## ${c}`, "", "- [ ] Same as Discord  - [ ] Platform worse  - [ ] Platform better", "", "Notes:", "");
  }
  lines.push("Verdict: match / not yet", "", "Reviewer:", "");
  return lines.join("\n");
}
