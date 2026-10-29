"use client";

import { useCallback, useEffect, useState, useTransition } from "react";
import { toast } from "sonner";
import { Loader2, MapPin, Sparkles } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { cn } from "@/lib/utils";
import { createBlogPostNow, listBlogLocalAreas } from "@/actions/blog";
import { ClientSelect } from "./ClientSelect";
import { ClientServicesCard } from "@/components/tools/photos/ClientServicesCard";

type Kind = "AUTHORITY" | "LOCAL";
const AUTO_AREA = "__auto";

// "Create post": the agent writes one draft for the chosen client right now.
// Nothing is published; the post lands in the table for the user to send.
export function CreatePostDialog({
  open,
  onOpenChange,
  clients,
  defaultClientId,
  onCreated,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  clients: { id: string; businessName: string }[];
  defaultClientId?: string | null;
  onCreated: (blogPostId?: string) => void;
}) {
  const [client, setClient] = useState(defaultClientId ?? "");
  const [kind, setKind] = useState<Kind>("AUTHORITY");
  const [topic, setTopic] = useState("");
  const [keyword, setKeyword] = useState("");
  const [area, setArea] = useState(AUTO_AREA);
  // Areas belong to the client they were loaded for; another client shows none until loaded.
  const [loaded, setLoaded] = useState<{ client: string; areas: string[] } | null>(null);
  const areas = loaded?.client === client ? loaded.areas : [];
  const [writing, startWriting] = useTransition();
  // The client whose service list is known to be empty (the writer needs one).
  const [noServicesFor, setNoServicesFor] = useState<string | null>(null);
  const onList = useCallback((s: string[]) => setNoServicesFor(s.length ? null : client), [client]);
  const missingServices = !!client && noServicesFor === client;

  useEffect(() => {
    if (!client || kind !== "LOCAL") return;
    let live = true;
    listBlogLocalAreas(client)
      .then((a) => live && setLoaded({ client, areas: a }))
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [client, kind]);

  const create = () =>
    startWriting(async () => {
      const r = await createBlogPostNow(
        client,
        kind === "LOCAL" ? { kind, area: area === AUTO_AREA ? undefined : area } : { topic, keyword }
      );
      if (!r.ok) return void toast.error(r.message || "The agent couldn't write the post");
      toast.success("Draft ready");
      setTopic("");
      setKeyword("");
      onCreated(r.blogPostId);
      onOpenChange(false);
    });

  return (
    <Dialog open={open} onOpenChange={(o) => !writing && onOpenChange(o)}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Create a blog post</DialogTitle>
          <DialogDescription>
            {kind === "LOCAL"
              ? "The agent writes a post about one neighborhood or town, built on real local facts (reviews, job photos, searches that mention it). It's saved as a draft for review."
              : "The agent writes a blog post from the topic you type, or the client's next queued keyword. With none queued it researches keywords first and picks the best one. It's saved as a draft for review."}
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-3">
          <div className="space-y-1.5">
            <Label>Client</Label>
            <ClientSelect
              value={client}
              onChange={(c) => {
                setClient(c);
                setArea(AUTO_AREA);
              }}
              clients={clients}
              disabled={writing}
              className="h-9"
            />
            {clients.length === 0 && (
              <p className="text-[12px] text-muted-foreground">Add clients in Automations → Blog &amp; Social first.</p>
            )}
          </div>
          {client && <ClientServicesCard key={client} clientId={client} hideWhenFilled onList={onList} />}

          <div className="space-y-1.5">
            <Label>Kind of post</Label>
            <div role="radiogroup" className="grid grid-cols-2 gap-1 rounded-lg bg-muted/70 p-1">
              {(
                [
                  ["AUTHORITY", "Keyword post"],
                  ["LOCAL", "Local post"],
                ] as const
              ).map(([value, label]) => (
                <button
                  key={value}
                  type="button"
                  role="radio"
                  aria-checked={kind === value}
                  disabled={writing}
                  onClick={() => {
                    setKind(value);
                    setArea(AUTO_AREA);
                  }}
                  className={cn(
                    "h-8 rounded-md text-[13px] font-medium transition-colors",
                    kind === value
                      ? "bg-background text-foreground shadow-xs ring-1 ring-border/60"
                      : "text-muted-foreground hover:text-foreground"
                  )}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          {kind === "LOCAL" ? (
            <div className="space-y-1.5">
              <Label>Area</Label>
              <Select value={area} onValueChange={setArea} disabled={writing || !client}>
                <SelectTrigger className="h-9 w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={AUTO_AREA}>Pick for me (the area with the most local data)</SelectItem>
                  {areas.map((a) => (
                    <SelectItem key={a} value={a}>
                      {a}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <p className="flex items-start gap-1.5 text-[12px] text-muted-foreground">
                <MapPin className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                {client && areas.length === 0
                  ? "No areas yet: add them in Blog settings, or fill in the client's service area."
                  : "Areas come from Blog settings, or the client's service area."}
              </p>
            </div>
          ) : (
            <>
              <div className="space-y-1.5">
                <Label htmlFor="cp-topic">Topic (optional)</Label>
                <Input
                  id="cp-topic"
                  placeholder="Leave blank: next queued keyword, or research one"
                  value={topic}
                  disabled={writing}
                  onChange={(e) => setTopic(e.target.value)}
                  className="h-9"
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="cp-keyword">Keyword (optional)</Label>
                <Input
                  id="cp-keyword"
                  placeholder="e.g. ac repair tampa"
                  value={keyword}
                  disabled={writing || !topic.trim()}
                  onChange={(e) => setKeyword(e.target.value)}
                  className="h-9"
                />
              </div>
            </>
          )}
          {writing && (
            <p className="flex items-center gap-2 rounded-lg bg-primary/8 px-3 py-2 text-[12.5px] text-primary ring-1 ring-inset ring-primary/20">
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
              Writing the post. This takes 2 to 5 minutes, up to 10 when it researches keywords first. Keep this open.
            </p>
          )}
        </div>

        <DialogFooter>
          <Button variant="ghost" disabled={writing} onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button className="gap-1.5" disabled={writing || !client || missingServices} onClick={create}>
            {writing ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />}
            Create draft
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
