"use client";

import { useState } from "react";
import { Loader2 } from "lucide-react";
import type { SeoSkipReason } from "@prisma/client";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";

export const SKIP_LABEL: Record<SeoSkipReason, string> = {
  WRONG_SERVICE: "Wrong service",
  CLIENT_SAID_NO: "Client said no",
  ALREADY_HANDLED: "Already handled",
  BAD_SUGGESTION: "Bad suggestion",
  OTHER: "Other",
};

/*
 * Skip needs a reason: it goes back to Claude so it stops repeating the same mistake for this client.
 * `onSkip` is the caller's skip action (team or portal); `host` only picks the wording.
 */
export function SkipDialog({
  open,
  onOpenChange,
  onSkip,
  host = "team",
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  onSkip: (reason: SeoSkipReason, note: string) => Promise<boolean>;
  host?: "team" | "portal";
}) {
  const [reason, setReason] = useState<SeoSkipReason | null>(null);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const needsNote = reason === "OTHER" && !note.trim();
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Skip this fix</DialogTitle>
          <DialogDescription>
            {host === "team"
              ? "Why? Claude uses the reason the next time it drafts fixes for this client."
              : "Why? The reason is used the next time fixes are drafted for this client."}
          </DialogDescription>
        </DialogHeader>
        <div className="grid grid-cols-2 gap-2">
          {(Object.keys(SKIP_LABEL) as SeoSkipReason[]).map((r) => (
            <button
              key={r}
              type="button"
              onClick={() => setReason(r)}
              className={`rounded-lg px-3 py-2 text-left text-[12.5px] ring-1 ring-inset transition-colors ${reason === r ? "bg-primary/12 text-primary ring-primary/30" : "ring-border/60 hover:bg-muted/50"}`}
            >
              {SKIP_LABEL[r]}
            </button>
          ))}
        </div>
        <Textarea
          value={note}
          onChange={(e) => setNote(e.target.value.slice(0, 300))}
          placeholder={reason === "OTHER" ? "What's wrong with it? (required)" : "Optional note"}
          className="min-h-[72px] text-[13px]"
        />
        <DialogFooter>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button
            disabled={!reason || needsNote || busy}
            onClick={async () => {
              if (!reason) return;
              setBusy(true);
              const ok = await onSkip(reason, note);
              setBusy(false);
              if (ok) {
                setReason(null);
                setNote("");
              }
            }}
          >
            {busy && <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />}
            Skip fix
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
