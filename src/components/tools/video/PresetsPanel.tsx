"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Loader2, Pencil, Plus, SlidersHorizontal, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { createVideoPreset, deleteVideoPreset, updateVideoPreset } from "@/actions/video-presets";
import { ASPECT_RATIOS, WORKFLOW_LABEL, WORKFLOWS, type Workflow } from "@/lib/video-editor/presets-shared";
import { Pane, SectionHeader, StatusChip } from "./video-shared";

export type PresetRow = {
  id: string;
  name: string;
  workflow: string;
  aspectRatio: string;
  targetSeconds: number | null;
  quality: string;
  style: string | null;
  captionStyle: string | null;
  music: boolean;
  instructions: string | null;
  enabled: boolean;
  position: number;
  createdAt: string;
  updatedAt: string;
};

type Draft = Omit<PresetRow, "id" | "position" | "createdAt" | "updatedAt">;
const EMPTY: Draft = {
  name: "",
  workflow: "make_a_video",
  aspectRatio: "9:16",
  targetSeconds: null,
  quality: "standard",
  style: null,
  captionStyle: null,
  music: true,
  instructions: null,
  enabled: true,
};

export function PresetsPanel({ presets, canEdit }: { presets: PresetRow[]; canEdit: boolean }) {
  const router = useRouter();
  const [editing, setEditing] = useState<{ id: string | null; draft: Draft } | null>(null);
  const [saving, startSave] = useTransition();

  const save = () =>
    editing &&
    startSave(async () => {
      const r = editing.id ? await updateVideoPreset(editing.id, editing.draft) : await createVideoPreset(editing.draft);
      if (!r.ok) {
        toast.error(r.error);
        return;
      }
      toast.success("Preset saved");
      setEditing(null);
      router.refresh();
    });

  const remove = (p: PresetRow) =>
    startSave(async () => {
      if (!window.confirm(`Delete the preset "${p.name}"? Projects that used it keep their settings.`)) return;
      const r = await deleteVideoPreset(p.id);
      if (!r.ok) toast.error(r.error);
      else router.refresh();
    });

  const set = <K extends keyof Draft>(k: K, v: Draft[K]) => setEditing((e) => (e ? { ...e, draft: { ...e.draft, [k]: v } } : e));

  return (
    <Pane>
      <SectionHeader
        icon={SlidersHorizontal}
        title="Presets"
        subtitle={canEdit ? "Starting points the team picks for a new video. The team's own instructions add to these." : "Starting points for a new video (admins and managers edit these)."}
        iconClass="bg-violet-500/12 text-violet-600 dark:text-violet-400 ring-violet-500/25"
        action={
          canEdit && (
            <Button size="sm" variant="outline" className="gap-1.5" onClick={() => setEditing({ id: null, draft: EMPTY })}>
              <Plus className="h-4 w-4" /> New preset
            </Button>
          )
        }
      />
      <ul className="divide-y divide-border/40">
        {presets.map((p) => (
          <li key={p.id} className="flex items-center gap-3 py-3">
            <div className="min-w-0 flex-1">
              <p className="flex items-center gap-2 truncate text-[13.5px] font-semibold">
                {p.name}
                {!p.enabled && <StatusChip status="IDLE" label="Hidden" />}
              </p>
              <p className="mt-0.5 truncate text-[12px] text-muted-foreground">
                {WORKFLOW_LABEL[p.workflow as Workflow] ?? p.workflow} · {p.aspectRatio}
                {p.targetSeconds ? ` · ${p.targetSeconds}s` : ""}
                {p.music ? " · music" : ""}
              </p>
            </div>
            {canEdit && (
              <div className="flex shrink-0 items-center gap-1">
                <Button size="icon" variant="ghost" aria-label={`Edit ${p.name}`} onClick={() => setEditing({ id: p.id, draft: { ...p } })}>
                  <Pencil className="h-4 w-4" />
                </Button>
                <Button size="icon" variant="ghost" aria-label={`Delete ${p.name}`} onClick={() => remove(p)}>
                  <Trash2 className="h-4 w-4" />
                </Button>
              </div>
            )}
          </li>
        ))}
      </ul>

      <Dialog open={!!editing} onOpenChange={(o) => !o && setEditing(null)}>
        <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-xl">
          <DialogHeader>
            <DialogTitle>{editing?.id ? "Edit preset" : "New preset"}</DialogTitle>
            <DialogDescription>The workflow picks which kit skill Claude starts from.</DialogDescription>
          </DialogHeader>
          {editing && (
            <div className="grid items-start gap-4 sm:grid-cols-2">
              <div className="space-y-2 sm:col-span-2">
                <Label htmlFor="pname">Name</Label>
                <Input id="pname" value={editing.draft.name} maxLength={80} onChange={(e) => set("name", e.target.value)} />
              </div>
              <div className="space-y-2 sm:col-span-2">
                <Label>Workflow</Label>
                <Select value={editing.draft.workflow} onValueChange={(v) => set("workflow", v)}>
                  <SelectTrigger className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {WORKFLOWS.map((w) => (
                      <SelectItem key={w} value={w}>
                        {WORKFLOW_LABEL[w]}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-2">
                <Label>Aspect ratio</Label>
                <Select value={editing.draft.aspectRatio} onValueChange={(v) => set("aspectRatio", v)}>
                  <SelectTrigger className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {ASPECT_RATIOS.map((a) => (
                      <SelectItem key={a} value={a}>
                        {a}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-2">
                <Label htmlFor="plen">Target length (seconds)</Label>
                <Input
                  id="plen"
                  type="number"
                  min={5}
                  max={3600}
                  value={editing.draft.targetSeconds ?? ""}
                  onChange={(e) => set("targetSeconds", e.target.value ? Number(e.target.value) : null)}
                  placeholder="Fit the content"
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="pstyle">Style</Label>
                <Input id="pstyle" value={editing.draft.style ?? ""} onChange={(e) => set("style", e.target.value || null)} placeholder="Style card or template (optional)" />
              </div>
              <div className="space-y-2">
                <Label htmlFor="pcap">Captions</Label>
                <Input id="pcap" value={editing.draft.captionStyle ?? ""} onChange={(e) => set("captionStyle", e.target.value || null)} placeholder="Only if there is speech" />
              </div>
              <div className="flex items-center justify-between gap-3 rounded-lg px-3 py-2 ring-1 ring-inset ring-border/60">
                <Label htmlFor="pmusic" className="text-[13px]">
                  Music
                </Label>
                <Switch id="pmusic" checked={editing.draft.music} onCheckedChange={(v) => set("music", v)} />
              </div>
              <div className="flex items-center justify-between gap-3 rounded-lg px-3 py-2 ring-1 ring-inset ring-border/60">
                <Label htmlFor="penabled" className="text-[13px]">
                  Shown to the team
                </Label>
                <Switch id="penabled" checked={editing.draft.enabled} onCheckedChange={(v) => set("enabled", v)} />
              </div>
              <div className="space-y-2 sm:col-span-2">
                <Label htmlFor="pinstr">Instructions</Label>
                <Textarea
                  id="pinstr"
                  rows={4}
                  value={editing.draft.instructions ?? ""}
                  onChange={(e) => set("instructions", e.target.value || null)}
                  placeholder="What this kind of video should look and feel like"
                />
              </div>
            </div>
          )}
          <DialogFooter>
            <Button variant="ghost" onClick={() => setEditing(null)}>
              Cancel
            </Button>
            <Button onClick={save} disabled={saving || !editing?.draft.name.trim()} className="gap-1.5">
              {saving && <Loader2 className="h-4 w-4 animate-spin" />}
              Save preset
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Pane>
  );
}
