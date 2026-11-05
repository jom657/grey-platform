"use client";

import { useState } from "react";
import { toast } from "sonner";
import { Loader2, Trash2 } from "lucide-react";
import { deleteBlogTopic } from "@/actions/blog";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";

/** Removes an idea that isn't written yet, after asking. */
export function RemoveTopicButton({ topicId, title, onRemoved }: { topicId: string; title: string; onRemoved: () => void }) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  if (busy) return <Loader2 className="h-3.5 w-3.5 animate-spin text-muted-foreground" />;
  const remove = async () => {
    setBusy(true);
    const res = await deleteBlogTopic(topicId);
    if (res.ok) toast.success("Idea removed");
    else toast.error(res.error);
    setBusy(false);
    onRemoved();
  };
  return (
    <>
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          setOpen(true);
        }}
        title="Remove this idea"
        aria-label="Remove this idea"
        className="grid h-8 w-8 shrink-0 place-items-center rounded-md text-muted-foreground hover:bg-rose-500/10 hover:text-rose-600 dark:hover:text-rose-400"
      >
        <Trash2 className="h-3.5 w-3.5" />
      </button>
      <AlertDialog open={open} onOpenChange={setOpen}>
        <AlertDialogContent onClick={(e) => e.stopPropagation()}>
          <AlertDialogHeader>
            <AlertDialogTitle>Remove this idea?</AlertDialogTitle>
            <AlertDialogDescription>&ldquo;{title}&rdquo; won&apos;t be written. This can&apos;t be undone.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction className="bg-destructive text-white hover:bg-destructive/90" onClick={remove}>
              Remove idea
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
