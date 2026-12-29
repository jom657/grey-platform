// The platform's client for the sidecar's POST /platform/website: one build step, sent and read like an
// agent run (src/lib/agency-agents/sidecar-run.ts). The builder gets no run token and no MCP address.
// The types here are the format the sidecar has to follow.
import { sidecarPost, sidecarRefusal } from "@/lib/agents/skills/sidecar-request";
import { readSidecarStream, withSidecarAbortErrors } from "@/lib/agents/skills/sidecar-stream";
import { RunRefusedError, type AgentRunResult } from "@/lib/agency-agents/sidecar-run";
import { isWebsiteStage, safeStagingUrl, type WebsiteStage } from "@/lib/websites/stages";
import type { WebsiteUser } from "@/lib/websites/access";

export type BuilderRequest = {
  runId: string;
  buildId: string;
  agencyId: string;
  clientAccountId: string;
  access: "TEAM";
  /** Who wrote the message, for sign-offs. */
  user: Pick<WebsiteUser, "name" | "role">;
  /** `file` is the text of _CLIENT.md. */
  client: { slug: string; file: string };
  prompt: string;
  resume?: { sessionId: string; prompt: string };
};

/** The last frame of the answer. The frames before it are the same as /platform/agent's. */
export type BuilderDone = {
  type: "done";
  result: string;
  sessionId?: string;
  files: AgentRunResult["files"];
  skipped: AgentRunResult["skipped"];
  build?: { stage?: string; stagingUrl?: string };
  /** The skills release that ran. */
  version?: string;
};

export type BuilderResult = {
  result: string;
  sessionId: string | null;
  files: BuilderDone["files"];
  skipped: BuilderDone["skipped"];
  stage: WebsiteStage | null;
  stagingUrl: string | null;
};

export const WEBSITE_BUILDER_NOT_AVAILABLE = "website builder not available";

/** 25 minutes: queue + run, as for the AI agent. */
export const WEBSITE_BUILDER_TIMEOUT_MS = 1_500_000;

type RunOptions = Omit<BuilderRequest, "access"> & {
  onFrame?: (frame: object) => void;
  signal?: AbortSignal;
  timeoutMs?: number;
};

export async function runWebsiteBuilder(o: RunOptions): Promise<BuilderResult> {
  return withSidecarAbortErrors(o.signal, () => runInner(o));
}

/** The entries of a list from the builder that are objects with these texts. One bad entry must not cost the reply. */
const entriesWith = <T>(list: unknown, ...texts: string[]): T[] =>
  Array.isArray(list) ? list.filter((e) => typeof e === "object" && e !== null && texts.every((k) => typeof e[k] === "string")) : [];

async function runInner(o: RunOptions): Promise<BuilderResult> {
  // Field by field: a caller's wider object must not send anything extra.
  const request: BuilderRequest = {
    runId: o.runId,
    buildId: o.buildId,
    agencyId: o.agencyId,
    clientAccountId: o.clientAccountId,
    access: "TEAM",
    user: { name: o.user.name, role: o.user.role },
    client: { slug: o.client.slug, file: o.client.file },
    prompt: o.prompt,
    ...(o.resume ? { resume: { sessionId: o.resume.sessionId, prompt: o.resume.prompt } } : {}),
  };
  const res = await sidecarPost("/website", request, new Date(), {
    timeoutMs: o.timeoutMs ?? WEBSITE_BUILDER_TIMEOUT_MS,
    ...(o.signal ? { signal: o.signal } : {}),
  });
  if (res.status === 404) throw new RunRefusedError(WEBSITE_BUILDER_NOT_AVAILABLE);
  if (!res.ok) throw new RunRefusedError(sidecarRefusal(res));

  const done = await readSidecarStream(res, o.onFrame);
  logVersion(o.runId, done.version);
  const build = done.build as BuilderDone["build"] | null;
  return {
    result: done.result as string,
    sessionId: typeof done.sessionId === "string" ? done.sessionId : null,
    files: entriesWith<BuilderDone["files"][number]>(done.files, "name", "base64"),
    skipped: entriesWith<BuilderDone["skipped"][number]>(done.skipped, "name"),
    stage: isWebsiteStage(build?.stage) ? build.stage : null,
    stagingUrl: safeStagingUrl(build?.stagingUrl),
  };
}

/** So our team can see which skills release ran. The sidecar's text, so only a short single line. */
function logVersion(runId: string, version: unknown): void {
  if (typeof version !== "string" || !version || version.length > 100 || /[\r\n\u2028\u2029]/.test(version)) return;
  console.log(`[websites] run ${runId} used skills release ${version}`);
}
