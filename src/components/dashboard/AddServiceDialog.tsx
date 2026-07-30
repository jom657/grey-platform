"use client";

// Client-facing "Add a service" picker. À-la-carte: lists individual offerings
// (bundles + services) the client doesn't have yet, grouped by category.
// Selecting one marks it PENDING (awaiting payment) and routes the client into
// the onboarding wizard, where the new offering's steps now appear.

import { useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import {
  getPackages,
  formatServicePrice,
  offeringCadence,
} from "@/lib/onboarding/catalog";
import { useCatalog } from "@/components/onboarding/catalog-context";
import { addClientService } from "@/actions/onboarding";
import type { ServicePlanItem } from "@/actions/onboarding";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Check, Loader2, Plus } from "lucide-react";

interface AddServiceDialogProps {
  projectId: string;
  /** Current plan (incl. canceled) — used to hide offerings already on the plan. */
  existing: ServicePlanItem[];
}

interface Offering {
  code: string;
  key: string;
  label: string;
  blurb?: string;
  groupLabel: string;
}

export function AddServiceDialog({ projectId, existing }: AddServiceDialogProps) {
  const router = useRouter();
  const catalog = useCatalog();
  const [open, setOpen] = useState(false);
  const [selected, setSelected] = useState<{ code: string; key: string } | null>(null);
  const [error, setError] = useState("");
  const [isPending, startTransition] = useTransition();

  // Offering ids the client already has (non-canceled). Canceled offerings can
  // be re-added. Internal-only groups never appear in the client picker.
  const available = useMemo<Offering[]>(() => {
    const taken = new Set(
      existing
        .filter((s) => s.billingStatus !== "CANCELED")
        .map((s) => `${s.code}::${s.packageKey ?? ""}`),
    );
    const out: Offering[] = [];
    for (const g of catalog.groups) {
      if (g.internalOnly) continue;
      for (const pkg of getPackages(catalog, g.key)) {
        if (taken.has(`${g.key}::${pkg.key}`)) continue;
        out.push({ code: g.key, key: pkg.key, label: pkg.label, blurb: pkg.blurb, groupLabel: g.label });
      }
    }
    return out;
  }, [existing, catalog]);

  // Group the available offerings by category for display.
  const grouped = useMemo(() => {
    const map = new Map<string, Offering[]>();
    for (const o of available) {
      const list = map.get(o.code) ?? [];
      list.push(o);
      map.set(o.code, list);
    }
    return [...map.entries()];
  }, [available]);

  const handleConfirm = () => {
    if (!selected) return;
    setError("");
    startTransition(async () => {
      const res = await addClientService(projectId, selected.code, selected.key);
      if (res.ok && res.redirectTo) {
        setOpen(false);
        router.push(res.redirectTo);
        router.refresh();
      } else {
        setError(res.error || "Couldn't add that service. Please try again.");
      }
    });
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        setOpen(o);
        if (!o) {
          setSelected(null);
          setError("");
        }
      }}
    >
      <DialogTrigger asChild>
        <Button size="sm" variant="outline" className="gap-1.5">
          <Plus className="h-4 w-4" /> Add a service
        </Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Add a service</DialogTitle>
          <DialogDescription>
            Pick a package or service to add. We&apos;ll set up the next steps and
            get payment sorted with you — nothing is charged automatically.
          </DialogDescription>
        </DialogHeader>

        {available.length === 0 ? (
          <p className="py-6 text-center text-sm text-muted-foreground">
            You&apos;re already signed up for everything we offer. 🎉
          </p>
        ) : (
          <div className="grid max-h-[55vh] gap-4 overflow-y-auto py-1">
            {grouped.map(([code, offerings]) => (
              <div key={code} className="space-y-1.5">
                <p className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                  {offerings[0]?.groupLabel}
                </p>
                <div className="grid gap-2">
                  {offerings.map((o) => {
                    const isOn = selected?.code === o.code && selected?.key === o.key;
                    const price = formatServicePrice(catalog, o.code, o.key);
                    const cadence = offeringCadence(catalog, o.code, o.key);
                    return (
                      <button
                        key={o.key}
                        type="button"
                        onClick={() => {
                          setSelected({ code: o.code, key: o.key });
                          setError("");
                        }}
                        disabled={isPending}
                        aria-pressed={isOn}
                        className={`flex w-full items-start gap-3 rounded-lg border p-3 text-left transition-colors ${
                          isOn ? "border-primary/50 bg-primary/5" : "border-border hover:bg-muted/50"
                        } ${isPending ? "opacity-60" : ""}`}
                      >
                        <span
                          className={`mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full border ${
                            isOn
                              ? "border-primary bg-primary text-primary-foreground"
                              : "border-border bg-background"
                          }`}
                        >
                          {isOn && <Check className="h-3.5 w-3.5" />}
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="flex items-center gap-2 text-sm font-medium">
                            {o.label}
                            <span className="rounded-full bg-muted px-2 py-0.5 text-[10.5px] font-medium uppercase tracking-wide text-muted-foreground">
                              {cadence === "MONTHLY" ? "Monthly" : "One-time"}
                            </span>
                          </span>
                          {o.blurb && (
                            <span className="block text-xs text-muted-foreground">{o.blurb}</span>
                          )}
                        </span>
                        {price && (
                          <span className="shrink-0 text-[12px] tabular-nums text-muted-foreground">
                            {price}
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>
        )}

        {error && <p className="text-sm text-destructive">{error}</p>}

        <DialogFooter>
          <Button onClick={handleConfirm} disabled={!selected || isPending}>
            {isPending ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
            Add &amp; continue setup
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
