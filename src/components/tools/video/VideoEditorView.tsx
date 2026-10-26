"use client";

import { useState } from "react";
import Link from "next/link";
import { Clapperboard, Film, Plus, Settings2, SlidersHorizontal } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Pane, StatusChip, UsagePill } from "./video-shared";
import { NewVideoDialog } from "./NewVideoDialog";
import { PresetsPanel, type PresetRow } from "./PresetsPanel";
import { VideoEditorSettingsCard } from "./VideoEditorSettingsCard";

export type VideoEditorTab = "projects" | "presets" | "settings";

export type ProjectRow = {
  id: string;
  title: string;
  presetName: string | null;
  blogPostTitle: string | null;
  status: string;
  latestVersion: { id: string; number: number; kind: string } | null;
  createdByName: string;
  updatedAt: string;
};

const ago = (iso: string) => {
  const m = Math.round((Date.now() - new Date(iso).getTime()) / 60000);
  if (m < 1) return "just now";
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h} h ago`;
  return new Date(iso).toLocaleDateString();
};

export function VideoEditorView({
  initialTab,
  projects,
  usage,
  resultsFolderId,
  presets,
  clients,
  canCurate,
  isAdmin,
}: {
  initialTab: VideoEditorTab;
  projects: ProjectRow[];
  usage: { used: number; cap: number; enabled: boolean };
  resultsFolderId: string;
  presets: PresetRow[];
  clients: { id: string; name: string; hasDrive: boolean }[];
  canCurate: boolean;
  isAdmin: boolean;
}) {
  const [tab, setTab] = useState<VideoEditorTab>(initialTab);
  const [newOpen, setNewOpen] = useState(false);

  return (
    <Tabs
      value={tab}
      onValueChange={(v) => {
        setTab(v as VideoEditorTab);
        const url = new URL(window.location.href);
        url.searchParams.set("tab", v);
        window.history.replaceState(null, "", url);
      }}
      className="space-y-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <TabsList>
          <TabsTrigger value="projects" className="gap-1.5">
            <Film className="h-3.5 w-3.5" /> Projects
          </TabsTrigger>
          <TabsTrigger value="presets" className="gap-1.5">
            <SlidersHorizontal className="h-3.5 w-3.5" /> Presets
          </TabsTrigger>
          {isAdmin && (
            <TabsTrigger value="settings" className="gap-1.5">
              <Settings2 className="h-3.5 w-3.5" /> Settings
            </TabsTrigger>
          )}
        </TabsList>
        <div className="flex items-center gap-2">
          <UsagePill {...usage} />
          <Button size="sm" className="gap-1.5" onClick={() => setNewOpen(true)}>
            <Plus className="h-4 w-4" /> New video
          </Button>
        </div>
      </div>

      <TabsContent value="projects">
        {projects.length === 0 ? (
          <Pane className="py-14 text-center">
            <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-xl bg-violet-500/12 text-violet-600 ring-1 ring-inset ring-violet-500/25 dark:text-violet-400">
              <Clapperboard className="h-5 w-5" />
            </div>
            <p className="mt-3 text-[15px] font-semibold">No videos yet</p>
            <p className="mx-auto mt-1 max-w-md text-[13px] text-muted-foreground">
              Paste a Drive folder of photos or clips, pick a preset, and Claude makes the first draft. Then ask for changes in plain words.
            </p>
            <Button size="sm" className="mt-4 gap-1.5" onClick={() => setNewOpen(true)}>
              <Plus className="h-4 w-4" /> New video
            </Button>
          </Pane>
        ) : (
          <Pane padded={false}>
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow className="border-b border-border/50 bg-gradient-to-b from-primary/[0.05] via-muted/30 to-transparent hover:bg-transparent [&_th+th]:border-l [&_th+th]:border-foreground/[0.04] [&_th]:h-11 [&_th]:text-[11px] [&_th]:uppercase [&_th]:tracking-[0.08em]">
                    <TableHead className="w-[96px]">Latest</TableHead>
                    <TableHead>Title</TableHead>
                    <TableHead className="hidden md:table-cell">Preset</TableHead>
                    <TableHead>Status</TableHead>
                    <TableHead className="hidden sm:table-cell">Owner</TableHead>
                    <TableHead className="text-right">Updated</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {projects.map((p) => (
                    <TableRow
                      key={p.id}
                      className="group relative h-[68px] border-b border-border/30 transition-colors last:border-0 hover:bg-muted/30"
                    >
                      <TableCell>
                        {p.latestVersion ? (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img
                            src={`/api/video/versions/${p.latestVersion.id}/stream?f=thumb`}
                            alt=""
                            className="h-11 w-[72px] rounded-md object-cover ring-1 ring-border/60"
                            loading="lazy"
                          />
                        ) : (
                          <div className="flex h-11 w-[72px] items-center justify-center rounded-md bg-muted/60 ring-1 ring-border/50">
                            <Film className="h-4 w-4 text-muted-foreground" />
                          </div>
                        )}
                      </TableCell>
                      <TableCell>
                        <Link
                          href={`/tools/video/${p.id}`}
                          className="block min-w-0 max-w-[320px] before:absolute before:inset-0 before:cursor-pointer before:content-['']"
                        >
                          <span className="block truncate text-[13.5px] font-semibold leading-tight transition-colors group-hover:text-primary">
                            {p.title}
                          </span>
                          <span className="mt-1 block truncate text-[11.5px] leading-tight text-muted-foreground">
                            {p.latestVersion ? `v${p.latestVersion.number}${p.latestVersion.kind === "FINAL" ? " · final" : ""}` : "No version yet"}
                            {p.blogPostTitle && " · from a blog post"}
                          </span>
                        </Link>
                      </TableCell>
                      <TableCell className="hidden truncate text-[13px] text-muted-foreground md:table-cell">{p.presetName ?? "—"}</TableCell>
                      <TableCell>
                        <StatusChip status={p.status} />
                      </TableCell>
                      <TableCell className="hidden truncate text-[13px] sm:table-cell">{p.createdByName}</TableCell>
                      <TableCell className="text-right text-[12.5px] tabular-nums text-muted-foreground">{ago(p.updatedAt)}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          </Pane>
        )}
      </TabsContent>

      <TabsContent value="presets">
        <PresetsPanel presets={presets} canEdit={canCurate} />
      </TabsContent>

      {isAdmin && (
        <TabsContent value="settings">
          <VideoEditorSettingsCard enabled={usage.enabled} cap={usage.cap} used={usage.used} />
        </TabsContent>
      )}

      <NewVideoDialog
        open={newOpen}
        onOpenChange={setNewOpen}
        presets={presets.filter((p) => p.enabled)}
        clients={clients}
        resultsFolderId={resultsFolderId}
      />
    </Tabs>
  );
}
