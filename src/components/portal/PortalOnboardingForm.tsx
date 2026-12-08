"use client";

import { useState, useTransition } from "react";
import { toast } from "sonner";
import { CheckCircle2, Loader2 } from "lucide-react";
import type { FieldDef, FieldType } from "@/lib/onboarding/catalog";
import type { FormFieldView, ProjectFormsView } from "@/lib/onboarding/forms";
import { StepFields } from "@/components/onboarding/StepFields";
import { Button } from "@/components/ui/button";
import { savePortalOnboardingAnswers } from "@/actions/portal";
import { TEAM_READ_ONLY } from "@/lib/portal/read-only";

function toFieldDef(f: FormFieldView): FieldDef {
  const def: FieldDef = { key: f.key, label: f.label, type: f.type as FieldType };
  if (f.options) def.options = f.options;
  if (f.help) def.help = f.help;
  if (f.placeholder) def.placeholder = f.placeholder;
  if (f.required) def.required = f.required;
  if (f.instructions) def.instructions = f.instructions;
  if (f.grantTo) def.grantTo = f.grantTo;
  return def;
}

const STATUS_LABEL: Record<string, string> = { COMPLETED: "Done", IN_PROGRESS: "In progress", SKIPPED: "Skipped" };

export function PortalOnboardingForm({
  clientId,
  forms,
  readOnly = false,
  readOnlyNote = TEAM_READ_ONLY,
}: {
  clientId: string;
  forms: ProjectFormsView;
  /** A read-only team MEMBER: the answers show but can't be changed or saved (the action refuses them too). */
  readOnly?: boolean;
  readOnlyNote?: string;
}) {
  const initial: Record<string, unknown> = {};
  for (const g of forms.groups) for (const s of g.steps) for (const f of s.fields) initial[f.key] = f.value;
  const [answers, setAnswers] = useState(initial);
  const [completion, setCompletion] = useState(forms.completion);
  const [dirtySteps, setDirtySteps] = useState<Set<string>>(new Set());
  const [savingStep, setSavingStep] = useState<string | null>(null);
  const [, startTransition] = useTransition();

  function change(stepKey: string, key: string, value: unknown) {
    if (readOnly) return;
    setAnswers((a) => ({ ...a, [key]: value }));
    setDirtySteps((d) => new Set(d).add(stepKey));
  }

  function save(stepKey: string, fields: FormFieldView[]) {
    const values = Object.fromEntries(fields.map((f) => [f.key, answers[f.key] ?? null]));
    setSavingStep(stepKey);
    startTransition(async () => {
      const r = await savePortalOnboardingAnswers(clientId, values);
      setSavingStep(null);
      if (!r.ok) {
        toast.error(r.error);
        return;
      }
      setCompletion(r.completion);
      setDirtySteps((d) => {
        const n = new Set(d);
        n.delete(stepKey);
        return n;
      });
      toast.success("Saved");
    });
  }

  return (
    <div className="mt-4 flex flex-col gap-6">
      <div className="flex items-center gap-3 rounded-2xl border border-border/60 bg-card px-5 py-4">
        <div className="h-2 flex-1 overflow-hidden rounded-full bg-muted" aria-hidden>
          <div className="h-full rounded-full bg-primary transition-all" style={{ width: `${completion.pct}%` }} />
        </div>
        <span className="text-sm tabular-nums text-muted-foreground">
          {completion.completedSections} of {completion.totalSections} sections done
        </span>
      </div>
      {readOnly && <p className="-mt-3 text-xs text-muted-foreground">{readOnlyNote}</p>}

      {/* A disabled fieldset disables every input, switch and select trigger inside it. */}
      <fieldset disabled={readOnly} className="m-0 flex min-w-0 flex-col gap-6 border-0 p-0">
        {forms.groups.map((group) => (
          <div key={group.code} className="flex flex-col gap-4">
            <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
              {group.label}
              {group.packageLabel ? ` · ${group.packageLabel}` : ""}
            </h3>
            {group.steps.map((step) => {
              const status = STATUS_LABEL[step.status];
              const dirty = dirtySteps.has(step.key);
              return (
                <div key={step.key} className="rounded-2xl border border-border/60 bg-card p-5 shadow-xs">
                  <div className="mb-4 flex items-start justify-between gap-3">
                    <div>
                      <p className="font-semibold text-foreground">{step.title}</p>
                      {step.description && <p className="mt-0.5 text-sm text-muted-foreground">{step.description}</p>}
                    </div>
                    {status && (
                      <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-emerald-500/12 px-2 py-0.5 text-[11px] font-medium text-emerald-600 ring-1 ring-inset ring-emerald-500/25 dark:text-emerald-400">
                        {step.status === "COMPLETED" && <CheckCircle2 className="h-3 w-3" />}
                        {status}
                      </span>
                    )}
                  </div>
                  <StepFields
                    fields={step.fields.map(toFieldDef)}
                    answers={answers}
                    errors={{}}
                    columns={2}
                    onChange={(key, value) => change(step.key, key, value)}
                  />
                  {!readOnly && (
                    <div className="mt-5 flex justify-end">
                      <Button size="sm" disabled={!dirty || savingStep === step.key} onClick={() => save(step.key, step.fields)}>
                        {savingStep === step.key && <Loader2 className="h-4 w-4 animate-spin" />}
                        Save
                      </Button>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        ))}
      </fieldset>
    </div>
  );
}
