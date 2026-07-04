import { cn } from "@/lib/utils";

// Billing status → label + chip classes. Covers manual rollup + live Stripe
// statuses + the migration "Not on Stripe" state.
export const BILLING_STYLE: Record<string, { label: string; cls: string }> = {
  ACTIVE: { label: "Paying", cls: "bg-emerald-500/15 text-emerald-400 ring-emerald-500/25" },
  PAID: { label: "Paid", cls: "bg-sky-500/15 text-sky-400 ring-sky-500/25" },
  PENDING: { label: "Pending", cls: "bg-amber-500/15 text-amber-400 ring-amber-500/25" },
  CANCELED: { label: "Canceled", cls: "bg-rose-500/12 text-rose-400 ring-rose-500/20" },
  // Live Stripe-derived variants:
  PAYING: { label: "Paying", cls: "bg-emerald-500/15 text-emerald-400 ring-emerald-500/25" },
  PAST_DUE: { label: "Past due", cls: "bg-rose-500/15 text-rose-400 ring-rose-500/25" },
  LAPSED: { label: "Lapsed", cls: "bg-amber-500/15 text-amber-400 ring-amber-500/25" },
  NOT_ON_STRIPE: { label: "Not on Stripe", cls: "bg-muted/60 text-muted-foreground ring-border/60" },
};

export function BillingPill({ status }: { status: string }) {
  const style = BILLING_STYLE[status];
  if (!style) return null;
  return (
    <span
      className={cn(
        "inline-flex items-center rounded-full px-1.5 py-0.5 text-[10px] font-medium uppercase tracking-wide shrink-0 ring-1 ring-inset",
        style.cls
      )}
    >
      {style.label}
    </span>
  );
}

export function fmtCents(cents: number | null | undefined): string {
  if (cents == null) return "—";
  return `$${(cents / 100).toLocaleString("en-US", {
    minimumFractionDigits: 0,
    maximumFractionDigits: 0,
  })}`;
}

export function fmtUnix(secs: number | null | undefined): string {
  if (secs == null) return "—";
  return new Date(secs * 1000).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}
