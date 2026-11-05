"use client";

import { useEffect, useState, useTransition } from "react";
import { ChevronRight, Loader2 } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { listBlogLocalAreas } from "@/actions/blog";
import { startNewPost } from "@/actions/blog-content";
import type { StartRunResult } from "@/lib/blog/content-runs";
import { ClientSelect } from "./ClientSelect";

const AUTO_AREA = "__auto";

/** New post: says what to write, then closes. The draft shows up on the list when it's ready. */
export function NewPostDialog({
  clients,
  defaultClientId,
  onOpenChange,
  onStarted,
  onNeedsSetup,
  onFindIdeas,
  onChooseIdeas,
}: {
  clients: { id: string; businessName: string }[];
  defaultClientId?: string | null;
  onOpenChange: (o: boolean) => void;
  onStarted: (clientAccountId: string) => void;
  onNeedsSetup: (clientAccountId: string) => void;
  onFindIdeas: (clientAccountId: string) => void;
  onChooseIdeas: (researchId: string) => void;
}) {
  const [client, setClient] = useState(defaultClientId ?? "");
  const [topic, setTopic] = useState("");
  const [more, setMore] = useState(false);
  const [keyword, setKeyword] = useState("");
  const [local, setLocal] = useState(false);
  const [area, setArea] = useState(AUTO_AREA);
  const [areas, setAreas] = useState<{ client: string; list: string[] } | null>(null);
  const [blocked, setBlocked] = useState<Extract<StartRunResult, { ok: false }> | null>(null);
  const [busy, start] = useTransition();

  useEffect(() => {
    if (!client || !local) return;
    let live = true;
    listBlogLocalAreas(client)
      .then((list) => live && setAreas({ client, list }))
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [client, local]);
  const areaList = areas?.client === client ? areas.list : [];

  const submit = () =>
    start(async () => {
      setBlocked(null);
      const r = await startNewPost(
        client,
        local ? { local: { area: area === AUTO_AREA ? undefined : area } } : { topic, keyword: keyword || undefined }
      );
      if (r.ok) {
        onStarted(client);
        return onOpenChange(false);
      }
      if (r.code === "SETUP") {
        onOpenChange(false);
        return onNeedsSetup(client);
      }
      setBlocked(r);
    });

  return (
    <Dialog open onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>New post</DialogTitle>
          <DialogDescription>It&apos;s written in the background as a draft, and nothing is published until you say so.</DialogDescription>
        </DialogHeader>

        <div className="space-y-3">
          <div className="space-y-1.5">
            <Label>Client</Label>
            <ClientSelect
              value={client}
              onChange={(c) => {
                setClient(c);
                setBlocked(null);
                setArea(AUTO_AREA);
              }}
              clients={clients}
              className="h-9"
            />
          </div>

          {!local && (
            <div className="space-y-1.5">
              <Label htmlFor="np-topic">What should it be about?</Label>
              <Input
                id="np-topic"
                value={topic}
                onChange={(e) => setTopic(e.target.value)}
                placeholder="Leave empty to pick the best idea"
                className="h-9 dark:placeholder:text-muted-foreground/60"
              />
            </div>
          )}

          <button
            type="button"
            onClick={() => setMore((v) => !v)}
            aria-expanded={more}
            className="inline-flex items-center gap-1 text-[12.5px] font-medium text-muted-foreground hover:text-foreground"
          >
            <ChevronRight className={`h-3.5 w-3.5 transition-transform ${more ? "rotate-90" : ""}`} />
            More options
          </button>

          {more && (
            <div className="space-y-3">
              {!local && (
                <div className="space-y-1.5">
                  <Label htmlFor="np-keyword">Keyword</Label>
                  <Input id="np-keyword" value={keyword} onChange={(e) => setKeyword(e.target.value)} placeholder="For example, ac repair tampa" className="h-9 dark:placeholder:text-muted-foreground/60" />
                </div>
              )}
              <label className="flex cursor-pointer items-center gap-2 text-[13px]">
                <Checkbox checked={local} onCheckedChange={(v) => setLocal(v === true)} />
                Write about one neighborhood or town
              </label>
              {local && (
                <div className="space-y-1.5">
                  <Label>Area</Label>
                  <Select value={area} onValueChange={setArea} disabled={!client}>
                    <SelectTrigger className="h-9 w-full">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value={AUTO_AREA}>Pick the area with the most local facts</SelectItem>
                      {areaList.map((a) => (
                        <SelectItem key={a} value={a}>
                          {a}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              )}
            </div>
          )}

          {blocked && (
            <div className="space-y-2 rounded-lg bg-amber-500/10 px-3 py-2.5 text-[12.5px] ring-1 ring-inset ring-amber-500/25">
              <p>{blocked.message}</p>
              {blocked.code === "NEEDS_IDEAS" && (
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    onOpenChange(false);
                    onFindIdeas(client);
                  }}
                >
                  Find new ideas
                </Button>
              )}
              {blocked.code === "LIST_WAITING" && blocked.researchId && (
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    onOpenChange(false);
                    onChooseIdeas(blocked.researchId!);
                  }}
                >
                  Choose ideas
                </Button>
              )}
            </div>
          )}
        </div>

        <DialogFooter>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button className="gap-1.5" disabled={busy || !client} onClick={submit}>
            {busy && <Loader2 className="h-4 w-4 animate-spin" />}
            Write post
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
