"use client";

// Client-facing "Your plan" page. A focused, settings-style surface (modeled on
// a billing page) that lists each project's services with billing status,
// cadence, and last-paid date, plus an "Add a service" entry point and a
// billing/payment note. Read-only except for adding services.

import { CreditCard } from "lucide-react";
import type { ServicePlanItem } from "@/actions/onboarding";
import { AddServiceDialog } from "@/components/dashboard/AddServiceDialog";
import { usePlatformBrand } from "@/components/shared/brand-context";

export interface PlanProject {
  projectId: string;
  projectName: string;
  plan: ServicePlanItem[];
}

const STATUS_META: Record<string, { label: string; cls: string; dot: string }> = {
  PENDING: {
    label: "Pending payment",
    cls: "bg-amber-500/12 text-amber-600 dark:text-amber-400 ring-amber-500/25",
    dot: "bg-amber-500",
  },
  ACTIVE: {
    label: "Active",
    cls: "bg-emerald-500/12 text-emerald-600 dark:text-emerald-400 ring-emerald-500/25",
    dot: "bg-emerald-500",
  },
  PAID: {
    label: "Paid",
    cls: "bg-primary/12 text-primary ring-primary/25",
    dot: "bg-primary",
  },
};

function formatDate(iso: string | null): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (isNaN(d.getTime())) return "—";
  return d.toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
}

export function PlanView({ projects }: { projects: PlanProject[] }) {
  const { houseName } = usePlatformBrand();
  const multi = projects.length > 1;
  const allVisible = projects.flatMap((p) =>
    p.plan.filter((s) => s.billingStatus !== "CANCELED"),
  );
  const activeCount = allVisible.filter(
    (s) => s.billingStatus === "ACTIVE" || s.billingStatus === "PAID",
  ).length;
  const pendingCount = allVisible.filter((s) => s.billingStatus === "PENDING").length;

  return (
    <div className="mx-auto w-full max-w-3xl px-4 py-8 sm:px-6">
      {/* Header */}
      <div className="mb-6">
        <h1 className="text-2xl font-bold tracking-tight sm:text-[28px]">Your plan</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          The services we&apos;re running for you, and how each is billed.
        </p>
        {allVisible.length > 0 && (
          <div
            data-tour="plan-billing"
            className="mt-3 flex flex-wrap items-center gap-x-5 gap-y-1.5 text-[13px]"
          >
            <span className="inline-flex items-center gap-2">
              <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
              <span className="font-medium tabular-nums">{activeCount}</span>
              <span className="text-muted-foreground">active</span>
            </span>
            {pendingCount > 0 && (
              <span className="inline-flex items-center gap-2">
                <span className="h-1.5 w-1.5 rounded-full bg-amber-500" />
                <span className="font-medium tabular-nums">{pendingCount}</span>
                <span className="text-muted-foreground">pending payment</span>
              </span>
            )}
          </div>
        )}
      </div>

      {projects.length === 0 ? (
        <div className="rounded-2xl border border-border/60 bg-card/50 px-5 py-12 text-center">
          <p className="text-sm text-muted-foreground">
            You don&apos;t have any projects yet. Once your account is set up,
            your services will appear here.
          </p>
        </div>
      ) : (
        <div className="space-y-5">
          {projects.map((p) => {
            const visible = p.plan.filter((s) => s.billingStatus !== "CANCELED");
            return (
              <div
                key={p.projectId}
                data-tour="plan-services"
                className="overflow-hidden rounded-2xl border border-border/60 bg-card/50"
              >
                <div className="flex items-center justify-between gap-3 border-b border-border/50 px-5 py-3.5">
                  <div className="min-w-0">
                    <p className="truncate text-[15px] font-semibold tracking-tight">
                      {multi ? p.projectName : "Services"}
                    </p>
                    {!multi && (
                      <p className="text-[12px] text-muted-foreground">
                        {visible.length} service{visible.length === 1 ? "" : "s"} on this account
                      </p>
                    )}
                  </div>
                  <span data-tour="plan-add-service">
                    <AddServiceDialog projectId={p.projectId} existing={p.plan} />
                  </span>
                </div>

                {visible.length === 0 ? (
                  <div className="px-5 py-10 text-center">
                    <p className="text-[13px] text-muted-foreground">
                      No services yet — add your first one to get started.
                    </p>
                  </div>
                ) : (
                  <ul className="divide-y divide-border/50">
                    {visible.map((s) => {
                      const status = STATUS_META[s.billingStatus] ?? STATUS_META.ACTIVE;
                      return (
                        <li
                          key={`${s.code}::${s.packageKey ?? ""}`}
                          className="flex items-center justify-between gap-3 px-5 py-3.5"
                        >
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5">
                              <p className="truncate text-[14px] font-medium">
                                {s.label}
                                {s.groupLabel !== s.label && (
                                  <span className="ml-1.5 font-normal text-muted-foreground">
                                    · {s.groupLabel}
                                  </span>
                                )}
                              </p>
                              {s.retired && (
                                <span className="shrink-0 rounded-full bg-amber-500/12 px-1.5 py-0.5 text-[10px] font-medium text-amber-600 ring-1 ring-inset ring-amber-500/25 dark:text-amber-400">
                                  Retired
                                </span>
                              )}
                            </div>
                            <p className="mt-0.5 text-[12px] text-muted-foreground">
                              {s.priceDisplay && (
                                <span className="font-medium tabular-nums text-foreground/80">
                                  {s.priceDisplay}
                                </span>
                              )}
                              {s.priceDisplay && <> · </>}
                              {s.cadence === "MONTHLY" ? "Monthly" : "One-time"}
                              {s.lastPaidAt && <> · Last paid {formatDate(s.lastPaidAt)}</>}
                            </p>
                          </div>
                          <span
                            className={`shrink-0 rounded-full px-2.5 py-1 text-[11px] font-medium ring-1 ring-inset ${status.cls}`}
                          >
                            {status.label}
                          </span>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </div>
            );
          })}

          {/* Billing & payments — informational; Stripe lands here later. */}
          <div className="rounded-2xl border border-border/60 bg-card/50 px-5 py-4">
            <div className="flex items-start gap-3">
              <span className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-primary/12 text-primary ring-1 ring-inset ring-primary/20">
                <CreditCard className="h-[18px] w-[18px]" />
              </span>
              <div className="min-w-0">
                <p className="text-[14px] font-medium">Billing &amp; payments</p>
                <p className="mt-0.5 text-[12.5px] leading-relaxed text-muted-foreground">
                  Billing is handled by your {houseName} account team. Online
                  payments and invoices are coming soon — for now, anything you add
                  shows as <span className="text-amber-600 dark:text-amber-400">pending payment</span> until
                  we confirm it with you.
                </p>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
