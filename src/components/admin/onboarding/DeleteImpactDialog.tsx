"use client";

import { useEffect, useRef, useState } from "react";
import { AlertTriangle, Trash2, Archive, Loader2 } from "lucide-react";
import type { DeleteImpact } from "@/actions/onboarding-builder";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "@/components/ui/dialog";

// A confirm dialog that first loads the real impact of a delete, then explains
// whether it will permanently remove the row (nothing uses it) or retire it
// (a client has data — kept read-only). One dialog for all four entity kinds.
export function DeleteImpactDialog({
  kind,
  entityId,
  loadImpact,
  onConfirm,
  onClose,
}: {
  kind: "group" | "service" | "form" | "question";
  /** stable id of the row being deleted — the impact loads once per id */
  entityId: string;
  loadImpact: () => Promise<DeleteImpact>;
  onConfirm: () => void;
  onClose: () => void;
}) {
  const [impact, setImpact] = useState<DeleteImpact | null>(null);
  const [failed, setFailed] = useState(false);
  const loadRef = useRef(loadImpact);
  useEffect(() => {
    loadRef.current = loadImpact;
  });

  useEffect(() => {
    let alive = true;
    loadRef.current()
      .then((i) => alive && setImpact(i))
      .catch(() => alive && setFailed(true));
    return () => {
      alive = false;
    };
  }, [entityId]);

  const retire = impact?.mode === "retire";
  const reasons = impact ? impactReasons(kind, impact) : [];

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            {retire ? <Archive className="h-4 w-4 text-amber-500" /> : <Trash2 className="h-4 w-4 text-destructive" />}
            {retire ? "Retire" : "Delete"} {KIND_NOUN[kind]}
            {impact && <span className="font-normal text-muted-foreground">— “{impact.label}”</span>}
          </DialogTitle>
          <DialogDescription>
            {!impact && !failed && "Checking what depends on this…"}
            {failed && "Couldn't check impact. You can still proceed."}
            {impact &&
              (retire
                ? "This is in use, so it will be retired — hidden from new clients, but anyone who already answered keeps their data read-only."
                : "Nothing depends on this, so it will be permanently deleted.")}
          </DialogDescription>
        </DialogHeader>

        <div className="min-h-[3.5rem] py-1">
          {!impact && !failed && (
            <div className="flex items-center gap-2 text-sm text-muted-foreground">
              <Loader2 className="h-4 w-4 animate-spin" /> Loading impact…
            </div>
          )}
          {impact && reasons.length > 0 && (
            <ul className="space-y-1.5 rounded-lg border border-amber-500/25 bg-amber-500/10 px-3 py-2.5 text-[13px] text-amber-700 dark:text-amber-300">
              {reasons.map((r, i) => (
                <li key={i} className="flex items-start gap-2">
                  <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                  {r}
                </li>
              ))}
            </ul>
          )}
          {impact && reasons.length === 0 && (
            <p className="rounded-lg border border-border/60 bg-muted/30 px-3 py-2.5 text-[13px] text-muted-foreground">
              No clients, answers, or child items reference this — safe to remove for good.
            </p>
          )}
        </div>

        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
          <Button
            variant={retire ? "default" : "destructive"}
            disabled={!impact && !failed}
            onClick={() => {
              onConfirm();
              onClose();
            }}
          >
            {retire ? "Retire it" : "Delete permanently"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

const KIND_NOUN: Record<string, string> = {
  group: "group",
  service: "service",
  form: "form",
  question: "question",
};

function impactReasons(kind: string, i: DeleteImpact): string[] {
  const out: string[] = [];
  if (i.holds > 0) out.push(`${i.holds} client${i.holds === 1 ? "" : "s"} currently hold${i.holds === 1 ? "s" : ""} this — billing history is kept.`);
  if (i.offerings > 0) out.push(`${i.offerings} service${i.offerings === 1 ? "" : "s"} under this group will be retired too.`);
  if (i.answers > 0) out.push(`${i.answers} client${i.answers === 1 ? "" : "s"} answered this — their answers stay visible read-only.`);
  void kind;
  return out;
}
