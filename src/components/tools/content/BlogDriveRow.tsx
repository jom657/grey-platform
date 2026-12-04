"use client";

import { useTransition } from "react";
import { toast } from "sonner";
import { CircleAlert, ExternalLink, FolderOpen, Loader2, RotateCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { retryBlogDrive } from "@/actions/blog";
import { Chip, SOCIAL_STATUS } from "./shared";

export const driveFolderUrl = (folderId: string) => `https://drive.google.com/drive/folders/${folderId}`;

/** The post's Drive status on the Blog tab: saved (with the folder link), failed (with Retry) or not saved yet. */
export function BlogDriveRow({
  postId,
  on,
  folderId,
  deliveredAt,
  error,
  onChanged,
}: {
  postId: string;
  /** driveDeliveryOn for this client. */
  on: boolean;
  folderId: string | null;
  deliveredAt: Date | null;
  error: string | null;
  onChanged: () => void;
}) {
  const [busy, start] = useTransition();
  const delivered = !!deliveredAt && !!folderId;
  if (!on && !delivered && !error) return null;

  const retry = () =>
    start(async () => {
      const r = await retryBlogDrive(postId);
      if (r.ok) toast.success("Saved to Drive");
      else toast.error(r.error);
      onChanged();
    });

  return (
    <div className="space-y-1.5 rounded-xl border border-border/60 px-3 py-2.5">
      <div className="flex flex-wrap items-center gap-2">
        <FolderOpen className="h-4 w-4 text-muted-foreground" />
        <span className="text-[13px] font-semibold">Drive</span>
        {delivered ? (
          <>
            <Chip className={SOCIAL_STATUS.PUBLISHED.cls}>Saved to Drive</Chip>
            <a
              href={driveFolderUrl(folderId!)}
              target="_blank"
              rel="noreferrer"
              className="ml-auto inline-flex items-center gap-1 text-[12px] text-primary hover:underline"
            >
              Open folder <ExternalLink className="h-3 w-3" />
            </a>
          </>
        ) : error ? (
          <Button size="sm" variant="outline" className="ml-auto h-7 gap-1" disabled={busy} onClick={retry}>
            {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RotateCw className="h-3.5 w-3.5" />} Retry
          </Button>
        ) : (
          <Chip className={SOCIAL_STATUS.PENDING.cls}>Not saved yet</Chip>
        )}
      </div>
      {!delivered && error && (
        <p className="flex items-start gap-1.5 text-[12px] text-rose-700 dark:text-rose-300">
          <CircleAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" /> {error}
        </p>
      )}
    </div>
  );
}
