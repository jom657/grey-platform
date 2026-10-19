"use client";

import { useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { AlertTriangle, FolderSearch, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { SearchableSelect } from "@/components/ui/searchable-select";
import { createVideoProject, previewDriveLinks } from "@/actions/video-editor";
import { ASPECT_RATIOS } from "@/lib/video-editor/presets-shared";
import type { SourceFile } from "@/lib/video-editor/sources";
import type { PresetRow } from "./PresetsPanel";

const fmtSize = (b: number) => (b > 1024 ** 3 ? `${(b / 1024 ** 3).toFixed(1)} GB` : b > 1024 ** 2 ? `${(b / 1024 ** 2).toFixed(0)} MB` : `${Math.max(1, Math.round(b / 1024))} KB`);

export function NewVideoDialog({
  open,
  onOpenChange,
  presets,
  clients,
  resultsFolderId,
  isAdmin,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  presets: PresetRow[];
  clients: { id: string; name: string }[];
  resultsFolderId: string | null;
  isAdmin: boolean;
}) {
  const router = useRouter();
  const [links, setLinks] = useState("");
  const [checking, startCheck] = useTransition();
  const [creating, startCreate] = useTransition();
  const [checkError, setCheckError] = useState<string | null>(null);
  const [files, setFiles] = useState<SourceFile[] | null>(null);
  const [skipped, setSkipped] = useState<{ name: string; reason: string }[]>([]);
  const [included, setIncluded] = useState<Set<string>>(new Set());
  const [title, setTitle] = useState("");
  const [presetId, setPresetId] = useState<string>(presets[0]?.id ?? "");
  const preset = presets.find((p) => p.id === presetId) ?? null;
  const [aspect, setAspect] = useState<string>("");
  const [length, setLength] = useState("");
  const [style, setStyle] = useState("");
  const [music, setMusic] = useState<boolean | null>(null);
  const [clientId, setClientId] = useState<string | null>(null);
  const [referenceUrl, setReferenceUrl] = useState("");
  const [instructions, setInstructions] = useState("");

  const byFolder = useMemo(() => {
    const m = new Map<string, SourceFile[]>();
    for (const f of files ?? []) m.set(f.folder, [...(m.get(f.folder) ?? []), f]);
    return [...m.entries()];
  }, [files]);

  const reset = () => {
    setLinks("");
    setFiles(null);
    setSkipped([]);
    setIncluded(new Set());
    setCheckError(null);
    setTitle("");
    setAspect("");
    setLength("");
    setStyle("");
    setMusic(null);
    setClientId(null);
    setReferenceUrl("");
    setInstructions("");
  };

  const check = () =>
    startCheck(async () => {
      setCheckError(null);
      const r = await previewDriveLinks(links.split(/\s+/).filter(Boolean));
      if (!r.ok) {
        setFiles(null);
        setCheckError(r.error);
        return;
      }
      setFiles(r.files);
      setSkipped(r.skipped);
      setIncluded(new Set(r.files.map((f) => f.driveFileId)));
    });

  const websiteOnly = preset?.workflow === "website_to_video" && !!referenceUrl.trim();
  const canCreate = !!title.trim() && (included.size > 0 || websiteOnly) && !creating;

  const create = () =>
    startCreate(async () => {
      const r = await createVideoProject({
        title,
        sourceLinks: links.split(/\s+/).filter(Boolean),
        includedFileIds: [...included],
        presetId: preset?.id ?? null,
        settings: {
          aspectRatio: aspect || preset?.aspectRatio || "16:9",
          targetSeconds: length ? Number(length) : (preset?.targetSeconds ?? null),
          style: style || preset?.style || null,
          captionStyle: preset?.captionStyle ?? null,
          music: music ?? preset?.music ?? true,
        },
        instructions: instructions || null,
        referenceUrl: referenceUrl || null,
        clientAccountId: clientId,
      });
      if (!r.ok) {
        toast.error(r.error);
        return;
      }
      toast.success("Video started. Claude is making the first draft.");
      onOpenChange(false);
      reset();
      router.push(`/tools/video/${r.projectId}`);
    });

  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        onOpenChange(o);
        if (!o) reset();
      }}
    >
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>New video</DialogTitle>
          <DialogDescription>Drive links to the photos and clips, a preset, and anything extra Claude should know.</DialogDescription>
        </DialogHeader>

        <div className="space-y-5">
          <div className="space-y-2">
            <Label htmlFor="vlinks">Drive links</Label>
            <Textarea
              id="vlinks"
              rows={2}
              value={links}
              onChange={(e) => {
                setLinks(e.target.value);
                setFiles(null);
              }}
              placeholder="https://drive.google.com/drive/folders/…  (one per line; folders or files)"
            />
            <div className="flex items-center gap-2">
              <Button type="button" variant="outline" size="sm" className="gap-1.5" onClick={check} disabled={!links.trim() || checking}>
                {checking ? <Loader2 className="h-4 w-4 animate-spin" /> : <FolderSearch className="h-4 w-4" />}
                Check links
              </Button>
              {files && (
                <span className="text-[12px] tabular-nums text-muted-foreground">
                  {included.size} of {files.length} files selected
                </span>
              )}
            </div>
            {checkError && (
              <p className="flex items-start gap-1.5 rounded-lg bg-rose-500/10 px-3 py-2 text-[12.5px] text-rose-700 ring-1 ring-inset ring-rose-500/20 dark:text-rose-300">
                <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                {checkError}
              </p>
            )}
            {files && files.length > 0 && (
              <div className="max-h-56 space-y-3 overflow-y-auto rounded-lg p-3 ring-1 ring-inset ring-border/60">
                {byFolder.map(([folder, list]) => (
                  <div key={folder || "_root"} className="space-y-1.5">
                    {folder && <p className="text-[11px] font-semibold uppercase tracking-[0.08em] text-muted-foreground">{folder}</p>}
                    {list.map((f) => (
                      <label key={f.driveFileId} className="flex cursor-pointer items-center gap-2 text-[13px]">
                        <Checkbox
                          checked={included.has(f.driveFileId)}
                          onCheckedChange={(c) =>
                            setIncluded((prev) => {
                              const next = new Set(prev);
                              if (c) next.add(f.driveFileId);
                              else next.delete(f.driveFileId);
                              return next;
                            })
                          }
                        />
                        <span className="min-w-0 flex-1 truncate">{f.name}</span>
                        <span className="shrink-0 text-[11px] text-muted-foreground">{f.kind.toLowerCase()}</span>
                        <span className="w-16 shrink-0 text-right text-[11px] tabular-nums text-muted-foreground">{fmtSize(f.sizeBytes)}</span>
                      </label>
                    ))}
                  </div>
                ))}
              </div>
            )}
            {files && files.length === 0 && !checkError && (
              <p className="text-[12.5px] text-muted-foreground">No photos, videos or audio found in those links.</p>
            )}
            {skipped.length > 0 && (
              <details className="text-[12px] text-muted-foreground">
                <summary className="cursor-pointer">{skipped.length} skipped</summary>
                <ul className="mt-1 space-y-0.5">
                  {skipped.map((s, i) => (
                    <li key={i} className="truncate">
                      {s.name}: {s.reason}
                    </li>
                  ))}
                </ul>
              </details>
            )}
          </div>

          <div className="grid items-start gap-4 sm:grid-cols-2">
            <div className="space-y-2 sm:col-span-2">
              <Label htmlFor="vtitle">Title</Label>
              <Input id="vtitle" value={title} onChange={(e) => setTitle(e.target.value)} maxLength={100} placeholder="Roof replacement promo" />
            </div>
            <div className="space-y-2">
              <Label>Preset</Label>
              <Select value={presetId} onValueChange={setPresetId}>
                <SelectTrigger className="w-full">
                  <SelectValue placeholder="Pick a preset" />
                </SelectTrigger>
                <SelectContent>
                  {presets.map((p) => (
                    <SelectItem key={p.id} value={p.id}>
                      {p.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-2">
              <Label>Client (optional)</Label>
              <SearchableSelect
                options={clients.map((c) => ({ value: c.id, label: c.name }))}
                value={clientId}
                onChange={setClientId}
                placeholder="No client: general video"
                searchPlaceholder="Search clients…"
              />
            </div>
            <div className="space-y-2">
              <Label>Aspect ratio</Label>
              <Select value={aspect || preset?.aspectRatio || "16:9"} onValueChange={setAspect}>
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
              <Label htmlFor="vlen">Target length (seconds)</Label>
              <Input
                id="vlen"
                type="number"
                min={5}
                max={3600}
                value={length}
                onChange={(e) => setLength(e.target.value)}
                placeholder={preset?.targetSeconds ? String(preset.targetSeconds) : "Fit the content"}
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="vstyle">Style (optional)</Label>
              <Input id="vstyle" value={style} onChange={(e) => setStyle(e.target.value)} placeholder={preset?.style ?? "Claude picks from the style library"} />
            </div>
            <div className="flex items-center justify-between gap-3 rounded-lg px-3 py-2 ring-1 ring-inset ring-border/60 sm:mt-7">
              <Label htmlFor="vmusic" className="text-[13px]">
                Music
              </Label>
              <Switch id="vmusic" checked={music ?? preset?.music ?? true} onCheckedChange={setMusic} />
            </div>
            <div className="space-y-2 sm:col-span-2">
              <Label htmlFor="vref">Reference video or website (optional)</Label>
              <Input
                id="vref"
                value={referenceUrl}
                onChange={(e) => setReferenceUrl(e.target.value)}
                placeholder="A video to match the style of, or a website to turn into a video"
              />
            </div>
            <div className="space-y-2 sm:col-span-2">
              <Label htmlFor="vinstr">Instructions (optional)</Label>
              <Textarea
                id="vinstr"
                rows={3}
                value={instructions}
                onChange={(e) => setInstructions(e.target.value)}
                placeholder="Anything extra: open with the drone shot, mention the 10-year warranty, no faces…"
              />
            </div>
          </div>
        </div>

        <p className="text-[12px] text-muted-foreground">
          {resultsFolderId ? (
            <>
              Saved to the{" "}
              <a href={`https://drive.google.com/drive/folders/${resultsFolderId}`} target="_blank" rel="noreferrer" className="text-primary hover:underline">
                results folder
              </a>{" "}
              in its own subfolder. Your source files aren&apos;t changed.
            </>
          ) : isAdmin ? (
            "No results folder yet: set one in the Settings tab before creating a video."
          ) : (
            "No results folder yet: ask an admin to set one in Video editor → Settings."
          )}
        </p>

        <DialogFooter>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button onClick={create} disabled={!canCreate} className="gap-1.5">
            {creating && <Loader2 className="h-4 w-4 animate-spin" />}
            Create video
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
