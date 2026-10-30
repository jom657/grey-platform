"use client";

import { useCallback, useEffect, useState, useTransition } from "react";
import { toast } from "sonner";
import { formatDistanceToNow } from "date-fns";
import { AlertTriangle, ExternalLink, Loader2, RotateCcw, Youtube } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { getPostYoutube, uploadPostToYoutube, type PostYoutubeView } from "@/actions/blog-youtube";

const FORCED_PRIVATE = "YouTube kept this private: the Google Cloud project needs YouTube's API audit.";
const WAIT_WORDPRESS = "Publish the post first so the description can link to it.";

/**
 * Video card → YouTube: upload this Short to the client's connected channel. The
 * click is the team's approval; nothing uploads on its own.
 * `onConnectedChange` lets the card hide its manual "Copy YouTube description".
 */
export function BlogYoutubeUpload({
  postId,
  refreshKey,
  onConnectedChange,
  onOpenSettings,
}: {
  postId: string;
  /** A primitive (e.g. a timestamp): a new value re-reads the YouTube state. */
  refreshKey?: string | number | null;
  onConnectedChange?: (connected: boolean) => void;
  onOpenSettings?: () => void;
}) {
  const [v, setV] = useState<PostYoutubeView | null>(null);
  const [open, setOpen] = useState(false);
  const [busy, start] = useTransition();

  const load = useCallback(
    () =>
      getPostYoutube(postId)
        .then((r) => {
          setV(r);
          onConnectedChange?.(!!r && r.channelTitle !== null && !(r.gate.ok === false && r.gate.reason === "BROKEN"));
        })
        .catch(() => setV(null)),
    [postId, onConnectedChange]
  );
  useEffect(() => {
    void load();
  }, [load, refreshKey]);

  const upload = () =>
    start(async () => {
      const r = await uploadPostToYoutube(postId);
      setOpen(false);
      if (!r.ok) toast.error(r.error);
      else if (r.forcedPrivate) toast.warning(FORCED_PRIVATE);
      else toast.success("Uploaded to YouTube");
      await load();
    });

  if (!v || (!v.gate.ok && v.gate.reason === "NO_VIDEO")) return null;

  const line = (cls: string, icon: React.ReactNode, text: React.ReactNode) => (
    <p className={`flex items-start gap-1.5 text-[12px] ${cls}`}>
      {icon}
      <span>{text}</span>
    </p>
  );
  const icon = <Youtube className="mt-0.5 h-3.5 w-3.5 shrink-0" />;
  const warn = <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />;

  let body: React.ReactNode;
  if (v.status === "UPLOADED" && v.url) {
    body = (
      <div className="space-y-1">
        <div className="flex flex-wrap items-center gap-2">
          <Button asChild size="sm" variant="outline" className="h-7 gap-1.5 text-[12px]">
            <a href={v.url} target="_blank" rel="noreferrer">
              <ExternalLink className="h-3 w-3" /> Watch on YouTube
            </a>
          </Button>
          <span className="text-[12px] text-muted-foreground">
            Uploaded {v.uploadedAt ? formatDistanceToNow(new Date(v.uploadedAt), { addSuffix: true }) : ""}
            {v.channelTitle ? ` to ${v.channelTitle}` : ""}
          </span>
        </div>
        {v.privacy === "private" && line("text-amber-700 dark:text-amber-300", warn, FORCED_PRIVATE)}
      </div>
    );
  } else if (busy || (!v.gate.ok && v.gate.reason === "UPLOADING")) {
    body = line(
      "text-muted-foreground",
      <Loader2 className="mt-0.5 h-3.5 w-3.5 shrink-0 animate-spin" />,
      `Uploading to ${v.channelTitle ?? "YouTube"}…`
    );
  } else if (!v.gate.ok && (v.gate.reason === "NOT_CONNECTED" || v.gate.reason === "BROKEN")) {
    const broken = v.gate.reason === "BROKEN";
    const settings = onOpenSettings ? (
      <button type="button" className="font-medium text-primary underline-offset-2 hover:underline" onClick={onOpenSettings}>
        Blog settings
      </button>
    ) : (
      "Blog settings"
    );
    body = line(
      broken ? "text-amber-700 dark:text-amber-300" : "text-muted-foreground",
      broken ? warn : icon,
      <>
        {broken ? "Reconnect" : "Connect"} YouTube in {settings} to upload this Short.
      </>
    );
  } else if (!v.gate.ok && v.gate.reason === "WAIT_WORDPRESS") {
    body = (
      <div className="flex flex-wrap items-center gap-2">
        <Button size="sm" variant="outline" className="h-7 gap-1.5 text-[12px]" disabled>
          <Youtube className="h-3 w-3" /> Upload to YouTube
        </Button>
        <span className="text-[12px] text-muted-foreground">{WAIT_WORDPRESS}</span>
      </div>
    );
  } else {
    body = (
      <div className="space-y-1.5">
        {v.status === "FAILED" && v.error && line("text-rose-700 dark:text-rose-300", warn, v.error)}
        <Popover open={open} onOpenChange={setOpen}>
          <PopoverTrigger asChild>
            <Button size="sm" variant={v.status === "FAILED" ? "outline" : "default"} className="h-7 gap-1.5 text-[12px]">
              {v.status === "FAILED" ? <RotateCcw className="h-3 w-3" /> : <Youtube className="h-3 w-3" />}
              {v.status === "FAILED" ? "Try again" : "Upload to YouTube"}
            </Button>
          </PopoverTrigger>
          <PopoverContent align="start" className="w-[min(420px,90vw)] space-y-2.5 p-3.5">
            <p className="text-[12px] text-muted-foreground">
              Uploads publicly to <span className="font-medium text-foreground">{v.channelTitle}</span>.
            </p>
            {v.preview && (
              <>
                <p className="text-[13px] font-semibold leading-snug">{v.preview.title}</p>
                <p className="max-h-48 overflow-y-auto whitespace-pre-wrap rounded-md bg-muted/60 p-2.5 text-[12px] leading-relaxed text-muted-foreground">
                  {v.preview.description}
                </p>
              </>
            )}
            <div className="flex justify-end gap-2">
              <Button size="sm" variant="ghost" className="h-8" onClick={() => setOpen(false)}>
                Cancel
              </Button>
              <Button size="sm" className="h-8 gap-1.5" disabled={busy} onClick={upload}>
                {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Youtube className="h-3.5 w-3.5" />}
                Upload
              </Button>
            </div>
          </PopoverContent>
        </Popover>
      </div>
    );
  }

  return <div className="border-t border-border/60 pt-2.5">{body}</div>;
}
