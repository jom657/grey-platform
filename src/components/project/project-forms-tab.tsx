"use client";

// Project "Forms" tab — a clean view + edit of the onboarding answers the
// client submitted, grouped by section. Visible to every project member; both
// team and linked client can edit. Read-first; an Edit toggle reuses the
// wizard's field renderer and saves through saveProjectForms (which re-syncs
// the team's Overview). No wizard chrome — just the data.

import { useEffect, useMemo, useState, useTransition } from "react";
import { getOnboardingState, saveProjectForms, type OnboardingState } from "@/actions/onboarding";
import { resolveStepGroups, type FieldDef } from "@/lib/onboarding/catalog";
import type { OnboardingStepView } from "@/actions/onboarding";
import { StepFields } from "@/components/onboarding/StepFields";
import { Button } from "@/components/ui/button";
import { Check, CheckCircle2, Loader2, Pencil, SkipForward, X, ExternalLink } from "lucide-react";

type StepStatus = "PENDING" | "IN_PROGRESS" | "SKIPPED" | "COMPLETED";

function isEmpty(v: unknown): boolean {
  return (
    v === undefined ||
    v === null ||
    v === "" ||
    (Array.isArray(v) && v.length === 0)
  );
}

function looksLikeUrl(s: string): boolean {
  return /^https?:\/\//i.test(s.trim());
}

// Read-mode rendering of a single answer value, by field type.
function ReadValue({ field, value }: { field: FieldDef; value: unknown }) {
  if (field.type === "grant-access" || field.type === "boolean") {
    const yes = value === true;
    return yes ? (
      <span className="inline-flex items-center gap-1.5 text-emerald-500">
        <CheckCircle2 className="h-4 w-4" />
        {field.type === "grant-access" ? "Access granted" : "Yes"}
      </span>
    ) : (
      <span className="text-muted-foreground">
        {field.type === "grant-access" ? "Not granted" : "No"}
      </span>
    );
  }

  if (isEmpty(value)) {
    return <span className="text-muted-foreground/70 italic">Not provided</span>;
  }

  if (field.type === "multiselect" && Array.isArray(value)) {
    return <span>{(value as string[]).join(", ")}</span>;
  }

  const str = String(value);
  if ((field.type === "url" || field.type === "file") && looksLikeUrl(str)) {
    return (
      <a
        href={str}
        target="_blank"
        rel="noopener noreferrer"
        className="inline-flex items-center gap-1 text-primary underline-offset-2 hover:underline break-all"
      >
        {str}
        <ExternalLink className="h-3 w-3 shrink-0" />
      </a>
    );
  }

  return <span className="whitespace-pre-wrap break-words">{str}</span>;
}

function StatusBadge({ status }: { status: StepStatus }) {
  if (status === "COMPLETED") {
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/12 px-2 py-0.5 text-[10.5px] font-medium text-emerald-600 ring-1 ring-inset ring-emerald-500/25 dark:text-emerald-400">
        <Check className="h-3 w-3" /> Completed
      </span>
    );
  }
  if (status === "SKIPPED") {
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-amber-500/12 px-2 py-0.5 text-[10.5px] font-medium text-amber-600 ring-1 ring-inset ring-amber-500/25 dark:text-amber-400">
        <SkipForward className="h-3 w-3" /> Skipped
      </span>
    );
  }
  return (
    <span className="rounded-full bg-muted px-2 py-0.5 text-[10.5px] font-medium text-muted-foreground ring-1 ring-inset ring-border/60">
      Not started
    </span>
  );
}

