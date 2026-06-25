"use client";

import { useCallback, useMemo, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { ArrowLeft, ArrowRight, Check, Sparkles, SkipForward, PartyPopper } from "lucide-react";
import type { OnboardingState } from "@/actions/onboarding";
import { autosaveStep, completeStep, skipStep, completeOnboarding } from "@/actions/onboarding";
import { StepFields } from "./StepFields";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";

type StepStatus = "PENDING" | "IN_PROGRESS" | "SKIPPED" | "COMPLETED";

export function OnboardingWizard({ state }: { state: OnboardingState }) {
  const router = useRouter();
  const steps = state.steps;

  const [stepIndex, setStepIndex] = useState(0);
  const [answersByKey, setAnswersByKey] = useState<Record<string, Record<string, unknown>>>(
    () => Object.fromEntries(steps.map((s) => [s.step.key, { ...s.answers }])),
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
      setAnswersByKey((prev) => {
        const nextStepAnswers = { ...prev[stepKey], [fieldKey]: value };
        scheduleAutosave(stepKey, nextStepAnswers);
        return { ...prev, [stepKey]: nextStepAnswers };
      });
      setErrors((prev) => (prev[fieldKey] ? { ...prev, [fieldKey]: "" } : prev));
    },
    [current, scheduleAutosave],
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
        {/* Stepper rail */}
        <nav className="flex flex-col gap-1">
          {steps.map((s, i) => {
            const st = statusByKey[s.step.key];
            const active = i === stepIndex;
            return (
              <button
                key={s.step.key}
                type="button"
                onClick={() => {
                  if (timer.current) clearTimeout(timer.current);
                  setErrors({});
                  setStepIndex(i);
                }}
                className={
                  "flex items-center gap-2.5 rounded-lg border border-transparent px-3 py-2 text-left text-[13px] transition " +
                  (active
                    ? "sidebar-active-highlight font-medium text-foreground"
                    : "text-muted-foreground hover:bg-muted/60")
                }
              >
                <StepDot status={st} index={i} active={active} />
                <span className="truncate">{s.step.title}</span>
              </button>
            );
          })}
        </nav>

        {/* Step content */}
        <div className="rounded-2xl border border-border/60 bg-card/40 p-5 sm:p-6">
          <div className="mb-5">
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
