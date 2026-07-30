"use client";

// Shared read-only rendering of an onboarding answer, by field type. Used by the
// project Forms tab (read mode) and by the "Previously answered" panel that
// resurfaces retired-but-answered fields on both the wizard and the Forms tab.

import { Archive, CheckCircle2, ExternalLink } from "lucide-react";
import type { FieldDef, RetiredAnsweredStep } from "@/lib/onboarding/catalog";

function isEmpty(v: unknown): boolean {
  return v === undefined || v === null || v === "" || (Array.isArray(v) && v.length === 0);
}

function looksLikeUrl(s: string): boolean {
  return /^https?:\/\//i.test(s.trim());
}

export function ReadOnlyAnswer({ field, value }: { field: FieldDef; value: unknown }) {
  if (field.type === "grant-access" || field.type === "boolean") {
    const yes = value === true;
    return yes ? (
      <span className="inline-flex items-center gap-1.5 font-medium text-emerald-600 dark:text-emerald-400">
        <CheckCircle2 className="h-3.5 w-3.5" />
        {field.type === "grant-access" ? "Access granted" : "Yes"}
      </span>
    ) : (
      <span className="text-muted-foreground/50">{field.type === "grant-access" ? "Not granted yet" : "No"}</span>
    );
  }

  if (isEmpty(value)) {
    return <span className="text-muted-foreground/40">Not provided</span>;
  }

  if (field.type === "multiselect" && Array.isArray(value)) {
    return (
      <span className="flex flex-wrap gap-1.5">
        {(value as string[]).map((v) => (
          <span key={v} className="rounded-md bg-muted px-1.5 py-0.5 text-[12px] text-foreground/80">
            {v}
          </span>
        ))}
      </span>
    );
  }

  const str = String(value);
  if ((field.type === "url" || field.type === "file") && looksLikeUrl(str)) {
    return (
      <a
        href={str}
        target="_blank"
        rel="noopener noreferrer"
        className="inline-flex items-center gap-1 break-all font-medium text-primary underline-offset-2 hover:underline"
      >
        {str}
        <ExternalLink className="h-3 w-3 shrink-0" />
      </a>
    );
  }

  return <span className="whitespace-pre-wrap break-words text-foreground/90">{str}</span>;
}

// A calm, archival panel for answers to questions the agency no longer collects.
// Renders nothing when there are none — the common case.
export function PreviouslyAnsweredSection({ steps }: { steps: RetiredAnsweredStep[] }) {
  if (!steps.length) return null;
  return (
    <section className="rounded-2xl border border-border/60 bg-muted/20 p-5">
      <div className="flex items-center gap-2">
        <span className="grid size-8 place-items-center rounded-lg bg-muted text-muted-foreground ring-1 ring-inset ring-border/60">
          <Archive className="h-4 w-4" />
        </span>
        <div>
          <h3 className="text-sm font-semibold tracking-tight text-foreground">Previously answered</h3>
          <p className="text-xs text-muted-foreground">No longer collected — your earlier answers are kept for reference.</p>
        </div>
      </div>

      <div className="mt-4 space-y-4">
        {steps.map((s) => (
          <div key={s.key}>
            <p className="mb-1.5 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground/80">{s.title}</p>
            <dl className="grid gap-x-6 gap-y-3 sm:grid-cols-2">
              {s.fields.map(({ field, value }) => (
                <div key={field.key} className="space-y-0.5">
                  <dt className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground/60">{field.label}</dt>
                  <dd className="text-[13px]">
                    <ReadOnlyAnswer field={field} value={value} />
                  </dd>
                </div>
              ))}
            </dl>
          </div>
        ))}
      </div>
    </section>
  );
}
