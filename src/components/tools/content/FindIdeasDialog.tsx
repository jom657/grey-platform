"use client";

import { useState, useTransition } from "react";
import { Loader2 } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { findNewIdeas } from "@/actions/blog-content";
import type { StartRunResult } from "@/lib/blog/content-runs";
import { ClientSelect } from "./ClientSelect";

/** Find new ideas: closes as soon as the search starts. */
export function FindIdeasDialog({
  clients,
  defaultClientId,
  onOpenChange,
  onStarted,
  onNeedsSetup,
  onChooseIdeas,
}: {
  clients: { id: string; businessName: string }[];
  defaultClientId?: string | null;
  onOpenChange: (o: boolean) => void;
  onStarted: (clientAccountId: string) => void;
  onNeedsSetup: (clientAccountId: string) => void;
  onChooseIdeas: (researchId: string) => void;
}) {
  const [client, setClient] = useState(defaultClientId ?? "");
  const [focus, setFocus] = useState("");
  const [blocked, setBlocked] = useState<Extract<StartRunResult, { ok: false }> | null>(null);
  const [busy, start] = useTransition();

  const submit = () =>
    start(async () => {
      setBlocked(null);
      const r = await findNewIdeas(client, focus || undefined);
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
          <DialogTitle>Find new ideas</DialogTitle>
          <DialogDescription>This looks for topics the client could rank for. You choose which ones to keep, and nothing is written yet.</DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <div className="space-y-1.5">
            <Label>Client</Label>
            <ClientSelect
              value={client}
              onChange={(c) => {
                setClient(c);
                setBlocked(null);
              }}
              clients={clients}
              className="h-9"
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="fi-focus">Anything to focus on?</Label>
            <Input id="fi-focus" value={focus} onChange={(e) => setFocus(e.target.value)} placeholder="For example, water heaters" className="h-9 dark:placeholder:text-muted-foreground/60" />
          </div>
          {blocked && (
            <div className="space-y-2 rounded-lg bg-amber-500/10 px-3 py-2.5 text-[12.5px] ring-1 ring-inset ring-amber-500/25">
              <p>{blocked.message}</p>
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
            Find ideas
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
