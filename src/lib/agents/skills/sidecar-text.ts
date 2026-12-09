// One-shot text from Claude on the sidecar (the agency's Max subscription), for automated
// AI calls that used to go through a paid API provider. No API fallback: callers keep
// their own safe fallback (skip, template, or an error) when this throws.
import { randomUUID } from "node:crypto";
import { runSidecarPrompt } from "./sidecar";

export async function sidecarText(opts: { label: string; system: string; user: string; usage?: Parameters<typeof runSidecarPrompt>[0]["usage"] }): Promise<string> {
  const out = await runSidecarPrompt({
    runId: `${opts.label}-${randomUUID()}`,
    skillName: opts.label,
    ...(opts.usage ? { usage: opts.usage } : {}),
    prompt: `${opts.system.trim()}\n\n---\n\n${opts.user}`,
  });
  return out.trim();
}
