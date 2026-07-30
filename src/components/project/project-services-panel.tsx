"use client";

// In-app service picker + billing manager for a project's guided onboarding.
// À-la-carte model: a client holds a SET of offerings (bundles under Marketing
// Packages + individual services under SEO / Paid Ads / Web & Content /
// Automation & CRM). Team-only. Mounted on Project Settings.
//
// Two parts:
//  1. Membership — toggle which offerings are on the project (declarative save).
//  2. Billing    — per-offering status + last-paid date (auto-saves on change).

import { useEffect, useMemo, useState, useTransition } from "react";
import { BillingStatus } from "@prisma/client";
import {
  getProjectServiceDetails,
  setProjectServices,
  updateServiceBilling,
  type ServicePlanItem,
} from "@/actions/onboarding";
import { getPackages, offeringCadence } from "@/lib/onboarding/catalog";
import { useCatalog } from "@/components/onboarding/catalog-context";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { cn } from "@/lib/utils";
import { Check, ClipboardList, Loader2 } from "lucide-react";

interface ProjectServicesPanelProps {
  projectId: string;
}

const STATUS_OPTIONS: BillingStatus[] = [
  BillingStatus.PENDING,
  BillingStatus.ACTIVE,
  BillingStatus.PAID,
  BillingStatus.CANCELED,
];

const STATUS_LABEL: Record<BillingStatus, string> = {
  PENDING: "Pending payment",
  ACTIVE: "Active",
  PAID: "Paid",
  CANCELED: "Canceled",
};

// An offering's stable id for selection diffing.
function offId(code: string, key: string | null): string {
  return `${code}::${key ?? ""}`;
}
function parseOffId(id: string): { code: string; packageKey: string | null } {
  const idx = id.indexOf("::");
  const code = id.slice(0, idx);
  const key = id.slice(idx + 2);
  return { code, packageKey: key || null };
}

function sameSet(a: Set<string>, b: Set<string>): boolean {
  if (a.size !== b.size) return false;
  for (const x of a) if (!b.has(x)) return false;
  return true;
}

// ISO datetime → yyyy-mm-dd for <input type="date">.
function toDateInput(iso: string | null): string {
  return iso ? iso.slice(0, 10) : "";
}

