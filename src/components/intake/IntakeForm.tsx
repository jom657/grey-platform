"use client";

import { useState, useTransition } from "react";
import { CheckCircle2, Loader2 } from "lucide-react";
import type { BasicFormField } from "@/lib/intake/basic-form-shared";
import { submitErrorMessage } from "@/lib/intake/error-text";
import { StepFields } from "@/components/onboarding/StepFields";
import { Button } from "@/components/ui/button";
import { submitIntake } from "@/actions/intake";

export function IntakeForm({
  token,
  brandName,
  intro,
  fields,
}: {
  token: string;
  brandName: string;
  intro: string | null;
  fields: BasicFormField[];
}) {
  const [answers, setAnswers] = useState<Record<string, unknown>>({});
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [honeypot, setHoneypot] = useState("");
  const [message, setMessage] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const [pending, startTransition] = useTransition();

  function submit() {
    setMessage(null);
    startTransition(async () => {
      const r = await submitIntake(token, { answers, website2: honeypot });
      if (r.ok) {
        setDone(true);
        window.scrollTo({ top: 0 });
        return;
      }
      if ("fieldErrors" in r) {
        setErrors(r.fieldErrors);
        setMessage(submitErrorMessage(r.fieldErrors, fields.map((f) => f.key)));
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
        <h1 className="text-2xl font-bold tracking-tight text-foreground">Let&apos;s get you started</h1>
        {intro && <p className="mt-1 text-sm text-muted-foreground">{intro}</p>}
      </div>

      <div className="rounded-2xl border border-border/60 bg-card p-5">
        <StepFields
          fields={fields}
          answers={answers}
          errors={errors}
          columns={2}
          onChange={(key, value) => {
            setAnswers((a) => ({ ...a, [key]: value }));
            if (errors[key]) setErrors((e) => ({ ...e, [key]: "" }));
          }}
        />
      </div>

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
