// Video editor run lifecycle. Each team message is one turn: a fresh `claude -p` on
// the sidecar (workspace "video-editor") that edits the same project folder and
// delivers a new version. One run per project at a time; messages sent meanwhile
// stay pending (USER rows with no runId) and run together as the next turn.
import { createHash, randomBytes } from "crypto";
import type { VideoRun } from "@prisma/client";
import prisma from "@/lib/prisma";
import { publicAppUrl } from "@/lib/app-url";
import { runSidecarPrompt } from "@/lib/agents/skills/sidecar";
import { broadcastRunEvent } from "@/lib/agents/skills/run-broadcaster";
import { buildClientContextFromBrain } from "@/lib/clients/brain-context";
import { notifyDiscord } from "@/lib/notifications/discord";
import { checkRunAllowed } from "@/lib/video-editor/limits";
import { buildEditorPrompt } from "@/lib/video-editor/prompt";
import { readBlogPostReference, readReferencePage } from "@/lib/video-editor/reference";
import { resolveClientBrand } from "@/lib/video-editor/brand";
import type { Workflow } from "@/lib/video-editor/presets";
import type { SourceFile } from "@/lib/video-editor/sources";

export const RUN_TOKEN_TTL_MS = 90 * 60 * 1000;
const QUEUED_MAX_MS = 3 * 60 * 60 * 1000;
const studioTimeoutMs = () => Number(process.env.STUDIO_RUN_TIMEOUT_MS ?? 3_600_000);
export const STALE_ERROR = "The run stopped responding (sidecar restart or timeout)";
const USAGE_LIMIT = "Claude usage limit reached, try later";

export class VideoEditorError extends Error {}

const msg = (e: unknown) => (e instanceof Error ? e.message : String(e));
export const hashToken = (t: string) => createHash("sha256").update(t).digest("hex");

export function isRunStale(r: Pick<VideoRun, "status" | "createdAt" | "renderStartedAt">, now = new Date()): boolean {
  if (r.status !== "RUNNING") return false;
  if (r.renderStartedAt) return now.getTime() - new Date(r.renderStartedAt).getTime() > studioTimeoutMs() + 10 * 60 * 1000;
  return now.getTime() - new Date(r.createdAt).getTime() > QUEUED_MAX_MS;
}

/** Fail runs that stopped responding (sidecar restart, timeout) so the project can run again. */
export async function sweepStaleRuns(projectId: string): Promise<void> {
  const running = await prisma.videoRun.findMany({ where: { projectId, status: "RUNNING" } });
  for (const r of running) if (isRunStale(r)) await finishRun(r.id, `ERROR: ${STALE_ERROR}`);
}

export async function submitTurn(
  projectId: string,
  opts: { userId: string; message: string; kind?: "EDIT" | "FINAL" }
): Promise<{ started: boolean; runId?: string; pending?: boolean }> {
  await sweepStaleRuns(projectId);
  await prisma.videoMessage.create({ data: { projectId, role: "USER", content: opts.message, createdById: opts.userId } });
  const active = await prisma.videoRun.findFirst({ where: { projectId, status: "RUNNING" } });
  if (active) return { started: false, pending: true };
  const runId = await startRun(projectId, opts.kind ?? "EDIT", opts.userId);
  return runId ? { started: true, runId } : { started: false, pending: true };
}

/**
 * Starts a run for every pending message (refused when paused / at the cap).
 * Returns null when another run claimed the project first: the messages stay
 * pending and that run picks them up when it finishes.
 */
export async function startRun(projectId: string, kind: "EDIT" | "FINAL", userId: string | null): Promise<string | null> {
  const allowed = await checkRunAllowed();
  if (!allowed.ok) throw new VideoEditorError(allowed.reason);
  let appUrl: string;
  try {
    appUrl = publicAppUrl();
  } catch (e) {
    throw new VideoEditorError(msg(e));
  }
  const project = await loadProject(projectId);
  if (!project) throw new VideoEditorError("Video project not found");

  // Atomic claim: one run per project, even when two turns start at the same moment.
  const claim = await prisma.videoProject.updateMany({
    where: { id: projectId, status: { not: "RUNNING" } },
    data: { status: "RUNNING", lastRunAt: new Date() },
  });
  if (!claim.count) return null;
  try {
    return await launchRun(project, appUrl, kind, userId);
  } catch (e) {
    await prisma.videoProject.update({ where: { id: projectId }, data: { status: "FAILED" } }).catch(() => undefined);
    throw e;
  }
}

