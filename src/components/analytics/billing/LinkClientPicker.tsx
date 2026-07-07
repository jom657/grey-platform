"use client";

// Reverse of StripeCustomerPicker: from the billing page, attach a Stripe
// customer to a client — or, when already linked, change the client or unlink.

import { useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Check, ChevronDown, Link2, Loader2, Pencil, Search, Unlink } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { linkStripeCustomerToClient, unlinkStripeCustomer } from "@/actions/stripe";
import { cn } from "@/lib/utils";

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
  currentClientId = null,
}: {
  stripeCustomerId: string;
  clients: ClientPickOption[];
  /** When set, this row is already linked — enables change/unlink. */
  currentClientId?: string | null;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [filter, setFilter] = useState("");
  const [pending, startTransition] = useTransition();
  const linked = currentClientId != null;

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

  function unlink() {
    startTransition(async () => {
      await unlinkStripeCustomer(stripeCustomerId);
      setOpen(false);
      router.refresh();
    });
  }

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        {linked ? (
          <button
            type="button"
            title="Change or unlink client"
            className="inline-flex h-6 w-6 items-center justify-center rounded-md text-muted-foreground/60 transition-colors hover:bg-foreground/5 hover:text-foreground"
          >
            <Pencil className="h-3 w-3" />
          </button>
        ) : (
          <button
            type="button"
            className="inline-flex h-6 items-center gap-1 rounded-md border border-amber-500/30 bg-amber-500/10 px-2 text-[11.5px] font-medium text-amber-400 transition-colors hover:bg-amber-500/15"
          >
            <Link2 className="h-3 w-3" /> Link client
            <ChevronDown className="h-3 w-3 opacity-60" />
          </button>
        )}
      </PopoverTrigger>
      <PopoverContent className="w-[300px] p-0" align="start">
        <div className="flex items-center gap-2 border-b border-border/60 px-3 py-2">
          <Search className="h-3.5 w-3.5 opacity-60" />
          <input
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            placeholder={linked ? "Change client…" : "Search clients…"}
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
                className={cn(
                  "flex w-full items-center gap-2 px-3 py-1.5 text-left text-[12.5px] hover:bg-foreground/5 disabled:opacity-50",
                  c.id === currentClientId && "bg-foreground/5"
                )}
              >
                <span className="flex-1 truncate">
                  {c.businessName}
                  {c.contactEmail && (
                    <span className="text-muted-foreground"> · {c.contactEmail}</span>
                  )}
                </span>
                {c.id === currentClientId ? (
                  <Check className="h-3.5 w-3.5 shrink-0 text-primary" />
                ) : (
                  c.alreadyLinked && (
                    <span className="shrink-0 rounded bg-muted/60 px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground">
                      reassign
                    </span>
                  )
                )}
              </button>
            ))
          )}
        </div>
        {linked && (
          <button
            onClick={unlink}
            disabled={pending}
            className="flex w-full items-center gap-2 border-t border-border/60 px-3 py-2 text-[12px] text-rose-400 hover:bg-rose-500/5 disabled:opacity-50"
          >
            <Unlink className="h-3.5 w-3.5" /> Unlink from client
          </button>
        )}
      </PopoverContent>
    </Popover>
  );
}
