import prisma from "@/lib/prisma";
import { BLOG_AUTOMATION_KEY } from "@/lib/blog/constants";

/** Runs the Blog & Social skill for one client now (2-5 min). The caller sets and clears the manual flag. */
export async function runBlogSkillFor(clientAccountId: string, clientName: string) {
  const automation = await prisma.automation.findUnique({
    where: { key: BLOG_AUTOMATION_KEY },
    select: { id: true, skillId: true, input: true, skill: { select: { name: true } } },
  });
  if (!automation) return { ok: false, summary: "The Blog & Social automation isn't set up yet", startedAt: new Date() };
  // Dynamic import keeps the heavy executor chain out of this module's load path.
  const { runClientOnce } = await import("@/lib/automations/scheduler");
  const startedAt = new Date();
  const r = await runClientOnce({
    skillId: automation.skillId,
    skillName: automation.skill.name,
    baseInput: (automation.input ?? {}) as Record<string, unknown>,
    clientAccountId,
    clientName,
    automationId: automation.id,
  });
  return { ...r, startedAt };
}

/** A run that stored nothing: say why (sidecar unreachable, or what the agent said). */
export const sidecarMessage = (summary: string, fallback: string) =>
  /^fetch failed$|ECONNREFUSED/i.test(summary)
    ? `Couldn't reach the Claude Code sidecar at ${process.env.CLAUDE_SIDECAR_URL ?? "(CLAUDE_SIDECAR_URL unset)"}. Is it running?`
    : `${fallback} Agent said: ${summary.slice(0, 300)}`;
