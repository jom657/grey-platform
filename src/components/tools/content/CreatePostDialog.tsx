"use client";

import { useCallback, useState, useTransition } from "react";
import { toast } from "sonner";
import { Loader2, Sparkles } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { createBlogPostNow } from "@/actions/blog";
import { ClientSelect } from "./ClientSelect";
import { ClientServicesCard } from "@/components/tools/photos/ClientServicesCard";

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
  const [topic, setTopic] = useState("");
  const [keyword, setKeyword] = useState("");
  const [writing, startWriting] = useTransition();
  // The client whose service list is known to be empty (the writer needs one).
  const [noServicesFor, setNoServicesFor] = useState<string | null>(null);
  const onList = useCallback((s: string[]) => setNoServicesFor(s.length ? null : client), [client]);
  const missingServices = !!client && noServicesFor === client;

  const create = () =>
    startWriting(async () => {
      const r = await createBlogPostNow(client, { topic, keyword });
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
            The agent writes a blog post from the topic you type, or the client&apos;s next queued keyword. With none queued it
            researches keywords first and picks the best one. It&apos;s saved as a draft for review.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-3">
          <div className="space-y-1.5">
            <Label>Client</Label>
            <ClientSelect
              value={client}
              onChange={setClient}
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
