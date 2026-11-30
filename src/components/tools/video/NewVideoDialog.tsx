"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { AlertTriangle, FolderSearch, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { SearchableSelect } from "@/components/ui/searchable-select";
import { createVideoProject, previewDriveLinks } from "@/actions/video-editor";
import { ASPECT_RATIOS, referenceFieldFor } from "@/lib/video-editor/presets-shared";
import type { SourceFile } from "@/lib/video-editor/sources";
import { PresetPicker } from "./PresetPicker";
import type { PresetRow } from "./PresetsPanel";
import { SourcePicker } from "./SourcePicker";

export function NewVideoDialog({
  open,
  onOpenChange,
  presets,
  clients,
  resultsFolderId,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  presets: PresetRow[];
  clients: { id: string; name: string; hasDrive: boolean }[];
  resultsFolderId: string;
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
      const r = await previewDriveLinks(links.split(/\s+/).filter(Boolean), clientId ?? null);
      if (!r.ok) {
        setFiles(null);
        setCheckError(r.error);
        return;
      }
      setFiles(r.files);
      setSkipped(r.skipped);
      setIncluded(new Set(r.files.map((f) => f.driveFileId)));
    });

  const ref = referenceFieldFor(preset?.workflow);
  const websiteOnly = preset?.workflow === "website_to_video" && !!referenceUrl.trim();
  const missingUrl = ref.required && !referenceUrl.trim();
  const client = clients.find((c) => c.id === clientId) ?? null;
  const searchesDrive = !!client?.hasDrive;
  const canCreate = !!title.trim() && !missingUrl && (included.size > 0 || websiteOnly || searchesDrive) && !creating;

  const referenceField = (
    <div className={ref.prominent ? "space-y-2" : "space-y-2 sm:col-span-2"}>
      <Label htmlFor="vref">{ref.label}</Label>
      <Input id="vref" type="url" value={referenceUrl} onChange={(e) => setReferenceUrl(e.target.value)} placeholder={ref.placeholder} />
      {ref.required && (
        <p className="text-[12px] text-muted-foreground">Claude reads this page and builds the video from it. Add Drive links below only if you want your own photos in it.</p>
      )}
    </div>
  );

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
      {/* grid-cols-[minmax(0,1fr)]: the dialog is a CSS grid; without it long file
          names / URLs widen the column past the screen instead of truncating. */}
      <DialogContent className="max-h-[90vh] grid-cols-[minmax(0,1fr)] overflow-y-auto overflow-x-hidden sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>New video</DialogTitle>
          <DialogDescription>Pick a preset, give it your photos and clips (or a page to work from), and add anything extra Claude should know.</DialogDescription>
        </DialogHeader>

        <div className="min-w-0 space-y-5">
          <div className="grid items-start gap-4 sm:grid-cols-2">
            <div className="space-y-2 sm:col-span-2">
              <Label htmlFor="vtitle">Title</Label>
              <Input id="vtitle" value={title} onChange={(e) => setTitle(e.target.value)} maxLength={100} placeholder="Roof replacement promo" />
            </div>
            <div className="space-y-2">
              <Label>Preset</Label>
              <PresetPicker presets={presets} value={presetId} onChange={setPresetId} />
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
          </div>

          {client &&
            (searchesDrive ? (
              <p className="flex items-start gap-2 rounded-lg bg-primary/[0.07] px-3 py-2.5 text-[12.5px] leading-relaxed ring-1 ring-inset ring-primary/20">
                <FolderSearch className="mt-0.5 h-4 w-4 shrink-0 text-primary" />
                <span>
                  Claude will search <span className="font-semibold">{client.name}</span>&apos;s Drive for photos, clips and audio, and pick what fits.
                  Add Drive links only to point it at specific files, or say where to look in Instructions (&ldquo;use the Johnson job&rdquo;).
                </span>
              </p>
            ) : (
              <p className="flex items-start gap-2 rounded-lg bg-amber-500/10 px-3 py-2.5 text-[12.5px] leading-relaxed text-amber-800 ring-1 ring-inset ring-amber-500/25 dark:text-amber-300">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                <span>
                  {client.name} has no Drive folder linked, so add Drive links below. Link one on the client&apos;s project to let Claude search it.
                </span>
              </p>
            ))}

          {ref.prominent && referenceField}

          <div className="space-y-2">
            <Label htmlFor="vlinks">{ref.required || searchesDrive ? "Drive links (optional)" : "Drive links"}</Label>
            <Textarea
              id="vlinks"
              rows={2}
              value={links}
              onChange={(e) => {
                setLinks(e.target.value);
                setFiles(null);
              }}
              placeholder="https://drive.google.com/drive/folders/…  (one per line; folders or files)"
              className="min-h-[64px] break-all"
            />
            <div className="flex flex-wrap items-center gap-2">
              <Button type="button" variant="outline" size="sm" className="gap-1.5" onClick={check} disabled={!links.trim() || checking}>
                {checking ? <Loader2 className="h-4 w-4 animate-spin" /> : <FolderSearch className="h-4 w-4" />}
                Check links
              </Button>
              {files && files.length > 0 && (
                <span className="text-[12px] text-muted-foreground">
                  Found {files.length} file{files.length === 1 ? "" : "s"}. Pick the ones Claude should use.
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
              <SourcePicker key={files.map((f) => f.driveFileId).join()} files={files} skipped={skipped} selected={included} onChange={setIncluded} />
            )}
            {files && files.length === 0 && !checkError && (
              <p className="text-[12.5px] text-muted-foreground">
                No photos, videos or audio in those links
                {skipped.length ? ` (${skipped.length} other file${skipped.length === 1 ? "" : "s"} can't be used)` : ""}.
              </p>
            )}
          </div>

          <div className="grid items-start gap-4 sm:grid-cols-2">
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
            {!ref.prominent && referenceField}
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
          Saved to the{" "}
          <a href={`https://drive.google.com/drive/folders/${resultsFolderId}`} target="_blank" rel="noreferrer" className="text-primary hover:underline">
            Video Editor folder
          </a>{" "}
          in Drive, in its own subfolder. Your source files aren&apos;t changed.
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