type ProjectWithPreset = NonNullable<Awaited<ReturnType<typeof loadProject>>>;
const loadProject = (id: string) => prisma.videoProject.findUnique({ where: { id }, include: { preset: true } });

async function launchRun(project: ProjectWithPreset, appUrl: string, kind: "EDIT" | "FINAL", userId: string | null): Promise<string> {
  const projectId = project.id;

  const [sources, messages, latest, backup] = await Promise.all([
    prisma.videoSource.findMany({ where: { projectId, included: true } }),
    prisma.videoMessage.findMany({ where: { projectId }, orderBy: { createdAt: "asc" } }),
    prisma.videoVersion.findFirst({ where: { projectId }, orderBy: { number: "desc" } }),
    prisma.videoVersion.findFirst({ where: { projectId, backupDriveFileId: { not: null } }, orderBy: { number: "desc" } }),
  ]);
  const pending = messages.filter((m) => m.role === "USER" && !m.runId);
  const history = messages.filter((m) => !pending.includes(m));

  const token = randomBytes(24).toString("hex");
  const run = await prisma.videoRun.create({
    data: {
      projectId,
      kind,
      status: "RUNNING",
      tokenHash: hashToken(token),
      tokenExpiresAt: new Date(Date.now() + RUN_TOKEN_TTL_MS),
      requestedById: userId,
    },
  });
  if (pending.length)
    await prisma.videoMessage.updateMany({ where: { id: { in: pending.map((m) => m.id) } }, data: { runId: run.id } });

  let clientContext: string | null = null;
  if (project.clientAccountId) {
    const c = await prisma.clientAccount.findUnique({ where: { id: project.clientAccountId }, select: { brain: true, aiContext: true } });
    clientContext = buildClientContextFromBrain(c?.brain, null) || c?.aiContext?.trim() || null;
  }
  const brand = project.clientAccountId ? await resolveClientBrand(project.clientAccountId, { detect: true }).catch(() => null) : null;
  if (brand?.detectFailed && brand.website)
    await prisma.videoMessage
      .create({
        data: {
          projectId,
          role: "SYSTEM",
          content: `Couldn't read the brand from ${brand.website}; add the logo and brand colours in the project's Client Details.`,
          runId: run.id,
        },
      })
      .catch(() => undefined);
  const settings = (project.settings ?? {}) as Record<string, unknown>;
  const blogPost = project.blogPostId
    ? await prisma.blogPost.findUnique({ where: { id: project.blogPostId }, select: { title: true } }).catch(() => null)
    : null;
  const referencePage = project.blogPostId
    ? await readBlogPostReference(project.blogPostId)
    : project.referenceUrl
      ? await readReferencePage(project.referenceUrl, project.clientAccountId).catch(() => null)
      : null;
  if ((project.referenceUrl || project.blogPostId) && !referencePage)
    await prisma.videoMessage
      .create({ data: { projectId, role: "SYSTEM", content: "MagnetOS couldn't read the reference page. Paste its text here if the run needs it.", runId: run.id } })
      .catch(() => undefined);
  const prompt = buildEditorPrompt({
    projectId,
    runId: run.id,
    kind,
    appUrl,
    token,
    title: project.title,
    preset: project.preset
      ? { name: project.preset.name, workflow: project.preset.workflow as Workflow, instructions: project.preset.instructions }
      : null,
    settings: {
      aspectRatio: String(settings.aspectRatio ?? "16:9"),
      targetSeconds: typeof settings.targetSeconds === "number" ? settings.targetSeconds : null,
      style: typeof settings.style === "string" && settings.style ? settings.style : null,
      captionStyle: typeof settings.captionStyle === "string" && settings.captionStyle ? settings.captionStyle : null,
      music: settings.music !== false,
    },
    projectInstructions: project.instructions,
    referenceUrl: project.blogPostId ? null : project.referenceUrl,
    blogPostTitle: blogPost?.title ?? null,
    allowPaid: project.allowPaid,
    clientContext,
    nextVersion: (latest?.number ?? 0) + 1,
    latestBackupUrl: backup ? `${appUrl.replace(/\/$/, "")}/api/video/runs/${run.id}/backup?t=${token}` : null,
    clientDrive: !!project.clientDriveFolderId,
    referencePage,
    brand,
    sources: sources.map(
      (s): SourceFile => ({
        driveFileId: s.driveFileId,
        name: s.name,
        mimeType: s.mimeType,
        sizeBytes: Number(s.sizeBytes),
        kind: s.kind as SourceFile["kind"],
        folder: s.folder,
      })
    ),
    thread: history.map((m) => ({ role: m.role, content: m.content })),
    message: pending.map((m) => m.content).join("\n\n") || "Continue.",
  });
  void executeRun(run.id, projectId, prompt);
  return run.id;
}

