"use client";

import { useState, useTransition } from "react";
import { CheckCircle2, KeyRound, Loader2 } from "lucide-react";
import type { AccessStep } from "@/lib/intake/access-steps";
import type { StepDef } from "@/lib/onboarding/catalog";
import { StepFields } from "@/components/onboarding/StepFields";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { loadIntakeForm, submitIntake } from "@/actions/intake";

type Group = { key: string; label: string; steps: StepDef[] };
type Offering = { code: string; packageKey: string; label: string };

export function IntakeForm({
  token,
  brandName,
  offerings,
  initialGroups,
  accessSteps = [],
}: {
  token: string;
  brandName: string;
  offerings: Offering[];
  initialGroups: Group[];
  /** How to give the platform's access address access (empty: PLATFORM_ACCESS_EMAIL unset, hidden). */
  accessSteps?: AccessStep[];
}) {
  const [picked, setPicked] = useState<string[]>([]);
  const [groups, setGroups] = useState(initialGroups);
  const [answers, setAnswers] = useState<Record<string, unknown>>({});
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [honeypot, setHoneypot] = useState("");
  const [message, setMessage] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const [pending, startTransition] = useTransition();

  function toggle(id: string, on: boolean) {
    const next = on ? [...picked, id] : picked.filter((p) => p !== id);
    setPicked(next);
    startTransition(async () => {
      const r = await loadIntakeForm(token, next);
      if (r.ok) setGroups(r.groups);
    });
  }

  function submit() {
    setMessage(null);
    startTransition(async () => {
      const r = await submitIntake(token, { offerings: picked, answers, website2: honeypot });
      if (r.ok) {
        setDone(true);
        window.scrollTo({ top: 0 });
        return;
      }
      if ("fieldErrors" in r) {
        setErrors(r.fieldErrors);
        setMessage("Please fill in the highlighted fields.");
      } else if (r.error === "rate_limited") {
        setMessage("Too many submissions from here. Please try again later.");
      } else {
        setMessage("This link is no longer active.");
      }
    });
  }

  if (done) {
    return (
      <div className="flex flex-col items-center rounded-2xl border border-border/60 bg-card px-6 py-16 text-center">
        <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-emerald-500/12 text-emerald-600 ring-1 ring-inset ring-emerald-500/25 dark:text-emerald-400">
          <CheckCircle2 className="h-5 w-5" />
        </div>
        <h1 className="mt-4 text-2xl font-bold tracking-tight text-foreground">Thanks, we&apos;ve got everything we need to get started.</h1>
        <p className="mt-2 text-sm text-muted-foreground">{brandName} will be in touch soon.</p>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-foreground">Tell us about the business</h1>
        <p className="mt-1 text-sm text-muted-foreground">It takes a few minutes. Fill in what you can; you can add the rest later.</p>
      </div>

      {offerings.length > 0 && (
        <div className="rounded-2xl border border-border/60 bg-card p-5">
          <p className="font-semibold text-foreground">Which services is this for?</p>
          <div className="mt-3 flex flex-col gap-2.5">
            {offerings.map((o) => {
              const id = `${o.code}:${o.packageKey}`;
              return (
                <label key={id} className="flex cursor-pointer items-center gap-2.5 text-sm text-foreground">
                  <Checkbox checked={picked.includes(id)} onCheckedChange={(c) => toggle(id, c === true)} />
                  {o.label}
                </label>
              );
            })}
          </div>
        </div>
      )}

      {groups.map((g) =>
        g.steps.map((step) => (
          <div key={`${g.key}:${step.key}`} className="rounded-2xl border border-border/60 bg-card p-5">
            <p className="font-semibold text-foreground">{step.title}</p>
            {step.description && <p className="mt-0.5 text-sm text-muted-foreground">{step.description}</p>}
            <div className="mt-4">
              <StepFields
                fields={step.fields}
                answers={answers}
                errors={errors}
                columns={2}
                onChange={(key, value) => {
                  setAnswers((a) => ({ ...a, [key]: value }));
                  if (errors[key]) setErrors((e) => ({ ...e, [key]: "" }));
                }}
              />
            </div>
          </div>
        ))
      )}

      {accessSteps.length > 0 && (
        <div className="rounded-2xl border border-border/60 bg-card p-5">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-primary/12 text-primary ring-1 ring-inset ring-primary/25">
              <KeyRound className="h-4 w-4" />
            </div>
            <div>
              <p className="font-semibold text-foreground">Give us access to your Google accounts</p>
              <p className="text-sm text-muted-foreground">Read access lets us track and manage results. No passwords needed.</p>
            </div>
          </div>
          <div className="mt-4 grid gap-3 sm:grid-cols-2">
            {accessSteps.map((a) => (
              <div key={a.key} className="rounded-xl border border-border/60 bg-muted/40 p-4">
                <p className="text-sm font-semibold text-foreground">{a.title}</p>
                <ol className="mt-2 list-decimal space-y-1 pl-4 text-sm text-muted-foreground">
                  {a.steps.map((line) => (
                    <li key={line}>{line}</li>
                  ))}
                </ol>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Honeypot: hidden from people, filled by bots. */}
      <div aria-hidden className="absolute -left-[10000px] h-px w-px overflow-hidden">
        <label>
          Website 2
          <input tabIndex={-1} autoComplete="off" value={honeypot} onChange={(e) => setHoneypot(e.target.value)} name="website2" />
        </label>
      </div>

      {message && <p className="text-sm text-rose-600 dark:text-rose-400">{message}</p>}
      <div className="flex justify-end">
        <Button onClick={submit} disabled={pending}>
          {pending && <Loader2 className="h-4 w-4 animate-spin" />}
          Send
        </Button>
      </div>
    </div>
  );
}
