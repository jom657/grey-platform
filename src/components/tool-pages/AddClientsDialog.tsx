"use client";

// Puts clients the agency already has on a tool, several at once. Called "Turn on clients" on the page
// ("Set up clients" for LSA): "Add clients" read as creating a new client.
import { useState, useTransition } from "react";
import { Power } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { matchesName } from "@/lib/tool-pages/client-list";
import { portalErrorText } from "@/lib/tool-pages/types";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { ClientSearch } from "./ClientSearch";

type Props = {
  candidates: { id: string; businessName: string }[];
  onAdd: (ids: string[]) => Promise<{ ok: true } | { ok: false; error: string }>;
  disabledReason?: string;
  /** The button's verb: "Turn on" makes "Turn on clients" and "Turn on 3 clients". */
  verb?: string;
  /** The toast's word after it worked, e.g. "turned on". */
  done?: string;
  /** What happens to the picked clients. */
  description: string;
  /** Shown when every client already uses the tool. */
  emptyText?: string;
};

export function AddClientsDialog({
  candidates,
  onAdd,
  disabledReason,
  verb = "Turn on",
  done = "turned on",
  description,
  emptyText = "Every client is already turned on.",
}: Props) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  const shown = candidates.filter((c) => matchesName(c.businessName, query));
  const allShown = shown.length > 0 && shown.every((c) => picked.has(c.id));
  const noun = (n: number) => (n === 1 ? "client" : "clients");

  const onOpenChange = (next: boolean) => {
    setOpen(next);
    if (!next) {
      setPicked(new Set());
      setQuery("");
      setError(null);
    }
  };

  const toggle = (id: string) =>
    setPicked((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });

  /** Pick or unpick every client the search shows; picks hidden by the search stay. */
  const toggleShown = () =>
    setPicked((s) => {
      const n = new Set(s);
      for (const c of shown) {
        if (allShown) n.delete(c.id);
        else n.add(c.id);
      }
      return n;
    });

  const submit = () =>
    start(async () => {
      setError(null);
      const n = picked.size;
      try {
        const res = await onAdd([...picked]);
        if (!res.ok) {
          setError(res.error);
          return;
        }
        toast.success(`${n} ${noun(n)} ${done}`);
        onOpenChange(false);
      } catch {
        setError(portalErrorText("other"));
      }
    });

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogTrigger asChild>
        <Button disabled={!!disabledReason} title={disabledReason}><Power aria-hidden />{verb} clients</Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{verb} clients</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        {candidates.length === 0 ? (
          <p className="text-sm text-muted-foreground">{emptyText}</p>
        ) : (
          <div className="min-w-0 space-y-3">
            <ClientSearch value={query} onChange={setQuery} />
            <div className="flex min-h-8 items-center justify-between gap-3 text-sm text-muted-foreground">
              <span role="status">{picked.size} of {candidates.length} picked</span>
              {shown.length > 0 ? (
                <Button type="button" size="sm" variant="ghost" onClick={toggleShown}>
                  {allShown ? "Unpick" : "Pick"} {query.trim() ? `these ${shown.length}` : `all ${shown.length}`}
                </Button>
              ) : null}
            </div>
            {/* A fixed height, so the dialog doesn't jump while searching. */}
            <ul className="h-72 overflow-y-auto rounded-lg border border-border p-1">
              {shown.length === 0 ? <li className="p-3 text-sm text-muted-foreground">No clients match &quot;{query.trim()}&quot;.</li> : null}
              {shown.map((c) => (
                <li key={c.id}>
                  <label htmlFor={`add-${c.id}`} className="flex cursor-pointer items-center gap-3 rounded-md px-3 py-2 text-sm text-foreground hover:bg-muted">
                    <Checkbox id={`add-${c.id}`} checked={picked.has(c.id)} onCheckedChange={() => toggle(c.id)} />
                    <span className="min-w-0 break-words">{c.businessName}</span>
                  </label>
                </li>
              ))}
            </ul>
          </div>
        )}
        {error ? <p role="alert" className="text-sm text-destructive">{error}</p> : null}
        {candidates.length > 0 ? (
          <DialogFooter>
            <Button disabled={pending || picked.size === 0} onClick={submit}>
              {pending ? "Saving…" : picked.size === 0 ? `${verb} clients` : `${verb} ${picked.size} ${noun(picked.size)}`}
            </Button>
          </DialogFooter>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}
