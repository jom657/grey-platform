"use server";

import { revalidatePath } from "next/cache";
import prisma from "@/lib/prisma";
import { rejectIfClient } from "@/lib/role-guards";
import { ensureOutputFolder, resolveDriveLinks, type ResolveResult } from "@/lib/video-editor/sources";
import { submitTurn, sweepStaleRuns, VideoEditorError } from "@/lib/video-editor/run";
import { getUsageToday } from "@/lib/video-editor/limits";
import { clientDriveRoot } from "@/lib/blog/video/drive";
import { settlePendingFinal } from "@/lib/blog/qa-video";
import { extractFolderIdFromUrl } from "@/lib/google-drive";
import { listBlogClients } from "@/actions/blog";
import { ASPECT_RATIOS } from "@/lib/video-editor/presets";

// Tools → Video editor. Team only (ADMIN / MANAGER / MEMBER); CLIENT users never
// reach it (sidecar runs bill to the Max subscription). Paid services toggle:
// ADMIN / MANAGER.

type Result<T = object> = ({ ok: true } & T) | { ok: false; error: string };
const fail = (e: unknown): { ok: false; error: string } => ({ ok: false, error: e instanceof Error ? e.message : String(e) });
const PATH = "/tools/video";

export type VideoSettingsInput = {
  aspectRatio: string;
  targetSeconds: number | null;
  style: string | null;
  captionStyle: string | null;
  music: boolean;
};

/** `clientAccountId`: the client picked in the dialog, so an agency client's links are read with the platform account. */
export async function previewDriveLinks(urls: string[], clientAccountId: string | null = null): Promise<Result<ResolveResult>> {
  const s = await rejectIfClient();
  if (!s.ok) return s;
  try {
    const r = await resolveDriveLinks(urls ?? [], { clientAccountId });
    if (r.error) return { ok: false, error: r.error };
    return { ok: true, ...r };
  } catch (e) {
    return fail(e);
  }
}

