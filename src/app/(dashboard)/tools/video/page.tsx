import { redirect } from "next/navigation";
import { Clapperboard } from "lucide-react";
import { rejectIfClient } from "@/lib/role-guards";
import { listVideoProjects } from "@/actions/video-editor";
import { listVideoPresets } from "@/actions/video-presets";
import { getVideoEditorSettings } from "@/actions/video-editor-settings";
import { listBlogClients } from "@/actions/blog";
import { VideoEditorView, type VideoEditorTab } from "@/components/tools/video/VideoEditorView";

export const dynamic = "force-dynamic";

export default async function VideoEditorPage({ searchParams }: { searchParams: Promise<{ tab?: string }> }) {
  const s = await rejectIfClient(); // team only (sidecar runs bill to the Max subscription)
  if (!s.ok) redirect("/dashboard");
  const canCurate = s.role === "ADMIN" || s.role === "MANAGER";
  const [{ tab }, list, presets, clients, settings] = await Promise.all([
    searchParams,
    listVideoProjects(),
    listVideoPresets({ includeDisabled: canCurate }),
    listBlogClients(),
    getVideoEditorSettings(),
  ]);
  if (!list.ok || !presets.ok || !settings.ok) redirect("/dashboard");
  const initialTab: VideoEditorTab = tab === "presets" || (tab === "settings" && s.role === "ADMIN") ? tab : "projects";

  return (
    <div className="mx-auto max-w-[1440px] space-y-6 p-4 sm:p-6 lg:p-8">
      <header className="space-y-3">
        <div className="flex items-center gap-2.5">
          <p className="inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-[0.16em] text-violet-600 dark:text-violet-400">
            <Clapperboard className="h-3.5 w-3.5" />
            Tools · Video editor
          </p>
          <div className="h-px flex-1 bg-gradient-to-r from-violet-500/40 via-border/60 to-transparent" />
        </div>
        <div>
          <h1 className="text-[28px] font-bold leading-none tracking-tight sm:text-[32px]">Video editor</h1>
          <p className="mt-2 max-w-2xl text-[13.5px] leading-relaxed text-muted-foreground">
            Point Claude at footage in Drive, pick a preset, and keep asking for changes until the video is right. Finished
            versions are saved in the results folder in Drive.
          </p>
        </div>
      </header>

      <VideoEditorView
        initialTab={initialTab}
        projects={list.projects}
        usage={list.usage}
        resultsFolderId={settings.driveFolderId}
        presets={presets.presets.map((p) => ({ ...p, createdAt: p.createdAt.toISOString(), updatedAt: p.updatedAt.toISOString() }))}
        clients={clients.map((c) => ({ id: c.id, name: c.businessName }))}
        canCurate={canCurate}
        isAdmin={s.role === "ADMIN"}
      />
    </div>
  );
}
