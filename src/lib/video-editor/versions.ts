// Video editor versions: the agent registers each render (after uploading the files
// straight to Drive). MagnetOS checks every file sits in the project's output
// folder before recording it.
import type { VideoRun } from "@prisma/client";
import prisma from "@/lib/prisma";
import { driveFileMeta } from "@/lib/video-editor/drive-upload";

export const UPLOAD_KINDS = ["draft", "final", "thumb", "contact_sheet", "backup"] as const;
export type UploadKind = (typeof UPLOAD_KINDS)[number];

const SUFFIX: Record<UploadKind, string> = {
  draft: " (draft).mp4",
  final: ".mp4",
  thumb: ".jpg",
  contact_sheet: " sheet.jpg",
  backup: " backup.zip",
};

export function versionFileName(title: string, n: number, kind: UploadKind): string {
  const safe = title.replace(/[\\/:*?"<>|]/g, "-").replace(/\s+/g, " ").trim().slice(0, 100) || "Video";
  return `${safe} v${n}${SUFFIX[kind]}`;
}

const MIN_VIDEO_BYTES = 10_000;

export async function registerVersion(
  run: Pick<VideoRun, "id" | "projectId" | "kind">,
  body: unknown
): Promise<{ ok: true; versionId: string } | { ok: false; problems: string[] }> {
  const b = (body ?? {}) as Record<string, unknown>;
  const problems: string[] = [];
  const id = (k: string) => (typeof b[k] === "string" && (b[k] as string).trim() ? (b[k] as string).trim() : null);
  const video = id("driveFileId");
  const thumb = id("thumbDriveFileId");
  if (!video) problems.push("driveFileId is required");
  if (!thumb) problems.push("thumbDriveFileId is required");
  const durationSec = Number(b.durationSec);
  const width = Number(b.width);
  const height = Number(b.height);
  if (!(durationSec > 0)) problems.push("durationSec must be positive");
  if (!(width > 0) || !(height > 0)) problems.push("width and height must be positive");

  const project = await prisma.videoProject.findUnique({ where: { id: run.projectId } });
  if (!project) return { ok: false, problems: ["project not found"] };

  const files: [string, string | null][] = [
    ["driveFileId", video],
    ["thumbDriveFileId", thumb],
    ["contactSheetDriveFileId", id("contactSheetDriveFileId")],
    ["backupDriveFileId", id("backupDriveFileId")],
  ];
  for (const [field, fileId] of files) {
    if (!fileId) continue;
    const meta = await driveFileMeta(fileId, { clientAccountId: project.clientAccountId });
    if (!meta) problems.push(`${field}: file not found in Drive`);
    else if (!meta.parents.includes(project.outputDriveFolderId)) problems.push(`${field}: file is not in this project's output folder`);
    else if (field === "driveFileId" && Number(meta.size ?? 0) < MIN_VIDEO_BYTES) problems.push("video file is empty or too small");
  }
  if (problems.length) return { ok: false, problems };

  const latest = await prisma.videoVersion.findFirst({ where: { projectId: run.projectId }, orderBy: { number: "desc" } });
  const text = (k: string) => (typeof b[k] === "string" && (b[k] as string).trim() ? (b[k] as string).trim().slice(0, 8000) : null);
  const v = await prisma.videoVersion.create({
    data: {
      projectId: run.projectId,
      runId: run.id,
      number: (latest?.number ?? 0) + 1,
      kind: run.kind === "FINAL" ? "FINAL" : "DRAFT",
      driveFileId: video!,
      thumbDriveFileId: thumb!,
      contactSheetDriveFileId: id("contactSheetDriveFileId"),
      backupDriveFileId: id("backupDriveFileId"),
      durationSec,
      width: Math.round(width),
      height: Math.round(height),
      notes: text("notes"),
      decisions: text("decisions"),
    },
  });
  return { ok: true, versionId: v.id };
}
