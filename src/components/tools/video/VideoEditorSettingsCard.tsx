"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { FolderOpen, Gauge, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { updateVideoEditorSettings } from "@/actions/video-editor-settings";
import { Pane, SectionHeader } from "./video-shared";

// ADMIN only. Automations share the Max subscription and come first, so the editor
// can be paused and capped per day.
export function VideoEditorSettingsCard({
  enabled,
  cap,
  used,
  driveFolderId,
}: {
  enabled: boolean;
  cap: number;
  used: number;
  driveFolderId: string | null;
}) {
  const router = useRouter();
  const [on, setOn] = useState(enabled);
  const [capText, setCapText] = useState(String(cap));
  const folderUrl = (id: string) => `https://drive.google.com/drive/folders/${id}`;
  const [folder, setFolder] = useState(driveFolderId ? folderUrl(driveFolderId) : "");
  const [saving, start] = useTransition();

  const save = () =>
    start(async () => {
      const r = await updateVideoEditorSettings({ enabled: on, dailyRunCap: Number(capText), driveFolder: folder });
      if (!r.ok) {
        toast.error(r.error);
        return;
      }
      toast.success("Video editor settings saved");
      router.refresh();
    });

  return (
    <Pane>
      <SectionHeader
        icon={Gauge}
        title="Video editor settings"
        subtitle="Where results are saved, and limits: video edits share the Claude subscription with the automations, which come first."
        iconClass="bg-amber-500/12 text-amber-500 ring-amber-500/25"
      />
      <div className="grid items-start gap-4 lg:grid-cols-2">
        <div className="flex items-center justify-between gap-3 rounded-xl px-4 py-3 ring-1 ring-inset ring-border/60">
          <div>
            <Label htmlFor="ve-on" className="text-[13.5px] font-semibold">
              Video editor on
            </Label>
            <p className="mt-0.5 text-[12px] text-muted-foreground">Off: nobody can start a run. Runs in progress finish.</p>
          </div>
          <Switch id="ve-on" checked={on} onCheckedChange={setOn} />
        </div>
        <div className="flex items-center justify-between gap-3 rounded-xl px-4 py-3 ring-1 ring-inset ring-border/60">
          <div>
            <Label htmlFor="ve-cap" className="text-[13.5px] font-semibold">
              Runs per day
            </Label>
            <p className="mt-0.5 text-[12px] tabular-nums text-muted-foreground">
              Every edit or final render counts, for everyone. Today: {used}. Resets at midnight PHT.
            </p>
          </div>
          <Input
            id="ve-cap"
            type="number"
            min={0}
            max={500}
            value={capText}
            onChange={(e) => setCapText(e.target.value)}
            className="w-24 text-right tabular-nums"
          />
        </div>
        <div className="space-y-2 rounded-xl px-4 py-3 ring-1 ring-inset ring-border/60 lg:col-span-2">
          <div className="flex items-center justify-between gap-3">
            <Label htmlFor="ve-folder" className="inline-flex items-center gap-1.5 text-[13.5px] font-semibold">
              <FolderOpen className="h-4 w-4 text-muted-foreground" /> Results folder
            </Label>
            {driveFolderId && (
              <a href={folderUrl(driveFolderId)} target="_blank" rel="noreferrer" className="text-[12px] text-primary hover:underline">
                Open in Drive
              </a>
            )}
          </div>
          <p className="text-[12px] text-muted-foreground">
            Every edited video gets its own subfolder here (named after the video). Share the folder with the agency Google account
            so MagnetOS can write to it.
          </p>
          <Input
            id="ve-folder"
            value={folder}
            onChange={(e) => setFolder(e.target.value)}
            placeholder="https://drive.google.com/drive/folders/…"
          />
        </div>
      </div>
      <div className="flex justify-end pt-4">
        <Button onClick={save} disabled={saving} className="gap-1.5">
          {saving && <Loader2 className="h-4 w-4 animate-spin" />}
          Save
        </Button>
      </div>
    </Pane>
  );
}
