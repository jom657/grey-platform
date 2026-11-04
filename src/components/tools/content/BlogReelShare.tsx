"use client";

import { useCallback, useEffect, useState, useTransition } from "react";
import { toast } from "sonner";
import { formatDistanceToNow } from "date-fns";
import { AlertTriangle, ExternalLink, Facebook, Instagram, Loader2, RefreshCw, RotateCcw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { getPostReelShares, sharePostReel, type PostReelView } from "@/actions/blog-meta";
import { SHARE_GATE_MESSAGE, type ReelChannel } from "@/lib/meta/share-messages";

const LABEL: Record<ReelChannel, string> = { FACEBOOK: "Facebook", INSTAGRAM: "Instagram" };

/**
 * Video card → Reels: share this Short to the client's Facebook Page and
 * Instagram account. Each click is the team's approval; nothing goes out on its own.
 */
export function BlogReelShare({
  postId,
  refreshKey,
  onOpenSettings,
}: {
  postId: string;
  /** A primitive (e.g. a timestamp): a new value re-reads the share state. */
  refreshKey?: string | number | null;
  onOpenSettings?: () => void;
}) {
  const [rows, setRows] = useState<PostReelView[] | null>(null);

  const load = useCallback(
    () =>
      getPostReelShares(postId)
        .then(setRows)
        .catch(() => setRows(null)),
    [postId]
  );
  useEffect(() => {
    void load();
  }, [load, refreshKey]);

  if (!rows || rows.every((r) => !r.gate.ok && r.gate.reason === "NO_VIDEO")) return null;

  const notConnected = rows.every((r) => !r.gate.ok && (r.gate.reason === "NOT_CONNECTED" || r.gate.reason === "PICK_PAGE"));
  if (notConnected) {
    const settings = onOpenSettings ? (
      <button type="button" className="font-medium text-primary underline-offset-2 hover:underline" onClick={onOpenSettings}>
        Blog settings
      </button>
    ) : (
      "Blog settings"
    );
    return (
      <div className="border-t border-border/60 pt-2.5">
        <p className="flex items-start gap-1.5 text-[12px] text-muted-foreground">
          <Facebook className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          <span>Connect Facebook &amp; Instagram in {settings} to share this Short as a Reel.</span>
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-2 border-t border-border/60 pt-2.5">
      {rows.map((r) => (
        <ReelRow key={r.channel} postId={postId} row={r} onDone={load} onOpenSettings={onOpenSettings} />
      ))}
    </div>
  );
}

function ReelRow({
  postId,
  row: v,
  onDone,
  onOpenSettings,
}: {
  postId: string;
  row: PostReelView;
  onDone: () => Promise<void>;
  onOpenSettings?: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [busy, start] = useTransition();
  const label = LABEL[v.channel];
  const Icon = v.channel === "FACEBOOK" ? Facebook : Instagram;

  const share = () =>
    start(async () => {
      const r = await sharePostReel(postId, v.channel);
      setOpen(false);
      if (!r.ok) toast.error(r.error);
      else if (r.processing) toast.info("Instagram is processing the Reel. It finishes here when you check back.");
      else toast.success(`Shared to ${label}`);
      await onDone();
    });
  const recheck = () => start(onDone);

  const line = (cls: string, icon: React.ReactNode, text: React.ReactNode) => (
    <p className={`flex items-start gap-1.5 text-[12px] ${cls}`}>
      {icon}
      <span>{text}</span>
    </p>
  );
  const icon = <Icon className="mt-0.5 h-3.5 w-3.5 shrink-0" />;
  const warn = <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />;
  const reason = v.gate.ok ? null : v.gate.reason;

  if (v.status === "SHARED") {
    return (
      <div className="flex flex-wrap items-center gap-2">
        {v.url && (
          <Button asChild size="sm" variant="outline" className="h-7 gap-1.5 text-[12px]">
            <a href={v.url} target="_blank" rel="noreferrer">
              <ExternalLink className="h-3 w-3" /> Open on {label}
            </a>
          </Button>
        )}
        <span className="text-[12px] text-muted-foreground">
          {label} Reel shared {v.sharedAt ? formatDistanceToNow(new Date(v.sharedAt), { addSuffix: true }) : ""}
          {v.accountName ? ` to ${v.accountName}` : ""}
        </span>
      </div>
    );
  }
  if (busy || reason === "SHARING") {
    return line(
      "text-muted-foreground",
      <Loader2 className="mt-0.5 h-3.5 w-3.5 shrink-0 animate-spin" />,
      `Sharing to ${v.accountName ?? label}…`
    );
  }
  if (reason === "PROCESSING") {
    return (
      <div className="flex flex-wrap items-center gap-2">
        {line("text-sky-700 dark:text-sky-300", icon, "Instagram is still processing. Check back in a minute.")}
        <Button size="sm" variant="ghost" className="h-7 gap-1.5 text-[12px]" onClick={recheck}>
          <RefreshCw className="h-3 w-3" /> Check again
        </Button>
      </div>
    );
  }
  if (reason === "BROKEN") {
    const settings = onOpenSettings ? (
      <button type="button" className="font-medium text-primary underline-offset-2 hover:underline" onClick={onOpenSettings}>
        Blog settings
      </button>
    ) : (
      "Blog settings"
    );
    return line("text-amber-700 dark:text-amber-300", warn, <>Reconnect Facebook in {settings} to share this Reel.</>);
  }
  if (reason === "NO_INSTAGRAM" || reason === "NOT_CONNECTED" || reason === "PICK_PAGE" || reason === "NO_VIDEO") {
    return line("text-muted-foreground", icon, SHARE_GATE_MESSAGE[reason]);
  }
  if (reason === "WAIT_WORDPRESS") {
    return (
      <div className="flex flex-wrap items-center gap-2">
        <Button size="sm" variant="outline" className="h-7 gap-1.5 text-[12px]" disabled>
          <Icon className="h-3 w-3" /> Share as {label} Reel
        </Button>
        <span className="text-[12px] text-muted-foreground">{SHARE_GATE_MESSAGE.WAIT_WORDPRESS}</span>
      </div>
    );
  }

  const failed = v.status === "FAILED" && !!v.error;
  return (
    <div className="space-y-1.5">
      {failed && line("text-rose-700 dark:text-rose-300", warn, v.error)}
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <Button size="sm" variant={failed ? "outline" : "default"} className="h-7 gap-1.5 text-[12px]">
            {failed ? <RotateCcw className="h-3 w-3" /> : <Icon className="h-3 w-3" />}
            {failed ? `Try ${label} again` : `Share as ${label} Reel`}
          </Button>
        </PopoverTrigger>
        <PopoverContent align="start" className="w-[min(420px,90vw)] space-y-2.5 p-3.5">
          <p className="text-[12px] text-muted-foreground">
            Shares publicly to <span className="font-medium text-foreground">{v.accountName ?? label}</span>.
          </p>
          {v.preview && (
            <p className="max-h-48 overflow-y-auto whitespace-pre-wrap rounded-md bg-muted/60 p-2.5 text-[12px] leading-relaxed text-muted-foreground">
              {v.preview}
            </p>
          )}
          <div className="flex justify-end gap-2">
            <Button size="sm" variant="ghost" className="h-8" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button size="sm" className="h-8 gap-1.5" disabled={busy} onClick={share}>
              {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Icon className="h-3.5 w-3.5" />}
              Share
            </Button>
          </div>
        </PopoverContent>
      </Popover>
    </div>
  );
}
