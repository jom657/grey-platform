"use client";

import { useCallback, useMemo, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { ArrowLeft, ArrowRight, Check, ChevronRight, Sparkles, SkipForward, PartyPopper } from "lucide-react";
import type { OnboardingState } from "@/actions/onboarding";
import { autosaveStep, completeStep, skipStep, completeOnboarding } from "@/actions/onboarding";
import { resolveStepGroups } from "@/lib/onboarding/catalog";
import { useCatalog } from "@/components/onboarding/catalog-context";
import { cn } from "@/lib/utils";
import { StepFields } from "./StepFields";
import { PreviouslyAnsweredSection } from "@/components/onboarding/ReadOnlyAnswer";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";

type StepStatus = "PENDING" | "IN_PROGRESS" | "SKIPPED" | "COMPLETED";

type FieldLoc = { stepKey: string; fieldKey: string };
type AnswersByKey = Record<string, Record<string, unknown>>;

const isBlank = (v: unknown) =>
  v === undefined || v === null || v === "" || (Array.isArray(v) && v.length === 0);

// Propagate a value across every field sharing a `link` token so duplicate
// fields (asked by more than one service) stay in sync — fill one, the rest
// auto-populate. Only links with 2+ present fields do anything.
function syncLinkedAnswers(
  base: AnswersByKey,
  linkLocations: Record<string, FieldLoc[]>,
): AnswersByKey {
  for (const locs of Object.values(linkLocations)) {
    if (locs.length < 2) continue;
    let val: unknown;
    for (const loc of locs) {
      const v = base[loc.stepKey]?.[loc.fieldKey];
      if (!isBlank(v)) {
        val = v;
        break;
      }
    }
    if (val === undefined) continue;
    for (const loc of locs) {
      if (isBlank(base[loc.stepKey]?.[loc.fieldKey])) {
        base[loc.stepKey] = { ...base[loc.stepKey], [loc.fieldKey]: val };
      }
    }
  }
  return base;
}

export function OnboardingWizard({ state }: { state: OnboardingState }) {
  const router = useRouter();
  const catalog = useCatalog();
  const steps = state.steps;

  // Map each shared-concept `link` token to every field carrying it. Drives the
  // fill-once-show-everywhere behavior + the "Synced" hint.
  const linkLocations = useMemo(() => {
    const m: Record<string, FieldLoc[]> = {};
    for (const s of steps) {
      for (const f of s.step.fields) {
        if (!f.link) continue;
        (m[f.link] ??= []).push({ stepKey: s.step.key, fieldKey: f.key });
      }
    }
    return m;
  }, [steps]);
  const sharedLinks = useMemo(() => {
    const set = new Set<string>();
    for (const [link, locs] of Object.entries(linkLocations)) {
      if (locs.length >= 2) set.add(link);
    }
    return set;
  }, [linkLocations]);

  const [stepIndex, setStepIndex] = useState(0);
  const [answersByKey, setAnswersByKey] = useState<AnswersByKey>(() =>
    syncLinkedAnswers(
      Object.fromEntries(steps.map((s) => [s.step.key, { ...s.answers }])),
      linkLocations,
    ),
  );
  const [statusByKey, setStatusByKey] = useState<Record<string, StepStatus>>(
    () => Object.fromEntries(steps.map((s) => [s.step.key, s.status as StepStatus])),
  );
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const [finishing, startFinish] = useTransition();
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const current = steps[stepIndex];
  const isLast = stepIndex === steps.length - 1;

  // Map each step to the service group it belongs to ("General" or a specific
  // service) so the stepper rail can show which questions come from which
  // service — resolveStepGroups uses the same order/dedup as the flat steps.
  const groupByKey = useMemo(() => {
    const m: Record<string, { key: string; label: string }> = {};
    for (const g of resolveStepGroups(catalog, state.services)) {
      for (const st of g.steps) m[st.key] = { key: g.key, label: g.label };
    }
    return m;
  }, [state.services, catalog]);
  const currentGroup = groupByKey[current.step.key];
  const currentGroupKey = currentGroup?.key;

  // Grouped view for the accordion rail: each service group with its steps and
  // their global indices (so navigation + numbering stay correct).
  const groupsView = useMemo(() => {
    const indexByKey: Record<string, number> = {};
    steps.forEach((s, i) => {
      indexByKey[s.step.key] = i;
    });
    return resolveStepGroups(catalog, state.services)
      .map((g) => ({
        key: g.key,
        label: g.label,
        items: g.steps
          .filter((st) => indexByKey[st.key] !== undefined)
          .map((st) => ({ key: st.key, title: st.title, index: indexByKey[st.key] })),
      }))
      .filter((g) => g.items.length > 0);
  }, [state.services, steps]);

  // Only the active group is open by default; the user can expand others to peek.
  const [manualOpen, setManualOpen] = useState<Set<string>>(new Set());
  const isGroupOpen = useCallback(
    (key: string) => key === currentGroupKey || manualOpen.has(key),
    [currentGroupKey, manualOpen],
  );
  const toggleGroup = useCallback((key: string) => {
    setManualOpen((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }, []);

  // Progress = completed only. Skipped steps are tracked separately so skipping
  // everything never reads as "done" (and the team can see what's outstanding).
  const completedCount = useMemo(
    () => Object.values(statusByKey).filter((s) => s === "COMPLETED").length,
    [statusByKey],
  );
  const skippedCount = useMemo(
    () => Object.values(statusByKey).filter((s) => s === "SKIPPED").length,
    [statusByKey],
  );
  const progressPct = steps.length ? Math.round((completedCount / steps.length) * 100) : 0;

  const scheduleAutosave = useCallback((stepKey: string, answers: Record<string, unknown>) => {
    if (timer.current) clearTimeout(timer.current);
    setSaving(true);
    timer.current = setTimeout(async () => {
      await autosaveStep(state.projectId, stepKey, answers);
      setSaving(false);
    }, 700);
  }, [state.projectId]);

  const updateAnswer = useCallback(
    (fieldKey: string, value: unknown) => {
      const stepKey = current.step.key;
      const link = current.step.fields.find((f) => f.key === fieldKey)?.link;
      setAnswersByKey((prev) => {
        const next: AnswersByKey = { ...prev };
        next[stepKey] = { ...next[stepKey], [fieldKey]: value };
        // Mirror into every other field sharing this link so duplicates stay in
        // sync. Only the edited step autosaves now; mirrored steps persist when
        // the user reaches/saves them (and re-sync from saved state on reload).
        if (link) {
          for (const loc of linkLocations[link] ?? []) {
            if (loc.stepKey === stepKey && loc.fieldKey === fieldKey) continue;
            next[loc.stepKey] = { ...next[loc.stepKey], [loc.fieldKey]: value };
          }
        }
        scheduleAutosave(stepKey, next[stepKey]);
        return next;
      });
      setErrors((prev) => (prev[fieldKey] ? { ...prev, [fieldKey]: "" } : prev));
    },
    [current, scheduleAutosave, linkLocations],
  );

  const validateRequired = useCallback(() => {
    const stepAnswers = answersByKey[current.step.key] ?? {};
    const errs: Record<string, string> = {};
    for (const f of current.step.fields) {
      if (!f.required) continue;
      const v = stepAnswers[f.key];
      const empty = v === undefined || v === null || v === "" || (Array.isArray(v) && v.length === 0);
      if (empty) errs[f.key] = "This field is required.";
    }
    setErrors(errs);
    return Object.keys(errs).length === 0;
  }, [answersByKey, current]);

  const advance = useCallback(() => {
    setErrors({});
    if (!isLast) setStepIndex((i) => Math.min(i + 1, steps.length - 1));
  }, [isLast, steps.length]);

  const handleContinue = useCallback(async () => {
    if (!validateRequired()) return;
    if (timer.current) clearTimeout(timer.current);
    const stepKey = current.step.key;
    setStatusByKey((prev) => ({ ...prev, [stepKey]: "COMPLETED" }));
    await completeStep(state.projectId, stepKey, answersByKey[stepKey] ?? {});
    if (isLast) {
      handleFinish();
    } else {
      advance();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [validateRequired, current, answersByKey, isLast, state.projectId, advance]);

  const handleSkip = useCallback(async () => {
    if (timer.current) clearTimeout(timer.current);
    const stepKey = current.step.key;
    setStatusByKey((prev) => ({ ...prev, [stepKey]: "SKIPPED" }));
    await skipStep(state.projectId, stepKey);
    // Skipping never finishes onboarding — it stays resumable. On the last
    // step, skipping just returns to the dashboard (the "Resume setup" banner
    // keeps the way back). Only the explicit "Finish setup" completes.
    if (isLast) router.push("/dashboard");
    else advance();
  }, [current, isLast, state.projectId, advance, router]);

  function handleFinish() {
    startFinish(async () => {
      // Persist the current step's latest answers before completing.
      if (timer.current) clearTimeout(timer.current);
      await autosaveStep(state.projectId, current.step.key, answersByKey[current.step.key] ?? {});
      const res = await completeOnboarding(state.projectId);
      if (res.ok) router.push("/dashboard");
    });
  }

  return (
    <div className="mx-auto flex w-full max-w-5xl flex-col gap-6 px-4 py-8 sm:px-6">
      {/* Header */}
      <div className="flex flex-col gap-3">
        <div className="flex items-center justify-between gap-4">
          <div>
            <p className="flex items-center gap-1.5 text-xs font-medium uppercase tracking-wide text-primary">
              <Sparkles className="h-3.5 w-3.5" /> Welcome
            </p>
            <h1 className="mt-1 text-2xl font-bold tracking-tight sm:text-3xl">
              Let&apos;s set up {state.projectName}
            </h1>
            <p className="mt-1 text-sm text-muted-foreground">
              A few quick steps so we can get your marketing working. Skip anything and come back later.
            </p>
          </div>
          <Link
            href="/dashboard"
            className="shrink-0 text-sm text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
          >
            Save &amp; exit
          </Link>
        </div>
        <div className="flex items-center gap-3">
          <Progress value={progressPct} className="h-2 flex-1" />
          <span className="text-xs tabular-nums text-muted-foreground">
            {completedCount}/{steps.length} done
            {skippedCount > 0 && ` · ${skippedCount} skipped`}
          </span>
        </div>
      </div>

      <div className="grid gap-6 md:grid-cols-[220px_1fr]">
        {/* Stepper rail — collapsible accordion per service so it's clear which
            questions belong to General vs each purchased service (SEO, LSA, …),
            with per-service progress. Only the active group is open by default. */}
        <nav className="flex flex-col gap-2">
          {groupsView.map((g) => {
            const open = isGroupOpen(g.key);
            const isActiveGroup = g.key === currentGroupKey;
            const done = g.items.filter(
              (it) => statusByKey[it.key] === "COMPLETED",
            ).length;
            const skipped = g.items.filter(
              (it) => statusByKey[it.key] === "SKIPPED",
            ).length;
            const total = g.items.length;
            const allDone = done === total;
            const pct = total ? Math.round((done / total) * 100) : 0;
            return (
              <div
                key={g.key}
                className={cn(
                  "rounded-xl transition-colors",
                  isActiveGroup
                    ? "bg-primary/[0.06] ring-1 ring-inset ring-primary/20"
                    : "ring-1 ring-inset ring-transparent",
                )}
              >
                <button
                  type="button"
                  onClick={() => toggleGroup(g.key)}
                  className="flex w-full items-center gap-2 rounded-xl px-2.5 py-2.5 text-left transition hover:bg-foreground/[0.03]"
                >
                  <ChevronRight
                    className={cn(
                      "h-3.5 w-3.5 shrink-0 transition-transform duration-200",
                      open && "rotate-90",
                      isActiveGroup ? "text-primary" : "text-muted-foreground/55",
                    )}
                  />
                  <span
                    className={cn(
                      "flex-1 truncate text-[11px] font-bold uppercase tracking-[0.11em]",
                      isActiveGroup ? "text-primary" : "text-foreground/65",
                    )}
                  >
                    {g.label}
                  </span>
                  {allDone ? (
                    <span className="flex h-[18px] w-[18px] shrink-0 items-center justify-center rounded-full bg-emerald-500/15 text-emerald-500 ring-1 ring-inset ring-emerald-500/30">
                      <Check className="h-2.5 w-2.5" />
                    </span>
                  ) : (
                    <span
                      className={cn(
                        "shrink-0 text-[10.5px] font-medium tabular-nums",
                        isActiveGroup ? "text-primary/90" : "text-muted-foreground/65",
                      )}
                    >
                      {done}/{total}
                    </span>
                  )}
                </button>

                {/* per-service progress bar (always visible, even collapsed) */}
                <div className="mx-2.5 h-[3px] overflow-hidden rounded-full bg-foreground/[0.08]">
                  <div
                    className={cn(
                      "h-full rounded-full transition-all duration-300",
                      allDone ? "bg-emerald-500" : "bg-brand-gradient",
                    )}
                    style={{ width: `${pct}%` }}
                  />
                </div>
                {skipped > 0 && !open && (
                  <p className="px-2.5 pb-2 pt-1.5 text-[10px] text-muted-foreground/55">
                    {skipped} skipped
                  </p>
                )}

                {open && (
                  <div className="flex flex-col gap-0.5 px-1.5 pb-2 pt-1.5">
                    {g.items.map((it) => {
                      const st = statusByKey[it.key];
                      const active = it.index === stepIndex;
                      return (
                        <button
                          key={it.key}
                          type="button"
                          onClick={() => {
                            if (timer.current) clearTimeout(timer.current);
                            setErrors({});
                            setStepIndex(it.index);
                          }}
                          className={cn(
                            "relative flex items-center gap-2.5 rounded-lg py-2 pl-3 pr-3 text-left text-[13px] transition",
                            active
                              ? "bg-primary/12 font-semibold text-foreground ring-1 ring-inset ring-primary/30"
                              : st === "COMPLETED"
                                ? "text-foreground/75 hover:bg-foreground/[0.04]"
                                : "text-muted-foreground hover:bg-foreground/[0.04] hover:text-foreground",
                          )}
                        >
                          {active && (
                            <span
                              aria-hidden
                              className="absolute inset-y-1.5 left-0 w-[3px] rounded-full bg-primary"
                            />
                          )}
                          <StepDot status={st} index={it.index} active={active} />
                          <span className="truncate">{it.title}</span>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })}
        </nav>

        {/* Step content */}
        <div className="rounded-2xl border border-border/60 bg-card/40 p-5 sm:p-6">
          <div className="mb-5">
            {currentGroup && currentGroup.label !== current.step.title && (
              <p className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-primary">
                {currentGroup.label}
              </p>
            )}
            <h2 className="text-lg font-semibold tracking-tight">{current.step.title}</h2>
            {current.step.description && (
              <p className="mt-1 text-sm text-muted-foreground">{current.step.description}</p>
            )}
          </div>

          <StepFields
            fields={current.step.fields}
            answers={answersByKey[current.step.key] ?? {}}
            errors={errors}
            onChange={updateAnswer}
            sharedLinks={sharedLinks}
          />

          <div className="mt-7 flex items-center justify-between gap-3 border-t border-border/50 pt-5">
            <div className="flex items-center gap-2">
              {stepIndex > 0 && (
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => {
                    if (timer.current) clearTimeout(timer.current);
                    setErrors({});
                    setStepIndex((i) => Math.max(0, i - 1));
                  }}
                >
                  <ArrowLeft className="h-4 w-4" /> Back
                </Button>
              )}
              <span className="text-xs text-muted-foreground">
                {saving ? "Saving…" : "Saved"}
              </span>
            </div>

            <div className="flex items-center gap-2">
              <Button variant="ghost" size="sm" onClick={handleSkip} disabled={finishing}>
                <SkipForward className="h-4 w-4" /> Skip for now
              </Button>
              <Button size="sm" onClick={handleContinue} disabled={finishing}>
                {isLast ? (
                  <>
                    <PartyPopper className="h-4 w-4" /> {finishing ? "Finishing…" : "Finish setup"}
                  </>
                ) : (
                  <>
                    Save &amp; continue <ArrowRight className="h-4 w-4" />
                  </>
                )}
              </Button>
            </div>
          </div>
        </div>
      </div>

      {state.retiredAnswered.length > 0 && (
        <div className="mt-4">
          <PreviouslyAnsweredSection steps={state.retiredAnswered} />
        </div>
      )}
    </div>
  );
}

function StepDot({ status, index, active }: { status: StepStatus; index: number; active: boolean }) {
  if (status === "COMPLETED") {
    return (
      <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-emerald-500/15 text-emerald-500 ring-1 ring-inset ring-emerald-500/30">
        <Check className="h-3 w-3" />
      </span>
    );
  }
  if (status === "SKIPPED") {
    return (
      <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-muted text-muted-foreground ring-1 ring-inset ring-border/60">
        <SkipForward className="h-3 w-3" />
      </span>
    );
  }
  return (
    <span
      className={
        "flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[11px] ring-1 ring-inset " +
        (active
          ? "bg-primary/15 text-primary ring-primary/30"
          : "bg-muted/60 text-muted-foreground ring-border/60")
      }
    >
      {index + 1}
    </span>
  );
}
