"use client";

// In-app service picker + billing manager for a project's guided onboarding.
// Replaces the SQL/n8n-only path for setting which services a client purchased
// and lets the team reconcile each service's billing status + last-paid date.
// Team-only (the server actions reject CLIENT users). Mounted on Project Settings.
//
// Two parts:
//  1. Membership — toggle which services are on the project (declarative save).
//  2. Billing    — per-service status + last-paid date (auto-saves on change).
// Cadence is fixed per service (from the catalog) and shown read-only.

import { useEffect, useMemo, useState, useTransition } from "react";
import { ServiceCode, BillingStatus } from "@prisma/client";
import {
  getProjectServiceDetails,
  setProjectServices,
  updateServiceBilling,
  setServicePackage,
  type ServicePlanItem,
} from "@/actions/onboarding";
import {
  SERVICE_META,
  SERVICE_ORDER,
  getPackages,
  resolvePackageLabel,
  formatServicePrice,
} from "@/lib/onboarding/catalog";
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
import {
  Check,
  ClipboardList,
  Globe,
  Loader2,
  Megaphone,
  Package,
  Sparkles,
  TrendingUp,
} from "lucide-react";

// Per-service accent icon — mirrors the create-project service picker so the
// two surfaces read as one system.
const SERVICE_ICON: Record<string, typeof Package> = {
  SEO: TrendingUp,
  WEB: Globe,
  ADS: Megaphone,
  WEB_OWEN: Sparkles,
};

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

function sameSet(a: ServiceCode[], b: ServiceCode[]): boolean {
  if (a.length !== b.length) return false;
  const sb = new Set(b);
  return a.every((c) => sb.has(c));
}

// ISO datetime → yyyy-mm-dd for <input type="date">.
function toDateInput(iso: string | null): string {
  return iso ? iso.slice(0, 10) : "";
}

