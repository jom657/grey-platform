"use client";

import { useState, useTransition } from "react";
import { toast } from "sonner";
import type { SocialChannel } from "@prisma/client";
import { Loader2 } from "lucide-react";
import { markSocialPostedAction } from "@/actions/blog";
import { CHANNEL_LABELS } from "@/lib/blog/constants";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";

/** Manual channel posted by hand: paste the link so it shows live and counts as a placement. */
export function MarkPostedDialog({
  blogPostId,
  channel,
  open,
  onOpenChange,
  onDone,
}: {
  blogPostId: string;
  channel: SocialChannel;
  open: boolean;
  onOpenChange: (o: boolean) => void;
  onDone: () => void;
}) {
  const [url, setUrl] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, start] = useTransition();
  const label = CHANNEL_LABELS[channel];

  const submit = () =>
    start(async () => {
      const r = await markSocialPostedAction(blogPostId, channel, url);
      if (!r.ok) return setError(r.error);
      toast.success(`${label} marked as posted`);
      onOpenChange(false);
      onDone();
    });

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent onClick={(e) => e.stopPropagation()} className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Mark {label} as posted</DialogTitle>
          <DialogDescription>Paste the link to the post you published. It then shows as live and counts as a placement.</DialogDescription>
        </DialogHeader>
        <form
          className="space-y-2"
          onSubmit={(e) => {
            e.preventDefault();
            submit();
          }}
        >
          <Label htmlFor="mark-posted-url">Link to the post</Label>
          <Input
            id="mark-posted-url"
            type="url"
            inputMode="url"
            autoFocus
            placeholder="https://www.linkedin.com/posts/..."
            value={url}
            onChange={(e) => {
              setUrl(e.target.value);
              setError(null);
            }}
            aria-invalid={!!error}
          />
          {error && <p className="text-[12.5px] text-destructive">{error}</p>}
          <DialogFooter className="pt-2">
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={busy}>
              {busy && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              Mark as posted
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
