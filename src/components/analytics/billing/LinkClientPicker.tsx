"use client";

// Reverse of StripeCustomerPicker: from the billing page, attach a Stripe
// customer to a chosen client. Popover combobox over the client list.

import { useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { ChevronDown, Link2, Loader2, Search } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { linkStripeCustomerToClient } from "@/actions/stripe";

export type ClientPickOption = {
  id: string;
  businessName: string;
  contactEmail: string | null;
  /** Already linked to some other Stripe customer — selecting reassigns it. */
  alreadyLinked: boolean;
};

export function LinkClientPicker({
  stripeCustomerId,
  clients,
}: {
  stripeCustomerId: string;
  clients: ClientPickOption[];
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [filter, setFilter] = useState("");
  const [pending, startTransition] = useTransition();

  const filtered = useMemo(() => {
    const q = filter.trim().toLowerCase();
    const base = q
      ? clients.filter(
          (c) =>
            c.businessName.toLowerCase().includes(q) ||
            (c.contactEmail ?? "").toLowerCase().includes(q)
        )
      : clients;
    return base.slice(0, 50);
  }, [clients, filter]);

  function choose(clientId: string) {
    startTransition(async () => {
      await linkStripeCustomerToClient(clientId, stripeCustomerId);
      setOpen(false);
      router.refresh();
    });
  }

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          className="inline-flex h-6 items-center gap-1 rounded-md border border-amber-500/30 bg-amber-500/10 px-2 text-[11.5px] font-medium text-amber-400 transition-colors hover:bg-amber-500/15"
        >
          <Link2 className="h-3 w-3" /> Link client
          <ChevronDown className="h-3 w-3 opacity-60" />
        </button>
      </PopoverTrigger>
      <PopoverContent className="w-[300px] p-0" align="start">
        <div className="flex items-center gap-2 border-b border-border/60 px-3 py-2">
          <Search className="h-3.5 w-3.5 opacity-60" />
          <input
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            placeholder="Search clients…"
            className="w-full bg-transparent text-[13px] outline-none"
            autoFocus
          />
          {pending && <Loader2 className="h-3.5 w-3.5 animate-spin opacity-60" />}
        </div>
        <div className="max-h-[260px] overflow-auto py-1">
          {filtered.length === 0 ? (
            <p className="px-3 py-4 text-center text-[12px] text-muted-foreground">
              No clients found.
            </p>
          ) : (
            filtered.map((c) => (
              <button
                key={c.id}
                onClick={() => choose(c.id)}
                disabled={pending}
                className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-[12.5px] hover:bg-foreground/5 disabled:opacity-50"
              >
                <span className="flex-1 truncate">
                  {c.businessName}
                  {c.contactEmail && (
                    <span className="text-muted-foreground"> · {c.contactEmail}</span>
                  )}
                </span>
                {c.alreadyLinked && (
                  <span className="shrink-0 rounded bg-muted/60 px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground">
                    reassign
                  </span>
                )}
              </button>
            ))
          )}
        </div>
      </PopoverContent>
    </Popover>
  );
}