export async function createVideoProject(input: {
  title: string;
  sourceLinks: string[];
  includedFileIds: string[];
  presetId: string | null;
  settings: VideoSettingsInput;
  instructions: string | null;
  referenceUrl: string | null;
  clientAccountId: string | null;
}): Promise<Result<{ projectId: string }>> {
  const s = await rejectIfClient();
  if (!s.ok) return s;
  try {
    const title = input.title?.trim();
    if (!title) return { ok: false, error: "Give the video a title" };
    if (title.length > 100) return { ok: false, error: "Title is too long (100 max)" };
    if (!ASPECT_RATIOS.includes(input.settings?.aspectRatio as (typeof ASPECT_RATIOS)[number]))
      return { ok: false, error: "Unknown aspect ratio" };
    const referenceUrl = input.referenceUrl?.trim() || null;
    if (referenceUrl && !/^https?:\/\//.test(referenceUrl)) return { ok: false, error: "The reference must be a web link" };
    const preset = input.presetId ? await prisma.videoPreset.findUnique({ where: { id: input.presetId } }) : null;
    if (input.presetId && !preset) return { ok: false, error: "That preset no longer exists" };

    // Re-resolve server-side: the browser's list is only a filter.
    const links = (input.sourceLinks ?? []).map((l) => l.trim()).filter(Boolean);
    const owner = { clientAccountId: input.clientAccountId || null };
    const resolved = links.length ? await resolveDriveLinks(links, owner) : { files: [], skipped: [], firstFolderId: null };
    if ("error" in resolved && resolved.error) return { ok: false, error: resolved.error };
    const wanted = new Set(input.includedFileIds ?? []);
    const files = resolved.files.filter((f) => wanted.has(f.driveFileId));
    const websiteOnly = preset?.workflow === "website_to_video" && !!referenceUrl;
    // With a client, the agent may search that client's Drive during runs.
    const clientDriveFolderId = input.clientAccountId ? await clientDriveRoot(input.clientAccountId) : null;
    if (!files.length && !websiteOnly && !clientDriveFolderId)
      return { ok: false, error: "Pick at least one file, or a client whose Drive Claude can search" };

    const outputDriveFolderId = await ensureOutputFolder(title, owner);
    const st = input.settings;
    const project = await prisma.videoProject.create({
      data: {
        title,
        createdById: s.userId,
        clientAccountId: input.clientAccountId || null,
        presetId: preset?.id ?? null,
        settings: {
          aspectRatio: st.aspectRatio,
          targetSeconds: st.targetSeconds && st.targetSeconds > 0 ? Math.round(st.targetSeconds) : null,
          style: st.style?.trim() || null,
          captionStyle: st.captionStyle?.trim() || null,
          music: st.music !== false,
        },
        instructions: input.instructions?.trim() || null,
        referenceUrl,
        sourceLinks: links,
        outputDriveFolderId,
        clientDriveFolderId,
        sources: {
          create: files.map((f) => ({
            driveFileId: f.driveFileId,
            name: f.name,
            mimeType: f.mimeType,
            sizeBytes: BigInt(f.sizeBytes),
            kind: f.kind,
            folder: f.folder,
          })),
        },
      },
    });
    try {
      await submitTurn(project.id, { userId: s.userId, message: "Start the video." });
    } catch (e) {
      // The project exists; the first message waits (e.g. daily cap). Surface why.
      if (!(e instanceof VideoEditorError)) throw e;
    }
    revalidatePath(PATH);
    return { ok: true, projectId: project.id };
  } catch (e) {
    return fail(e);
  }
}

/** Active clients for New video, with whether Claude can search their Drive. */
export async function listVideoClients(): Promise<{ id: string; name: string; hasDrive: boolean }[]> {
  const s = await rejectIfClient();
  if (!s.ok) return [];
  const clients = await listBlogClients("tool:video"); // active clients (same filter as Tools → Content)
  const drives = await prisma.clientAccount.findMany({
    where: { id: { in: clients.map((c) => c.id) } },
    select: { id: true, clientDrive: true, project: { select: { googleDriveFolderId: true } } },
  });
  const hasDrive = new Set(
    drives.filter((d) => d.project?.googleDriveFolderId || (d.clientDrive && extractFolderIdFromUrl(d.clientDrive))).map((d) => d.id)
  );
  return clients.map((c) => ({ id: c.id, name: c.businessName, hasDrive: hasDrive.has(c.id) }));
}

export async function listVideoProjects(opts: { includeArchived?: boolean } = {}) {
  const s = await rejectIfClient();
  if (!s.ok) return s;
  const [projects, usage] = await Promise.all([
    prisma.videoProject.findMany({
      where: opts.includeArchived ? {} : { archivedAt: null },
      orderBy: { updatedAt: "desc" },
      take: 200,
      include: {
        preset: { select: { name: true } },
        createdBy: { select: { name: true, email: true } },
        blogPost: { select: { title: true } },
        versions: { orderBy: { number: "desc" }, take: 1, select: { id: true, number: true, kind: true } },
      },
    }),
    getUsageToday(),
  ]);
  return {
    ok: true as const,
    usage,
    canAdmin: s.role === "ADMIN",
    projects: projects.map((p) => ({
      id: p.id,
      title: p.title,
      presetName: p.preset?.name ?? null,
      blogPostTitle: p.blogPost?.title ?? null,
      status: p.status,
      latestVersion: p.versions[0] ?? null,
      createdByName: p.createdBy.name ?? p.createdBy.email,
      updatedAt: p.updatedAt.toISOString(),
      archived: !!p.archivedAt,
    })),
  };
}

export async function getVideoProject(projectId: string) {
  const s = await rejectIfClient();
  if (!s.ok) return s;
  await sweepStaleRuns(projectId);
  const linked = await prisma.videoProject.findUnique({ where: { id: projectId }, select: { blogPostId: true } });
  if (linked?.blogPostId) await settlePendingFinal(linked.blogPostId).catch(() => undefined);
  const p = await prisma.videoProject.findUnique({
    where: { id: projectId },
    include: {
      preset: { select: { id: true, name: true, workflow: true } },
      createdBy: { select: { name: true, email: true } },
      clientAccount: { select: { id: true, businessName: true } },
      blogPost: { select: { title: true, wpPostId: true, video: { select: { videoVersionId: true, pendingRunId: true } } } },
      sources: { orderBy: { createdAt: "asc" } },
      messages: { orderBy: { createdAt: "asc" } },
      versions: { orderBy: { number: "desc" } },
      runs: { where: { status: "RUNNING" }, take: 1, orderBy: { createdAt: "desc" } },
    },
  });
  if (!p) return { ok: false as const, error: "Video project not found" };
  const usage = await getUsageToday();
  return {
    ok: true as const,
    canManage: s.role === "ADMIN" || s.role === "MANAGER",
    usage,
    project: {
      id: p.id,
      title: p.title,
      status: p.status,
      allowPaid: p.allowPaid,
      archived: !!p.archivedAt,
      settings: p.settings as unknown as VideoSettingsInput,
      instructions: p.instructions,
      referenceUrl: p.referenceUrl,
      preset: p.preset,
      client: p.clientAccount,
      // Made from a blog post (Make Q&A video): its versions can become the post's video.
      blogPost: p.blogPost
        ? {
            title: p.blogPost.title,
            onWordPress: !!p.blogPost.wpPostId,
            usedVersionId: p.blogPost.video?.videoVersionId ?? null,
            makingFinal: !!p.blogPost.video?.pendingRunId,
          }
        : null,
      createdByName: p.createdBy.name ?? p.createdBy.email,
      outputFolderUrl: `https://drive.google.com/drive/folders/${p.outputDriveFolderId}`,
      activeRunId: p.runs[0]?.id ?? null,
      activeRunStartedAt: p.runs[0]?.createdAt.toISOString() ?? null,
      clientDriveUrl: p.clientDriveFolderId ? `https://drive.google.com/drive/folders/${p.clientDriveFolderId}` : null,
      sources: p.sources.map((x) => ({
        id: x.id,
        name: x.name,
        kind: x.kind,
        folder: x.folder,
        sizeBytes: Number(x.sizeBytes),
        pickedByAgent: x.pickedByAgent,
      })),
      messages: p.messages.map((m) => ({
        id: m.id,
        role: m.role,
        content: m.content,
        pending: m.role === "USER" && !m.runId,
        createdAt: m.createdAt.toISOString(),
      })),
      versions: p.versions.map((v) => ({
        id: v.id,
        number: v.number,
        kind: v.kind,
        durationSec: v.durationSec,
        width: v.width,
        height: v.height,
        notes: v.notes,
        decisions: v.decisions,
        hasSheet: !!v.contactSheetDriveFileId,
        driveUrl: `https://drive.google.com/file/d/${v.driveFileId}/view`,
        createdAt: v.createdAt.toISOString(),
      })),
    },
  };
}

export async function sendVideoMessage(projectId: string, message: string): Promise<Result<{ pending: boolean }>> {
  const s = await rejectIfClient();
  if (!s.ok) return s;
  const text = (message ?? "").trim();
  if (!text) return { ok: false, error: "Write a message" };
  if (text.length > 4000) return { ok: false, error: "Message is too long (4000 max)" };
  try {
    const r = await submitTurn(projectId, { userId: s.userId, message: text });
    revalidatePath(`${PATH}/${projectId}`);
    return { ok: true, pending: !!r.pending };
  } catch (e) {
    return fail(e);
  }
}

export async function renderFinal(projectId: string): Promise<Result<{ pending: boolean }>> {
  const s = await rejectIfClient();
  if (!s.ok) return s;
  if ((await prisma.videoVersion.count({ where: { projectId, kind: "DRAFT" } })) === 0) return { ok: false, error: "Make a draft first" };
  // A queued final would run as a normal edit turn; ask for it once the current run is done.
  const p = await prisma.videoProject.findUnique({ where: { id: projectId }, select: { status: true } });
  if (p?.status === "RUNNING") return { ok: false, error: "Wait for the current run to finish, then render the final" };
  try {
    const r = await submitTurn(projectId, { userId: s.userId, message: "Render final.", kind: "FINAL" });
    revalidatePath(`${PATH}/${projectId}`);
    return { ok: true, pending: !!r.pending };
  } catch (e) {
    return fail(e);
  }
}

export async function setVideoProjectAllowPaid(projectId: string, allow: boolean): Promise<Result> {
  const s = await rejectIfClient();
  if (!s.ok) return s;
  if (s.role !== "ADMIN" && s.role !== "MANAGER") return { ok: false, error: "Forbidden" };
  await prisma.videoProject.update({ where: { id: projectId }, data: { allowPaid: !!allow } });
  revalidatePath(`${PATH}/${projectId}`);
  return { ok: true };
}

export async function archiveVideoProject(projectId: string, archived = true): Promise<Result> {
  const s = await rejectIfClient();
  if (!s.ok) return s;
  const p = await prisma.videoProject.findUnique({ where: { id: projectId }, select: { status: true } });
  if (!p) return { ok: false, error: "Video project not found" };
  if (archived && p.status === "RUNNING") return { ok: false, error: "Wait for the current run to finish" };
  await prisma.videoProject.update({ where: { id: projectId }, data: { archivedAt: archived ? new Date() : null } });
  revalidatePath(PATH);
  return { ok: true };
}