export function ProjectServicesPanel({ projectId }: ProjectServicesPanelProps) {
  const catalog = useCatalog();
  const [loaded, setLoaded] = useState(false);
  const [details, setDetails] = useState<ServicePlanItem[]>([]);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");
  const [isPending, startTransition] = useTransition();
  const [savingId, setSavingId] = useState<string | null>(null);

  const applyRows = (rows: ServicePlanItem[]) => {
    setDetails(rows);
    setSelected(new Set(rows.map((r) => offId(r.code, r.packageKey))));
  };

  const reload = async () => {
    const rows = await getProjectServiceDetails(projectId);
    if (rows) applyRows(rows);
  };

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const rows = await getProjectServiceDetails(projectId);
      if (cancelled) return;
      if (rows) applyRows(rows);
      setLoaded(true);
    })();
    return () => {
      cancelled = true;
    };
  }, [projectId]);

  const savedIds = useMemo(
    () => new Set(details.map((d) => offId(d.code, d.packageKey))),
    [details],
  );
  const membershipDirty = !sameSet(selected, savedIds);

  const toggle = (id: string) => {
    setSuccess("");
    setError("");
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const handleSaveMembership = () => {
    setError("");
    setSuccess("");
    startTransition(async () => {
      const res = await setProjectServices(projectId, [...selected].map(parseOffId));
      if (res.ok) {
        await reload();
        setSuccess("Services updated.");
        setTimeout(() => setSuccess(""), 3000);
      } else {
        setError(res.error || "Failed to save services");
      }
    });
  };

  const saveBilling = (
    item: ServicePlanItem,
    billingStatus: BillingStatus,
    lastPaidAt: string | null,
  ) => {
    setError("");
    const id = offId(item.code, item.packageKey);
    setDetails((prev) =>
      prev.map((d) =>
        offId(d.code, d.packageKey) === id
          ? { ...d, billingStatus, lastPaidAt: lastPaidAt ? new Date(lastPaidAt).toISOString() : null }
          : d,
      ),
    );
    setSavingId(id);
    startTransition(async () => {
      const res = await updateServiceBilling(projectId, item.code, item.packageKey, {
        billingStatus,
        lastPaidAt,
      });
      if (!res.ok) {
        setError(res.error || "Failed to update billing");
        await reload();
      }
      setSavingId(null);
    });
  };

  if (!loaded) {
    return (
      <Card>
        <CardContent className="flex items-center justify-center py-10">
          <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
        </CardContent>
      </Card>
    );
  }

  return (
    <Card>
      <CardHeader>
        <div className="flex items-start gap-3">
          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-primary/12 text-primary ring-1 ring-inset ring-primary/20">
            <ClipboardList className="h-[18px] w-[18px]" />
          </span>
          <div className="min-w-0">
            <CardTitle className="text-[17px]">Onboarding services</CardTitle>
            <CardDescription>
              Pick the packages and services this client purchased and keep their
              billing up to date. The selection drives which steps appear in their
              guided onboarding wizard.
            </CardDescription>
          </div>
        </div>
      </CardHeader>
      <CardContent className="space-y-6">
        {error && (
          <div className="rounded-md bg-destructive/10 p-3 text-sm text-destructive">
            {error}
          </div>
        )}
        {success && (
          <div className="rounded-md bg-green-100 p-3 text-sm text-green-700 dark:bg-green-500/15 dark:text-green-400">
            {success}
          </div>
        )}

        {/* ── Membership (grouped offerings) ─────────────────────────── */}
        <div className="space-y-4">
          {catalog.groups.map((g) => {
            const code = g.key;
            const offerings = getPackages(catalog, code);
            if (offerings.length === 0) return null;
            return (
              <div key={code} className="space-y-2">
                <p className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                  {g.label}
                  {g.internalOnly && (
                    <span className="rounded-full bg-amber-500/12 px-1.5 py-0.5 text-[9.5px] font-medium normal-case tracking-normal text-amber-600 ring-1 ring-inset ring-amber-500/25 dark:text-amber-400">
                      Internal
                    </span>
                  )}
                </p>
                <div className="grid gap-2 sm:grid-cols-2">
                  {offerings.map((pkg) => {
                    const id = offId(code, pkg.key);
                    const isOn = selected.has(id);
                    const cadence = offeringCadence(catalog, code, pkg.key);
                    return (
                      <button
                        key={id}
                        type="button"
                        onClick={() => toggle(id)}
                        disabled={isPending}
                        aria-pressed={isOn}
                        className={cn(
                          "group flex items-center gap-3 rounded-xl border p-3 text-left transition-all",
                          isOn
                            ? "border-primary/40 bg-primary/[0.05] ring-1 ring-inset ring-primary/15"
                            : "border-border/70 hover:border-border hover:bg-muted/40",
                          isPending && "opacity-60",
                        )}
                      >
                        <span className="min-w-0 flex-1">
                          <span className="flex flex-wrap items-center gap-1.5 text-sm font-medium">
                            {pkg.label}
                            <span className="rounded-full bg-muted px-1.5 py-0.5 text-[9.5px] font-medium uppercase tracking-wide text-muted-foreground">
                              {cadence === "MONTHLY" ? "Monthly" : "One-time"}
                            </span>
                          </span>
                          {pkg.blurb && (
                            <span className="mt-0.5 block truncate text-[12px] text-muted-foreground">
                              {pkg.blurb}
                            </span>
                          )}
                        </span>
                        <span
                          className={cn(
                            "flex h-5 w-5 shrink-0 items-center justify-center rounded-full border transition-colors",
                            isOn
                              ? "border-primary bg-primary text-primary-foreground"
                              : "border-border bg-background",
                          )}
                        >
                          {isOn && <Check className="h-3.5 w-3.5" />}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            );
          })}
          <div className="flex items-center gap-3 pt-1">
            <Button onClick={handleSaveMembership} disabled={!membershipDirty || isPending}>
              {isPending && savingId === null ? (
                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
              ) : (
                <Check className="mr-2 h-4 w-4" />
              )}
              Save Services
            </Button>
            {membershipDirty && (
              <span className="text-xs text-muted-foreground">Unsaved changes</span>
            )}
          </div>
        </div>

        {/* ── Billing ────────────────────────────────────────────────── */}
        {details.length > 0 && (
          <div className="space-y-2">
            <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
              Billing status
            </p>
            <div className="overflow-x-auto rounded-lg border border-border/60">
              <table className="w-full text-sm">
                <thead>
                  <tr className="text-left text-xs uppercase tracking-wide text-muted-foreground">
                    <th className="px-3 py-2 font-medium">Service</th>
                    <th className="px-3 py-2 font-medium">Price</th>
                    <th className="px-3 py-2 font-medium">Cadence</th>
                    <th className="px-3 py-2 font-medium">Status</th>
                    <th className="px-3 py-2 font-medium">Last paid</th>
                  </tr>
                </thead>
                <tbody>
                  {details.map((s) => {
                    const id = offId(s.code, s.packageKey);
                    return (
                      <tr key={id} className="border-t border-border/50">
                        <td className="px-3 py-2">
                          <span className="flex flex-col">
                            <span className="flex items-center gap-2 font-medium">
                              {s.label}
                              {s.requestedByClient && s.billingStatus === "PENDING" && (
                                <span className="rounded-full bg-amber-500/12 px-2 py-0.5 text-[10px] font-medium text-amber-600 ring-1 ring-inset ring-amber-500/25 dark:text-amber-400">
                                  client added
                                </span>
                              )}
                              {s.retired && (
                                <span className="rounded-full bg-muted px-2 py-0.5 text-[10px] font-medium text-muted-foreground ring-1 ring-inset ring-border/60">
                                  retired
                                </span>
                              )}
                            </span>
                            <span className="text-[11px] text-muted-foreground">{s.groupLabel}</span>
                          </span>
                        </td>
                        <td className="px-3 py-2 tabular-nums text-muted-foreground">
                          {s.priceDisplay || "—"}
                        </td>
                        <td className="px-3 py-2 text-muted-foreground">
                          {s.cadence === "MONTHLY" ? "Monthly" : "One-time"}
                        </td>
                        <td className="px-3 py-2">
                          <div className="flex items-center gap-2">
                            <select
                              value={s.billingStatus}
                              disabled={isPending}
                              onChange={(e) =>
                                saveBilling(
                                  s,
                                  e.target.value as BillingStatus,
                                  toDateInput(s.lastPaidAt) || null,
                                )
                              }
                              className="rounded-md border border-border bg-background px-2 py-1 text-sm"
                            >
                              {STATUS_OPTIONS.map((st) => (
                                <option key={st} value={st}>
                                  {STATUS_LABEL[st]}
                                </option>
                              ))}
                            </select>
                            {savingId === id && (
                              <Loader2 className="h-3.5 w-3.5 animate-spin text-muted-foreground" />
                            )}
                          </div>
                        </td>
                        <td className="px-3 py-2">
                          <input
                            type="date"
                            value={toDateInput(s.lastPaidAt)}
                            disabled={isPending}
                            onChange={(e) => saveBilling(s, s.billingStatus, e.target.value || null)}
                            className="rounded-md border border-border bg-background px-2 py-1 text-sm"
                          />
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </CardContent>
      <CardFooter className="text-xs text-muted-foreground">
        Cadence is fixed per service. Status + last-paid save automatically.
      </CardFooter>
    </Card>
  );
}