export function ProjectFormsTab({ projectId }: { projectId: string }) {
  const [state, setState] = useState<OnboardingState | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [editing, setEditing] = useState(false);
  const [activeGroup, setActiveGroup] = useState("");
  const [draft, setDraft] = useState<Record<string, Record<string, unknown>>>({});
  const [error, setError] = useState("");
  const [saving, startSave] = useTransition();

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
  // Group sections by origin (General + each purchased service) so each form is
  // clearly labelled with the service it belongs to.
  const groups = useMemo(
    () => (state ? resolveStepGroups(state.services) : []),
    [state],
  );
  const viewByKey = useMemo(
    () => new Map<string, OnboardingStepView>(steps.map((s) => [s.step.key, s])),
    [steps],
  );
  // Fall back to the first group when the saved selection no longer exists
  // (e.g. a service was removed).
  const activeKey = groups.some((g) => g.key === activeGroup)
    ? activeGroup
    : groups[0]?.key ?? "";
  const activeGroupDef = groups.find((g) => g.key === activeKey) ?? null;

  const beginEdit = () => {
    setError("");
    setDraft(Object.fromEntries(steps.map((s) => [s.step.key, { ...s.answers }])));
    setEditing(true);
  };

  const cancelEdit = () => {
    setEditing(false);
    setError("");
  };

  const updateField = (stepKey: string, fieldKey: string, value: unknown) => {
    setDraft((prev) => ({
      ...prev,
      [stepKey]: { ...prev[stepKey], [fieldKey]: value },
    }));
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

  if (!loaded) {
    return (
      <div className="flex items-center justify-center py-16">
        <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
      </div>
    );
  }

  if (!state || steps.length === 0) {
    return (
      <div className="mx-auto max-w-2xl px-4 py-16 text-center">
        <p className="text-sm text-muted-foreground">
          There are no forms for this project yet.
        </p>
      </div>
    );
  }

  return (
    <div className="mx-auto w-full max-w-3xl px-4 py-6 sm:px-6">
      <div className="mb-5 flex items-end justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold tracking-tight">Forms</h2>
          <p className="mt-0.5 text-[13px] text-muted-foreground">
            The details you shared with us. Review or update them anytime.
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
          <Button variant="outline" size="sm" onClick={beginEdit}>
            <Pencil className="h-4 w-4" /> Edit
          </Button>
        )}
      </div>

      {error && (
        <div className="mb-4 rounded-md bg-destructive/10 p-3 text-sm text-destructive">
          {error}
        </div>
      )}

      {/* Sub-tabs — one per service group, so each form is clearly labelled. */}
      <div className="mb-5 flex items-center gap-1 overflow-x-auto border-b border-border/50">
        {groups.map((group) => {
          const isActive = group.key === activeKey;
          const incomplete = group.steps.some(
            (st) => (viewByKey.get(st.key)?.status ?? "PENDING") !== "COMPLETED",
          );
          return (
            <button
              key={group.key}
              onClick={() => setActiveGroup(group.key)}
              className={
                "relative -mb-px inline-flex items-center gap-1.5 whitespace-nowrap border-b-2 px-3 py-2 text-[13px] font-medium transition " +
                (isActive
                  ? "border-primary text-foreground"
                  : "border-transparent text-muted-foreground hover:text-foreground")
              }
            >
              {group.label}
              {incomplete && (
                <span
                  aria-label="Incomplete"
                  className="h-1.5 w-1.5 rounded-full bg-amber-500"
                />
              )}
            </button>
          );
        })}
      </div>

      {activeGroupDef && (
        <div className="space-y-3">
          {activeGroupDef.steps.map((step) => {
            const view = viewByKey.get(step.key);
            const status = (view?.status ?? "PENDING") as StepStatus;
            const answers = view?.answers ?? {};
            return (
              <div
                key={step.key}
                className="overflow-hidden rounded-2xl border border-border/60 bg-card/40"
              >
                <div className="flex items-center justify-between gap-3 border-b border-border/50 px-5 py-3.5">
                  <div className="min-w-0">
                    <h3 className="text-[14.5px] font-semibold tracking-tight">{step.title}</h3>
                    {step.description && (
                      <p className="mt-0.5 text-[12px] text-muted-foreground">{step.description}</p>
                    )}
                  </div>
                  {!editing && <StatusBadge status={status} />}
                </div>

                <div className="px-5 py-4">
                  {editing ? (
                    <StepFields
                      fields={step.fields}
                      answers={draft[step.key] ?? {}}
                      errors={{}}
                      onChange={(fieldKey, value) => updateField(step.key, fieldKey, value)}
                    />
                  ) : (
                    <dl className="grid gap-x-6 gap-y-3.5 sm:grid-cols-2">
                      {step.fields.map((field) => (
                        <div
                          key={field.key}
                          className={field.type === "textarea" ? "sm:col-span-2" : ""}
                        >
                          <dt className="text-[12px] font-medium text-muted-foreground">
                            {field.label}
                          </dt>
                          <dd className="mt-0.5 text-[13.5px]">
                            <ReadValue field={field} value={answers[field.key]} />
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
    </div>
  );
}
