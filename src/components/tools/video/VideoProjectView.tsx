"use client";

import { useEffect, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Archive, ArrowLeft, Clapperboard, FolderOpen } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { archiveVideoProject, setVideoProjectAllowPaid } from "@/actions/video-editor";
import { StatusChip, UsagePill } from "./video-shared";
import { VideoThread, type ThreadMessage } from "./VideoThread";
import { VersionPanel, type PostLink, type VersionRow } from "./VersionPanel";
import { useRunProgress } from "./useRunProgress";

type Project = {
  id: string;
  title: string;
  status: string;
  allowPaid: boolean;
  archived: boolean;
  preset: { name: string } | null;
  client: { businessName: string } | null;
  blogPost: PostLink | null;
  createdByName: string;
  outputFolderUrl: string;
  activeRunId: string | null;
  clientDriveUrl: string | null;
  sources: { id: string; pickedByAgent: boolean }[];
  messages: ThreadMessage[];
  versions: VersionRow[];
};

export function VideoProjectView({
  initial: project,
  usage,
  canManage,
}: {
  initial: Project;
  usage: { used: number; cap: number; enabled: boolean };
  canManage: boolean;
}) {
  const router = useRouter();
  const running = !!project.activeRunId;
  const { line } = useRunProgress(project.activeRunId);
  const [busy, start] = useTransition();

  // The SSE stream is single-instance; polling keeps the page right either way.
  useEffect(() => {
    if (!running) return;
    const t = setInterval(() => router.refresh(), 10_000);
    return () => clearInterval(t);
  }, [running, router]);

  const blockedReason = project.archived
    ? "This video is archived."
    : !usage.enabled
      ? "Video editor is paused by an admin"
      : usage.used >= usage.cap && !running
        ? `Daily limit reached (${usage.used}/${usage.cap}), resets at midnight PHT`
        : null;

  const togglePaid = (allow: boolean) =>
    start(async () => {
      const r = await setVideoProjectAllowPaid(project.id, allow);
      if (!r.ok) toast.error(r.error);
      else router.refresh();
    });

  const archive = () =>
    start(async () => {
      const r = await archiveVideoProject(project.id, !project.archived);
      if (!r.ok) toast.error(r.error);
      else if (!project.archived) router.push("/tools/video");
      else router.refresh();
    });

  return (
    <div className="space-y-6">
      <header className="space-y-3">
        <div className="flex items-center gap-2.5">
          <Link
            href="/tools/video"
            className="inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-[0.16em] text-violet-600 hover:underline dark:text-violet-400"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            <Clapperboard className="h-3.5 w-3.5" />
            Video editor
          </Link>
          <div className="h-px flex-1 bg-gradient-to-r from-violet-500/40 via-border/60 to-transparent" />
        </div>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <h1 className="truncate text-[26px] font-bold leading-tight tracking-tight sm:text-[30px]">{project.title}</h1>
            <p className="mt-1.5 flex flex-wrap items-center gap-2 text-[12.5px] text-muted-foreground">
              <StatusChip status={project.status} />
              <span>{project.preset?.name ?? "No preset"}</span>
              {project.client && <span>· {project.client.businessName}</span>}
              {project.blogPost && (
                <Link href="/tools/content?tab=tracker" className="text-primary hover:underline">
                  · Blog post: {project.blogPost.title}
                </Link>
              )}
              <span>
                · {project.sources.length} source file{project.sources.length === 1 ? "" : "s"}
                {project.sources.some((s) => s.pickedByAgent) && ` (${project.sources.filter((s) => s.pickedByAgent).length} found by Claude)`}
              </span>
              {project.clientDriveUrl && (
                <a href={project.clientDriveUrl} target="_blank" rel="noreferrer" className="text-primary hover:underline">
                  · searches the client&apos;s Drive
                </a>
              )}
              <span>· by {project.createdByName}</span>
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <UsagePill {...usage} />
            {canManage && (
              <div className="flex items-center gap-2 rounded-lg px-3 py-1.5 ring-1 ring-inset ring-border/60">
                <Label htmlFor="allow-paid" className="text-[12px]">
                  Allow paid services
                </Label>
                <Switch id="allow-paid" checked={project.allowPaid} onCheckedChange={togglePaid} disabled={busy} />
              </div>
            )}
            <Button asChild size="sm" variant="outline" className="gap-1.5">
              <a href={project.outputFolderUrl} target="_blank" rel="noreferrer">
                <FolderOpen className="h-4 w-4" /> Drive folder
              </a>
            </Button>
            <Button size="sm" variant="ghost" className="gap-1.5" onClick={archive} disabled={busy || running}>
              <Archive className="h-4 w-4" /> {project.archived ? "Unarchive" : "Archive"}
            </Button>
          </div>
        </div>
      </header>

      <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,5fr)_minmax(0,6fr)]">
        <VideoThread
          projectId={project.id}
          messages={project.messages}
          running={running}
          progress={line}
          blockedReason={blockedReason}
          onSent={() => router.refresh()}
        />
        <VersionPanel
          projectId={project.id}
          versions={project.versions}
          running={running}
          blockedReason={blockedReason}
          blogPost={project.blogPost}
          onStarted={() => router.refresh()}
        />
      </div>
    </div>
  );
}
