"use client";

// Project "Forms" tab — a refined view + edit of the onboarding answers the
// client submitted, grouped per service into sub-tabs. Visible to every project
// member; team and linked client can both edit. Read-first; an Edit toggle
// reuses the wizard's field renderer and saves through saveProjectForms (which
// re-syncs the team's Overview). Designed as a calm "spec sheet": one section
// card per step, uppercase field labels, elegant empty states, completion meter.

import { useEffect, useMemo, useState, useTransition } from "react";
import {
  getOnboardingState,
  saveProjectForms,
  provisionServiceBoardsNow,
  type OnboardingState,
} from "@/actions/onboarding";
import { resolveStepGroups } from "@/lib/onboarding/catalog";
import { ReadOnlyAnswer, PreviouslyAnsweredSection } from "@/components/onboarding/ReadOnlyAnswer";
import { useCatalog } from "@/components/onboarding/catalog-context";
import type { OnboardingStepView } from "@/actions/onboarding";
import { StepFields } from "@/components/onboarding/StepFields";
import { Button } from "@/components/ui/button";
import { toast } from "sonner";
import {
  Check,
  CheckCircle2,
  Loader2,
  Pencil,
  X,
  ClipboardList,
  LayoutGrid,
} from "lucide-react";

type StepStatus = "PENDING" | "IN_PROGRESS" | "SKIPPED" | "COMPLETED";

function StatusPill({ status }: { status: StepStatus }) {
  if (status === "COMPLETED") {
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/10 px-2.5 py-1 text-[11px] font-medium text-emerald-600 ring-1 ring-inset ring-emerald-500/20 dark:text-emerald-400">
        <Check className="h-3 w-3" /> Complete
      </span>
    );
  }
  if (status === "SKIPPED") {
    return (
      <span className="inline-flex items-center gap-1.5 rounded-full bg-amber-500/10 px-2.5 py-1 text-[11px] font-medium text-amber-600 ring-1 ring-inset ring-amber-500/20 dark:text-amber-400">
        <span className="h-1.5 w-1.5 rounded-full bg-current" /> Skipped
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1.5 rounded-full bg-muted/70 px-2.5 py-1 text-[11px] font-medium text-muted-foreground ring-1 ring-inset ring-border/50">
      <span className="h-1.5 w-1.5 rounded-full bg-current opacity-50" /> Not started
    </span>
  );
}

