"use client";

// Hybrid Stripe customer picker for a ClientAccount. Lazy-loads the customer
// list on open, pre-highlights an auto-suggested match (email/name), and lets
// an admin confirm, override, or unlink. Mirrors CrmLocationPicker.

import { useEffect, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Check, ChevronDown, CreditCard, Loader2, Search, Unlink } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import {
  listStripeCustomers,
  suggestStripeMatch,
  setClientStripeCustomer,
  type StripeCustomerOption,
} from "@/actions/stripe";
import { cn } from "@/lib/utils";

type Props = {
  clientAccountId: string;
  currentCustomerId: string | null;
  currentCustomerName: string | null;
};

export function StripeCustomerPicker({
  clientAccountId,
  currentCustomerId,
  currentCustomerName,
}: Props) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [options, setOptions] = useState<StripeCustomerOption[] | null>(null);
  const [suggestedId, setSuggestedId] = useState<string | null>(null);
  const [filter, setFilter] = useState("");
  const [pending, startTransition] = useTransition();

  useEffect(() => {
    if (!open || options !== null) return;
    let cancelled = false;
    (async () => {
      const [list, suggestion] = await Promise.all([
        listStripeCustomers(),
        currentCustomerId ? Promise.resolve(null) : suggestStripeMatch(clientAccountId),
      ]);
      if (cancelled) return;
      setOptions(list);
      setSuggestedId(suggestion?.id ?? null);
    })();
    return () => {
      cancelled = true;
    };
  }, [open, options, clientAccountId, currentCustomerId]);

  function choose(id: string | null) {
    startTransition(async () => {
      await setClientStripeCustomer(clientAccountId, id);
      setOpen(false);
      router.refresh();
    });
  }

  const label = currentCustomerId
    ? currentCustomerName ?? currentCustomerId
    : "Link Stripe customer";

  const filtered = (options ?? []).filter((c) => {
    const q = filter.trim().toLowerCase();
    if (!q) return true;
    return (
      (c.name ?? "").toLowerCase().includes(q) ||
      (c.email ?? "").toLowerCase().includes(q)
    );
  });

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button variant="outline" size="sm" className="h-7 gap-1.5 text-[12px]">
          <CreditCard className="h-3.5 w-3.5" />
          <span className="truncate max-w-[180px]">{label}</span>
          <ChevronDown className="h-3.5 w-3.5 opacity-60" />
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-[300px] p-0" align="start">
        <div className="flex items-center gap-2 border-b border-border/60 px-3 py-2">
          <Search className="h-3.5 w-3.5 opacity-60" />
          <input
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            placeholder="Search customers…"
            className="w-full bg-transparent text-[13px] outline-none"
          />
        </div>
        <div className="max-h-[260px] overflow-auto py-1">
          {options === null ? (
            <div className="flex items-center justify-center py-6">
              <Loader2 className="h-4 w-4 animate-spin opacity-60" />
            </div>
          ) : filtered.length === 0 ? (
            <p className="px-3 py-4 text-center text-[12px] text-muted-foreground">
              No customers found.
            </p>
          ) : (
            filtered.map((c) => (
              <button
                key={c.id}
                onClick={() => choose(c.id)}
                disabled={pending}
                className={cn(
                  "flex w-full items-center gap-2 px-3 py-1.5 text-left text-[12.5px] hover:bg-foreground/5",
                  c.id === currentCustomerId && "bg-foreground/5"
                )}
              >
                <span className="flex-1 truncate">
                  {c.name ?? c.email ?? c.id}
                  {c.email && c.name && (
                    <span className="text-muted-foreground"> · {c.email}</span>
                  )}
                </span>
                {c.id === suggestedId && (
                  <span className="shrink-0 rounded bg-emerald-500/15 px-1.5 py-0.5 text-[10px] font-medium text-emerald-400">
                    suggested
                  </span>
                )}
                {c.id === currentCustomerId && <Check className="h-3.5 w-3.5 text-primary" />}
              </button>
            ))
          )}
        </div>
        {currentCustomerId && (
          <button
            onClick={() => choose(null)}
            disabled={pending}
            className="flex w-full items-center gap-2 border-t border-border/60 px-3 py-2 text-[12px] text-rose-400 hover:bg-rose-500/5"
          >
            <Unlink className="h-3.5 w-3.5" /> Unlink Stripe customer
          </button>
        )}
      </PopoverContent>
    </Popover>
  );
}
