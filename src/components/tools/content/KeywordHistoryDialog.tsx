"use client";

import { useEffect, useState } from "react";
import { Loader2 } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { listKeywordResearch } from "@/actions/blog-research";
import { KeywordsView } from "./KeywordsView";
import { teamKeywordHistoryActions } from "./content-actions";

type Runs = Awaited<ReturnType<typeof listKeywordResearch>>;

/** Earlier keyword lists, with their scores. */
export function KeywordHistoryDialog({ clientAccountId, onOpenChange }: { clientAccountId?: string; onOpenChange: (o: boolean) => void }) {
  const [runs, setRuns] = useState<Runs | null>(null);
  useEffect(() => {
    let live = true;
    listKeywordResearch(clientAccountId).then((all) => live && setRuns(all.filter((r) => r.status !== "PENDING_APPROVAL")));
    return () => {
      live = false;
    };
  }, [clientAccountId]);
  return (
    <Dialog open onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-4xl">
        <DialogHeader>
          <DialogTitle>Keyword history</DialogTitle>
          <DialogDescription>Keyword lists that were saved, dismissed, or picked by a blog run.</DialogDescription>
        </DialogHeader>
        {runs ? (
          <KeywordsView initialRuns={runs} actions={teamKeywordHistoryActions()} />
        ) : (
          <div className="flex justify-center py-10">
            <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
