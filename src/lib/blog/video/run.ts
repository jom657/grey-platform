import prisma from "@/lib/prisma";
import { runSidecarPrompt } from "@/lib/agents/skills/sidecar";
import { buildClientContextFromBrain } from "@/lib/clients/brain-context";
import { markRenderStarted } from "@/lib/blog/video/job";

/**
 * One client-video-pack run on the sidecar, with the client's AI Context on top
 * (the same way Automations runs inject it). Resolves with the agent's last line.
 */
export async function executeClaudeCodeSkillPrompt(jobId: string, clientAccountId: string, prompt: string): Promise<string> {
  const client = await prisma.clientAccount.findUnique({ where: { id: clientAccountId }, select: { brain: true, aiContext: true } });
  const ctx = buildClientContextFromBrain(client?.brain, null) || client?.aiContext?.trim() || "";
  return runSidecarPrompt({
    runId: jobId,
    skillName: "client-video-pack",
    usage: { clientAccountId },
    prompt: ctx ? `# Client context\n\n${ctx}\n\n---\n\n${prompt}` : prompt,
    onFrame: (frame) => {
      // The render started after any wait in the sidecar's video queue.
      if ((frame as { type?: string }).type === "dequeued") void markRenderStarted(jobId).catch(() => undefined);
    },
  });
}
