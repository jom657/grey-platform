"use client";

import { useState, useTransition } from "react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";

type Props = {
  candidates: { id: string; businessName: string }[];
  onAdd: (ids: string[]) => Promise<void> | void;
  disabledReason?: string;
};

export function AddClientsDialog({ candidates, onAdd, disabledReason }: Props) {
  const [open, setOpen] = useState(false);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [pending, start] = useTransition();

  const toggle = (id: string) =>
    setPicked((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button size="sm" disabled={!!disabledReason} title={disabledReason}>Add clients</Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Add clients</DialogTitle>
          <DialogDescription>Pick the clients that should use this tool.</DialogDescription>
        </DialogHeader>
        {candidates.length === 0 ? (
          <p className="text-sm text-muted-foreground">Every client already uses this tool.</p>
        ) : (
          <ul className="max-h-72 space-y-2 overflow-y-auto">
            {candidates.map((c) => (
              <li key={c.id} className="flex items-center gap-2 text-sm text-foreground">
                <Checkbox id={`add-${c.id}`} checked={picked.has(c.id)} onCheckedChange={() => toggle(c.id)} />
                <label htmlFor={`add-${c.id}`}>{c.businessName}</label>
              </li>
            ))}
          </ul>
        )}
        <DialogFooter>
          <Button
            disabled={pending || picked.size === 0}
            onClick={() =>
              start(async () => {
                await onAdd([...picked]);
                setPicked(new Set());
                setOpen(false);
              })
            }
          >
            Add {picked.size > 0 ? picked.size : ""} {picked.size === 1 ? "client" : "clients"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
