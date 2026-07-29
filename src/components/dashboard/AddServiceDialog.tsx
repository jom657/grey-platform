"use client";

// Client-facing "Add a service" picker. Lists services the client doesn't have
// yet; selecting one reveals its priced packages. Recording the choice marks it
// PENDING (awaiting payment) and routes the client into the onboarding wizard,
// where the new service's steps now appear.

import { useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { ServiceCode } from "@prisma/client";
import {
  SERVICE_META,
  SERVICE_ORDER,
  getPackages,
  formatServicePrice,
  isInternalService,
} from "@/lib/onboarding/catalog";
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
  /** Current plan (incl. canceled) — used to hide services already on the plan. */
  existing: ServicePlanItem[];
}

export function AddServiceDialog({ projectId, existing }: AddServiceDialogProps) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [selected, setSelected] = useState<ServiceCode | null>(null);
  const [selectedPackage, setSelectedPackage] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [isPending, startTransition] = useTransition();

  // A non-canceled row means the client already has it. Canceled services can
  // be re-added (the action flips them back to PENDING). Internal-only services
  // (team-assigned) never appear in the client self-serve picker.
  const available = useMemo(() => {
    const taken = new Set(
      existing.filter((s) => s.billingStatus !== "CANCELED").map((s) => s.code),
    );
    return SERVICE_ORDER.filter((c) => !taken.has(c) && !isInternalService(c));
  }, [existing]);

  const needsPackage = selected ? getPackages(selected).length > 0 : false;
  const canConfirm = !!selected && (!needsPackage || !!selectedPackage);

  const pickService = (code: ServiceCode) => {
    setSelected(code);
    setSelectedPackage(null);
    setError("");
  };

  const handleConfirm = () => {
    if (!canConfirm || !selected) return;
    setError("");
    startTransition(async () => {
      const res = await addClientService(projectId, selected, selectedPackage);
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
          setSelectedPackage(null);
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
            Pick a service and a package. We&apos;ll set up the next steps and get
            payment sorted with you — nothing is charged automatically.
          </DialogDescription>
        </DialogHeader>

        {available.length === 0 ? (
          <p className="py-6 text-center text-sm text-muted-foreground">
            You&apos;re already signed up for everything we offer. 🎉
          </p>
        ) : (
          <div className="grid max-h-[55vh] gap-2 overflow-y-auto py-1">
            {available.map((code) => {
              const meta = SERVICE_META[code];
              const isOn = selected === code;
              const packages = getPackages(code);
              return (
                <div key={code}>
                  <button
                    type="button"
                    onClick={() => pickService(code)}
                    disabled={isPending}
                    aria-pressed={isOn}
                    className={`flex w-full items-start gap-3 rounded-lg border p-3 text-left transition-colors ${
                      isOn
                        ? "border-primary/50 bg-primary/5"
                        : "border-border hover:bg-muted/50"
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
                    <span className="min-w-0">
                      <span className="flex items-center gap-2 text-sm font-medium">
                        {meta.label}
                        <span className="rounded-full bg-muted px-2 py-0.5 text-[10.5px] font-medium uppercase tracking-wide text-muted-foreground">
                          {meta.cadence === "MONTHLY" ? "Monthly" : "One-time"}
                        </span>
                      </span>
                      <span className="block text-xs text-muted-foreground">
                        {meta.blurb}
                      </span>
                    </span>
                  </button>

                  {/* Package sub-picker — only for the selected service. */}
                  {isOn && packages.length > 0 && (
                    <div className="mt-1.5 ml-4 flex flex-col gap-1.5 border-l border-border/60 pl-3">
                      {packages.map((pkg) => {
                        const pkgOn = selectedPackage === pkg.key;
                        const price = formatServicePrice(code, pkg.key);
                        return (
                          <button
                            key={pkg.key}
                            type="button"
                            onClick={() => setSelectedPackage(pkg.key)}
                            disabled={isPending}
                            aria-pressed={pkgOn}
                            className={`flex items-center justify-between gap-3 rounded-md border px-3 py-2 text-left transition-colors ${
                              pkgOn
                                ? "border-primary/50 bg-primary/5"
                                : "border-border/70 hover:bg-muted/50"
                            }`}
                          >
                            <span className="flex items-center gap-2 min-w-0">
                              <span
                                className={`flex h-4 w-4 shrink-0 items-center justify-center rounded-full border ${
                                  pkgOn
                                    ? "border-primary bg-primary text-primary-foreground"
                                    : "border-border bg-background"
                                }`}
                              >
                                {pkgOn && <Check className="h-3 w-3" />}
                              </span>
                              <span className="truncate text-[13px] font-medium">{pkg.label}</span>
                            </span>
                            <span className="shrink-0 text-[12px] tabular-nums text-muted-foreground">
                              {price}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}

        {error && <p className="text-sm text-destructive">{error}</p>}

        <DialogFooter>
          <Button onClick={handleConfirm} disabled={!canConfirm || isPending}>
            {isPending ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
            Add &amp; continue setup
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