export function ProjectFormsTab({
  projectId,
  canProvision = false,
}: {
  projectId: string;
  /** Team viewers only — gates the "Set up boards now" manual provisioning. */
  canProvision?: boolean;
}) {
  const catalog = useCatalog();
  const [state, setState] = useState<OnboardingState | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [editing, setEditing] = useState(false);
  const [activeGroup, setActiveGroup] = useState("");
  const [draft, setDraft] = useState<Record<string, Record<string, unknown>>>({});
  const [error, setError] = useState("");
  const [saving, startSave] = useTransition();
  const [provisioning, startProvision] = useTransition();

  const load = async () => {
    const s = await getOnboardingState(projectId);
    setState(s);
    setLoaded(true);
  };

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const s = await getOnboardingState(projectId);
      if (cancelled) return;
      setState(s);
      setLoaded(true);
    })();
    return () => {
      cancelled = true;
    };
  }, [projectId]);

  const steps = useMemo(() => state?.steps ?? [], [state]);
  const viewByKey = useMemo(
    () => new Map<string, OnboardingStepView>(steps.map((s) => [s.step.key, s])),
    [steps],
  );
  // Service groups only — the shared "General" basics/goals/brand live in the
  // Client Details tab now, so showing them here too would be redundant.
  const groups = useMemo(
    () => (state ? resolveStepGroups(catalog, state.services).filter((g) => g.key !== "common") : []),
    [state, catalog],
  );
  // Flat list of the steps actually shown here (drives the meter + edit draft).
  const visibleSteps = useMemo(
    () => groups.flatMap((g) => g.steps),
    [groups],
  );

  // Linked fields shared across the service forms shown here (General lives in
  // Client Details, so only service↔service duplicates sync on this surface).
  const linkLocations = useMemo(() => {
    const m: Record<string, { stepKey: string; fieldKey: string }[]> = {};
    for (const step of visibleSteps) {
      for (const f of step.fields) {
        if (!f.link) continue;
        (m[f.link] ??= []).push({ stepKey: step.key, fieldKey: f.key });
      }
    }
    return m;
  }, [visibleSteps]);
  const sharedLinks = useMemo(() => {
    const set = new Set<string>();
    for (const [link, locs] of Object.entries(linkLocations)) {
      if (locs.length >= 2) set.add(link);
    }
    return set;
  }, [linkLocations]);

  const activeKey = groups.some((g) => g.key === activeGroup)
    ? activeGroup
    : groups[0]?.key ?? "";
  const activeGroupDef = groups.find((g) => g.key === activeKey) ?? null;

  const completedSections = visibleSteps.filter(
    (st) => viewByKey.get(st.key)?.status === "COMPLETED",
  ).length;
  const totalSections = visibleSteps.length;
  const pct = totalSections ? Math.round((completedSections / totalSections) * 100) : 0;

  const beginEdit = () => {
    setError("");
    setDraft(
      Object.fromEntries(
        visibleSteps.map((st) => [st.key, { ...(viewByKey.get(st.key)?.answers ?? {}) }]),
      ),
    );
    setEditing(true);
  };

  const cancelEdit = () => {
    setEditing(false);
    setError("");
  };

  const updateField = (stepKey: string, fieldKey: string, value: unknown) => {
    const link = visibleSteps
      .find((s) => s.key === stepKey)
      ?.fields.find((f) => f.key === fieldKey)?.link;
    setDraft((prev) => {
      const next = { ...prev, [stepKey]: { ...prev[stepKey], [fieldKey]: value } };
      // Keep duplicate (linked) fields across the service forms in sync.
      if (link) {
        for (const loc of linkLocations[link] ?? []) {
          if (loc.stepKey === stepKey && loc.fieldKey === fieldKey) continue;
          next[loc.stepKey] = { ...next[loc.stepKey], [loc.fieldKey]: value };
        }
      }
      return next;
    });
  };

  const save = () => {
    setError("");
    startSave(async () => {
      const res = await saveProjectForms(projectId, draft);
      if (res.ok) {
        await load();
        setEditing(false);
      } else {
        setError(res.error || "Couldn't save your changes. Please try again.");
      }
    });
  };

  // Team-only: create this service's mapped boards + Drive template now, without
  // waiting for the client to finish onboarding. Does not change onboarding
  // state — the client still sees setup as unfinished.
  const provisionNow = (code: string, label: string) => {
    startProvision(async () => {
      const res = await provisionServiceBoardsNow(projectId, code);
      if (!res.ok) {
        toast.error(res.error || "Couldn't set up boards.");
        return;
      }
      const { boardsCreated, drivesCopied, skipped, errors } = res;
      if (errors.length > 0) {
        toast.error(`Setup finished with issues for ${label}: ${errors.join("; ")}`);
      } else if (boardsCreated === 0 && drivesCopied === 0) {
        toast.info(
          skipped.length > 0
            ? `Nothing to create for ${label} — ${skipped.join("; ")}.`
            : `${label} is already set up.`,
        );
      } else {
        const parts = [
          boardsCreated > 0 && `${boardsCreated} board${boardsCreated === 1 ? "" : "s"}`,
          drivesCopied > 0 && "Drive template",
        ].filter(Boolean);
        toast.success(`Set up ${parts.join(" + ")} for ${label}.`);
      }
    });
  };

  if (!loaded) {
    return (
      <div className="flex items-center justify-center py-24">
        <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
      </div>
    );
  }

  if (!state || groups.length === 0) {
    return (
      <div className="mx-auto max-w-md px-4 py-20 text-center">
        <span className="mx-auto mb-3 flex h-11 w-11 items-center justify-center rounded-full bg-muted/60 text-muted-foreground">
          <ClipboardList className="h-5 w-5" />
        </span>
        <p className="text-sm font-medium">No service forms yet</p>
        <p className="mt-1 text-[13px] text-muted-foreground">
          Service-specific forms appear here once services are added. Your business
          details live in the <span className="font-medium text-foreground">Client Details</span> tab.
        </p>
      </div>
    );
  }

  return (
    <div className="mx-auto w-full max-w-[1400px] px-4 py-7 sm:px-6 lg:px-8">
      {/* Header — title, completion meter, edit toggle */}
      <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
        <div className="min-w-0">
          <p className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-[0.14em] text-primary">
            <ClipboardList className="h-3.5 w-3.5" /> Forms
          </p>
          <h2 className="mt-1 text-xl font-bold tracking-tight">The details you shared</h2>
          <p className="mt-0.5 text-[13px] text-muted-foreground">
            Review or update anything you told us — anytime.
          </p>
        </div>
        {editing ? (
          <div className="flex items-center gap-2">
            <Button variant="ghost" size="sm" onClick={cancelEdit} disabled={saving}>
              <X className="h-4 w-4" /> Cancel
            </Button>
            <Button size="sm" onClick={save} disabled={saving}>
              {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Check className="h-4 w-4" />}
              Save changes
            </Button>
          </div>
        ) : (
          <div className="flex items-center gap-3">
            <div className="hidden items-center gap-2.5 sm:flex">
              <div className="h-1.5 w-28 overflow-hidden rounded-full bg-foreground/10">
                <div
                  className="h-full rounded-full bg-brand-gradient transition-all"
                  style={{ width: `${pct}%` }}
                />
              </div>
              <span className="text-[12px] tabular-nums text-muted-foreground">
                {completedSections}/{totalSections} done
              </span>
            </div>
            <Button variant="outline" size="sm" onClick={beginEdit}>
              <Pencil className="h-4 w-4" /> Edit
            </Button>
          </div>
        )}
      </div>

      {/* Sub-tabs — one per service group */}
      <div
        className="mb-6 flex items-center gap-1 overflow-x-auto overflow-y-hidden border-b border-border/60"
        style={{ scrollbarWidth: "none" }}
      >
        {groups.map((group) => {
          const isActive = group.key === activeKey;
          const allDone = group.steps.every(
            (st) => (viewByKey.get(st.key)?.status ?? "PENDING") === "COMPLETED",
          );
          return (
            <button
              key={group.key}
              onClick={() => setActiveGroup(group.key)}
              className={
                "relative -mb-px inline-flex items-center gap-2 whitespace-nowrap border-b-2 px-3.5 py-2.5 text-[13px] font-medium transition " +
                (isActive
                  ? "border-primary text-foreground"
                  : "border-transparent text-muted-foreground hover:text-foreground")
              }
            >
              {group.label}
              {allDone ? (
                <CheckCircle2 className="h-3.5 w-3.5 text-emerald-500" />
              ) : (
                <span className="h-1.5 w-1.5 rounded-full bg-amber-500" aria-label="Incomplete" />
              )}
            </button>
          );
        })}
      </div>

      {error && (
        <div className="mb-4 rounded-lg bg-destructive/10 p-3 text-sm text-destructive">
          {error}
        </div>
      )}

      {activeGroupDef && canProvision && (
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border/60 bg-muted/30 px-4 py-3">
          <div className="min-w-0">
            <p className="text-[13px] font-medium">Start work without waiting</p>
            <p className="mt-0.5 text-[12px] text-muted-foreground">
              Create {activeGroupDef.label}&apos;s boards and Drive template now. The client still
              completes onboarding as usual.
            </p>
          </div>
          <Button
            size="sm"
            variant="outline"
            className="shrink-0 gap-1.5"
            disabled={provisioning}
            onClick={() => provisionNow(activeGroupDef.key, activeGroupDef.label)}
          >
            {provisioning ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <LayoutGrid className="h-4 w-4" />
            )}
            Set up boards now
          </Button>
        </div>
      )}

      {activeGroupDef && (
        <div className="space-y-4">
          {activeGroupDef.steps.map((step) => {
            const view = viewByKey.get(step.key);
            const status = (view?.status ?? "PENDING") as StepStatus;
            const answers = view?.answers ?? {};

            return (
              <div
                key={step.key}
                className="overflow-hidden rounded-2xl border border-border/60 bg-card/60 shadow-sm"
              >
                {/* Section header — subtle gradient band */}
                <div className="flex items-center justify-between gap-3 border-b border-border/50 bg-gradient-to-b from-muted/25 to-transparent px-5 py-4">
                  <div className="min-w-0">
                    <h3 className="text-[15px] font-semibold tracking-tight">{step.title}</h3>
                    {step.description && (
                      <p className="mt-0.5 text-[12.5px] text-muted-foreground">
                        {step.description}
                      </p>
                    )}
                  </div>
                  <StatusPill status={status} />
                </div>

                <div className="px-5 py-5">
                  {editing ? (
                    <StepFields
                      fields={step.fields}
                      answers={draft[step.key] ?? {}}
                      errors={{}}
                      columns={3}
                      sharedLinks={sharedLinks}
                      onChange={(fieldKey, value) => updateField(step.key, fieldKey, value)}
                    />
                  ) : (
                    <dl className="grid grid-cols-1 gap-x-8 gap-y-4 sm:grid-cols-2 xl:grid-cols-3">
                      {step.fields.map((field) => (
                        <div
                          key={field.key}
                          className={
                            "min-w-0 " +
                            (field.type === "textarea" ? "sm:col-span-2 xl:col-span-3" : "")
                          }
                        >
                          <dt className="text-[10.5px] font-semibold uppercase tracking-[0.08em] text-muted-foreground/70">
                            {field.label}
                          </dt>
                          <dd className="mt-1 text-[13.5px] leading-relaxed">
                            <ReadOnlyAnswer field={field} value={answers[field.key]} />
                          </dd>
                        </div>
                      ))}
                    </dl>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {state.retiredAnswered.length > 0 && (
        <div className="mt-4">
          <PreviouslyAnsweredSection steps={state.retiredAnswered} />
        </div>
      )}
    </div>
  );
}
