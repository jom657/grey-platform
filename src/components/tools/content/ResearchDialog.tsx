"use client";

import { useCallback, useState, useTransition } from "react";
import { toast } from "sonner";
import { Loader2, Search } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { runKeywordResearchNow } from "@/actions/blog-research";
import { ClientSelect } from "./ClientSelect";
import { ClientServicesCard } from "@/components/tools/photos/ClientServicesCard";

// "Research keywords" (kw-weakness-finder): the agent proposes 10-15 long-tail
// keywords, MagnetOS scores the SERPs, and the list waits for approval.
export function ResearchDialog({
  open,
  onOpenChange,
  clients,
  defaultClientId,
  onDone,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  clients: { id: string; businessName: string }[];
  defaultClientId?: string | null;
  onDone: () => void;
}) {
  const [client, setClient] = useState(defaultClientId ?? "");
  const [seed, setSeed] = useState("");
  const [running, start] = useTransition();
  // Keywords must fit one of the client's services, so research needs the list.
  const [noServicesFor, setNoServicesFor] = useState<string | null>(null);
  const onList = useCallback((s: string[]) => setNoServicesFor(s.length ? null : client), [client]);
  const missingServices = !!client && noServicesFor === client;

  const run = () =>
    start(async () => {
      const r = await runKeywordResearchNow(client, seed);
      if (!r.ok) return void toast.error(r.message);
      toast.success(r.message);
      setSeed("");
      onDone();
      onOpenChange(false);
    });

  return (
    <Dialog open={open} onOpenChange={(o) => !running && onOpenChange(o)}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Research keywords</DialogTitle>
          <DialogDescription>
            The agent proposes 10 to 15 long-tail keywords and MagnetOS scores how weak each Google top 10 is. You approve the
            list before anything is written.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-3">
          <div className="space-y-1.5">
            <Label>Client</Label>
            <ClientSelect
              value={client}
              onChange={setClient}
              clients={clients}
              disabled={running}
              className="h-9"
            />
          </div>
          {client && <ClientServicesCard key={client} clientId={client} hideWhenFilled onList={onList} />}
          <div className="space-y-1.5">
            <Label htmlFor="rk-seed">Seed topic (optional)</Label>
            <Input
              id="rk-seed"
              placeholder="e.g. water heaters"
              value={seed}
              disabled={running}
              onChange={(e) => setSeed(e.target.value)}
              className="h-9"
            />
          </div>
          {running && (
            <p className="flex items-center gap-2 rounded-lg bg-primary/8 px-3 py-2 text-[12.5px] text-primary ring-1 ring-inset ring-primary/20">
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
              Researching. This usually takes 2 to 5 minutes, keep this open.
            </p>
          )}
        </div>

        <DialogFooter>
          <Button variant="ghost" disabled={running} onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button className="gap-1.5" disabled={running || !client || missingServices} onClick={run}>
            {running ? <Loader2 className="h-4 w-4 animate-spin" /> : <Search className="h-4 w-4" />}
            Research
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