export function ProjectServicesPanel({ projectId }: ProjectServicesPanelProps) {
  const [loaded, setLoaded] = useState(false);
  const [details, setDetails] = useState<ServicePlanItem[]>([]);
  const [selected, setSelected] = useState<Set<ServiceCode>>(new Set());
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");
  const [isPending, startTransition] = useTransition();
  const [savingCode, setSavingCode] = useState<ServiceCode | null>(null);

  const reload = async () => {
    const rows = await getProjectServiceDetails(projectId);
    if (rows) {
      setDetails(rows);
      setSelected(new Set(rows.map((r) => r.code)));
    }
  };

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const rows = await getProjectServiceDetails(projectId);
      if (cancelled) return;
      if (rows) {
        setDetails(rows);
        setSelected(new Set(rows.map((r) => r.code)));
      }
      setLoaded(true);
    })();
    return () => {
      cancelled = true;
    };
  }, [projectId]);

  const savedCodes = useMemo(() => details.map((d) => d.code), [details]);
  const selectedArr = SERVICE_ORDER.filter((c) => selected.has(c));
  const membershipDirty = !sameSet(selectedArr, savedCodes);

  const toggle = (code: ServiceCode) => {
    setSuccess("");
    setError("");
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(code)) next.delete(code);
      else next.add(code);
      return next;
    });
  };

  const handleSaveMembership = () => {
    setError("");
    setSuccess("");
    startTransition(async () => {
      const res = await setProjectServices(projectId, selectedArr);
      if (res.ok) {
        await reload();
        setSuccess("Services updated.");
        setTimeout(() => setSuccess(""), 3000);
      } else {
        setError(res.error || "Failed to save services");
      }
    });
  };

  const savePackage = (code: ServiceCode, packageKey: string | null) => {
    setError("");
    // Optimistic — recompute label + price locally via the catalog.
    setDetails((prev) =>
      prev.map((d) =>
        d.code === code
          ? {
              ...d,
              packageKey,
              packageLabel: resolvePackageLabel(code, packageKey),
              priceDisplay: formatServicePrice(code, packageKey),
            }
          : d,
      ),
    );
    setSavingCode(code);
    startTransition(async () => {
      const res = await setServicePackage(projectId, code, packageKey);
      if (!res.ok) {
        setError(res.error || "Failed to update package");
        await reload();
      }
      setSavingCode(null);
    });
  };

  const saveBilling = (
    code: ServiceCode,
    billingStatus: BillingStatus,
    lastPaidAt: string | null,
  ) => {
    setError("");
    // Optimistic local update so the controls stay responsive.
    setDetails((prev) =>
      prev.map((d) =>
        d.code === code
          ? { ...d, billingStatus, lastPaidAt: lastPaidAt ? new Date(lastPaidAt).toISOString() : null }
          : d,
      ),
    );
    setSavingCode(code);
    startTransition(async () => {
      const res = await updateServiceBilling(projectId, code, { billingStatus, lastPaidAt });
      if (!res.ok) {
        setError(res.error || "Failed to update billing");
        await reload();
      }
      setSavingCode(null);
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
              Pick the services this client purchased and keep their billing status
              up to date. The selection drives which steps appear in their guided
              onboarding wizard.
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

        {/* ── Membership ─────────────────────────────────────────────── */}
        <div className="space-y-2">
          <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
            Services on this project
          </p>
          <div className="grid gap-2.5 sm:grid-cols-2">
            {SERVICE_ORDER.map((code) => {
              const meta = SERVICE_META[code];
              const Icon = SERVICE_ICON[code] ?? Package;
              const isOn = selected.has(code);
              return (
                <button
                  key={code}
                  type="button"
                  onClick={() => toggle(code)}
                  disabled={isPending}
                  aria-pressed={isOn}
                  className={cn(
                    "group flex items-center gap-3 rounded-xl border p-3 text-left transition-all",
                    isOn
                      ? "border-primary/40 bg-primary/[0.05] ring-1 ring-inset ring-primary/15"
                      : "border-border/70 hover:border-border hover:bg-muted/40",
                    isPending && "opacity-60"
                  )}
                >
                  <span
                    className={cn(
                      "flex h-9 w-9 shrink-0 items-center justify-center rounded-lg ring-1 ring-inset transition-colors",
                      isOn
                        ? "bg-primary/15 text-primary ring-primary/25"
                        : "bg-muted text-muted-foreground ring-border/60"
                    )}
                  >
                    <Icon className="h-[18px] w-[18px]" />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="flex flex-wrap items-center gap-1.5 text-sm font-medium">
                      {meta.label}
                      <span className="rounded-full bg-muted px-1.5 py-0.5 text-[9.5px] font-medium uppercase tracking-wide text-muted-foreground">
                        {meta.cadence === "MONTHLY" ? "Monthly" : "One-time"}
                      </span>
                      {meta.internalOnly && (
                        <span className="rounded-full bg-amber-500/12 px-1.5 py-0.5 text-[9.5px] font-medium uppercase tracking-wide text-amber-600 ring-1 ring-inset ring-amber-500/25 dark:text-amber-400">
                          Internal
                        </span>
                      )}
                    </span>
                    <span className="mt-0.5 block truncate text-[12px] text-muted-foreground">
                      {meta.blurb}
                    </span>
                  </span>
                  <span
                    className={cn(
                      "flex h-5 w-5 shrink-0 items-center justify-center rounded-full border transition-colors",
                      isOn
                        ? "border-primary bg-primary text-primary-foreground"
                        : "border-border bg-background"
                    )}
                  >
                    {isOn && <Check className="h-3.5 w-3.5" />}
                  </span>
                </button>
              );
            })}
          </div>
          <div className="flex items-center gap-3 pt-1">
            <Button onClick={handleSaveMembership} disabled={!membershipDirty || isPending}>
              {isPending && savingCode === null ? (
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
                    <th className="px-3 py-2 font-medium">Package</th>
                    <th className="px-3 py-2 font-medium">Cadence</th>
                    <th className="px-3 py-2 font-medium">Status</th>
                    <th className="px-3 py-2 font-medium">Last paid</th>
                  </tr>
                </thead>
                <tbody>
                  {details.map((s) => (
                    <tr key={s.code} className="border-t border-border/50">
                      <td className="px-3 py-2 font-medium">
                        <span className="flex items-center gap-2">
                          {s.label}
                          {s.requestedByClient && s.billingStatus === "PENDING" && (
                            <span className="rounded-full bg-amber-500/12 px-2 py-0.5 text-[10px] font-medium text-amber-600 ring-1 ring-inset ring-amber-500/25 dark:text-amber-400">
                              client added
                            </span>
                          )}
                        </span>
                      </td>
                      <td className="px-3 py-2">
                        {getPackages(s.code).length === 0 ? (
                          <span className="text-muted-foreground">—</span>
                        ) : (
                          <div className="flex flex-col gap-0.5">
                            <select
                              value={s.packageKey ?? ""}
                              disabled={isPending}
                              onChange={(e) => savePackage(s.code, e.target.value || null)}
                              className="rounded-md border border-border bg-background px-2 py-1 text-sm"
                            >
                              <option value="">— Select tier —</option>
                              {getPackages(s.code).map((p) => (
                                <option key={p.key} value={p.key}>
                                  {p.label}
                                </option>
                              ))}
                            </select>
                            {s.priceDisplay && (
                              <span className="text-[11px] tabular-nums text-muted-foreground">
                                {s.priceDisplay}
                              </span>
                            )}
                          </div>
                        )}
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
                                s.code,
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
                          {savingCode === s.code && (
                            <Loader2 className="h-3.5 w-3.5 animate-spin text-muted-foreground" />
                          )}
                        </div>
                      </td>
                      <td className="px-3 py-2">
                        <input
                          type="date"
                          value={toDateInput(s.lastPaidAt)}
                          disabled={isPending}
                          onChange={(e) =>
                            saveBilling(s.code, s.billingStatus, e.target.value || null)
                          }
                          className="rounded-md border border-border bg-background px-2 py-1 text-sm"
                        />
                      </td>
                    </tr>
                  ))}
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
