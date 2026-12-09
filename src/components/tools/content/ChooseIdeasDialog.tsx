"use client";

import { useEffect, useState, useTransition } from "react";
import { toast } from "sonner";
import { Loader2 } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Textarea } from "@/components/ui/textarea";
import type { ChooserActions, ChooserView } from "./content-actions";
import { signalsLabel } from "@/lib/blog/research/score";
import type { ChooserRow } from "@/lib/blog/content-row";
import { Chip, TONE } from "./shared";

const LABEL_TONE: Record<ChooserRow["label"], string> = {
  "Good chance": TONE.EMERALD,
  Harder: TONE.AMBER,
  "Not worth writing": TONE.MUTED,
  "Not scored yet": TONE.SKY,
};

type Chooser = ChooserView;

/** Choose which ideas from a new keyword list to keep. */
export function ChooseIdeasDialog({
  researchId,
  details,
  actions,
  readOnly = false,
  onOpenChange,
  onDone,
}: {
  researchId: string;
  details: boolean;
  /** The team's actions on Tools → Content, the portal's on the agency Content page. */
  actions: ChooserActions;
  /** A read-only viewer: the list without the buttons. */
  readOnly?: boolean;
  onOpenChange: (o: boolean) => void;
  onDone: (saved: boolean) => void;
}) {
  const [list, setList] = useState<Chooser | null | undefined>(undefined);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [rejecting, setRejecting] = useState(false);
  const [note, setNote] = useState("");
  const [busy, start] = useTransition();
  const load = actions.load;

  useEffect(() => {
    let live = true;
    load(researchId).then((l) => {
      if (!live) return;
      setList(l);
      setPicked(new Set(l?.rows.filter((r) => r.ticked).map((r) => r.keyword)));
    });
    return () => {
      live = false;
    };
  }, [researchId, load]);

  const toggle = (keyword: string, on: boolean) =>
    setPicked((s) => {
      const n = new Set(s);
      if (on) n.add(keyword);
      else n.delete(keyword);
      return n;
    });

  const save = () =>
    start(async () => {
      const r = await actions.approve(researchId, [...picked]);
      if (!r.ok) return void toast.error(r.error);
      toast.success(r.message);
      onDone(true);
      onOpenChange(false);
    });
  const reject = () =>
    start(async () => {
      const r = await actions.reject(researchId, note);
      if (!r.ok) return void toast.error(r.error);
      toast.success("List dismissed. The next search follows your note.");
      onDone(false);
      onOpenChange(false);
    });

  return (
    <Dialog open onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>Choose ideas{list ? ` for ${list.clientName}` : ""}</DialogTitle>
          <DialogDescription>The ideas you save go on the Ideas list, ready to write.</DialogDescription>
        </DialogHeader>

        {list === undefined ? (
          <div className="flex justify-center py-10">
            <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
          </div>
        ) : list === null ? (
          <p className="py-6 text-center text-[13px] text-muted-foreground">Someone has already chosen from this list.</p>
        ) : (
          <ul className="divide-y divide-border/50 rounded-xl border border-border/60">
            {list.rows.map((r) => {
              const raw = list.research.find((x) => x.keyword === r.keyword);
              return (
                <li key={r.keyword}>
                  <label className={`flex items-start gap-3 px-3 py-2.5 ${r.tickable ? "cursor-pointer" : "opacity-60"}`}>
                    <Checkbox
                      className="mt-0.5"
                      disabled={!r.tickable}
                      checked={picked.has(r.keyword)}
                      onCheckedChange={(v) => toggle(r.keyword, v === true)}
                      aria-label={r.title}
                    />
                    <span className="min-w-0 flex-1">
                      <span className="block text-[13px] font-medium leading-snug">{r.title}</span>
                      {r.service && <span className="block text-[12px] text-muted-foreground">{r.service}</span>}
                      {details && raw && (
                        <span className="mt-0.5 block text-[11.5px] tabular-nums text-muted-foreground">
                          {r.keyword}: score {raw.score}, {signalsLabel(raw.signals)}
                          {raw.currentRank != null ? `, rank ${raw.currentRank}` : ""}
                          {raw.aiOverview?.detected ? ", AI Overview" : ""}
                        </span>
                      )}
                    </span>
                    <Chip className={LABEL_TONE[r.label]}>{r.label}</Chip>
                  </label>
                </li>
              );
            })}
          </ul>
        )}

        {list && rejecting && (
          <Textarea rows={2} placeholder="What should the next search focus on?" value={note} onChange={(e) => setNote(e.target.value)} />
        )}

        {list && !readOnly && (
          <DialogFooter>
            {rejecting ? (
              <>
                <Button variant="ghost" disabled={busy} onClick={() => setRejecting(false)}>
                  Back
                </Button>
                <Button variant="destructive" disabled={busy} onClick={reject}>
                  Dismiss this list
                </Button>
              </>
            ) : (
              <>
                <Button variant="outline" disabled={busy} onClick={() => setRejecting(true)}>
                  None of these
                </Button>
                <Button className="gap-1.5" disabled={busy || picked.size === 0} onClick={save}>
                  {busy && <Loader2 className="h-4 w-4 animate-spin" />}
                  Save {picked.size} {picked.size === 1 ? "idea" : "ideas"}
                </Button>
              </>
            )}
          </DialogFooter>
        )}
      </DialogContent>
    </Dialog>
  );
}