async function onFrame(runId: string, projectId: string, frame: object) {
  broadcastRunEvent(runId, frame);
  const f = frame as { type?: string; ahead?: number };
  try {
    if (f.type === "queued")
      await prisma.videoMessage.create({ data: { projectId, role: "SYSTEM", content: `Queued, ${f.ahead ?? 1} ahead`, runId } });
    if (f.type === "dequeued") {
      const now = new Date();
      await prisma.videoRun.update({
        where: { id: runId },
        data: { renderStartedAt: now, tokenExpiresAt: new Date(now.getTime() + RUN_TOKEN_TTL_MS) },
      });
    }
  } catch {
    /* bookkeeping only */
  }
}

async function executeRun(runId: string, projectId: string, prompt: string) {
  let outcome: string;
  try {
    outcome = await runSidecarPrompt({
      runId,
      skillName: "video-editor",
      workspace: "video-editor",
      projectId,
      prompt,
      onFrame: (frame) => void onFrame(runId, projectId, frame),
    });
  } catch (e) {
    outcome = `ERROR: ${msg(e)}`;
  }
  await finishRun(runId, outcome).catch((e) => console.error("[video-editor] finishRun failed", e));
}

function readError(outcome: string): string {
  const text = outcome.replace(/^[\s\S]*?ERROR:\s*/, "").trim() || "The run failed";
  return /usage limit|rate_limit|out of extra usage/i.test(outcome) ? USAGE_LIMIT : text.slice(0, 2000);
}

/** Records the run's outcome, then starts the next turn if messages are waiting. */
export async function finishRun(runId: string, outcome: string): Promise<void> {
  const run = await prisma.videoRun.findUnique({ where: { id: runId } });
  if (!run || run.status !== "RUNNING") return;
  const lastLine = outcome.trim().split("\n").filter(Boolean).pop() ?? "";
  const delivered = await prisma.videoVersion.findFirst({ where: { runId } });
  let ok = /^OK\b/.test(lastLine) && !!delivered;
  let error: string | null = null;
  if (!ok) error = /^OK\b/.test(lastLine) ? "The agent finished without delivering a version" : readError(outcome);

  const claimed = await prisma.videoRun.updateMany({
    where: { id: runId, status: "RUNNING" },
    data: {
      status: ok ? "DONE" : "FAILED",
      summary: ok ? outcome.trim().slice(0, 8000) : null,
      error,
      tokenHash: null,
      finishedAt: new Date(),
    },
  });
  if (!claimed.count) return; // finished concurrently
  ok = ok && claimed.count > 0;

  const reply = ok ? outcome.trim().replace(/\n?OK\b[^\n]*$/, "").trim() || lastLine : `Run failed: ${error}`;
  await prisma.videoMessage.create({ data: { projectId: run.projectId, role: "ASSISTANT", content: reply, runId } });
  const project = await prisma.videoProject.update({
    where: { id: run.projectId },
    data: { status: ok ? "IDLE" : "FAILED" },
  });

  const appUrl = (process.env.NEXT_PUBLIC_APP_URL ?? "").replace(/\/$/, "");
  void notifyDiscord("video-editor", {
    embeds: [
      {
        title: `${ok ? "Video ready" : "Video run failed"}: ${project.title}`,
        description: (ok ? lastLine.replace(/^OK\s*/, "") : error ?? "").slice(0, 300),
        url: `${appUrl}/tools/video/${run.projectId}`,
        color: ok ? 0x22c55e : 0xef4444,
      },
    ],
  }).catch(() => undefined);

  const pending = await prisma.videoMessage.findFirst({ where: { projectId: run.projectId, role: "USER", runId: null } });
  if (!pending) return;
  try {
    await startRun(run.projectId, "EDIT", pending.createdById ?? null);
  } catch (e) {
    await prisma.videoMessage.create({
      data: { projectId: run.projectId, role: "SYSTEM", content: `Your next message is waiting: ${msg(e)}` },
    });
  }
}

/** The run behind a run-scoped URL, or null when the token is wrong, expired or used. */
export async function runForToken(runId: string, token: string | null): Promise<VideoRun | null> {
  if (!token) return null;
  const run = await prisma.videoRun.findUnique({ where: { id: runId } });
  if (!run || run.status !== "RUNNING" || !run.tokenHash || !run.tokenExpiresAt) return null;
  if (new Date(run.tokenExpiresAt).getTime() < Date.now() || run.tokenHash !== hashToken(token)) return null;
  return run;
}
