"use client";

import { useMemo } from "react";
import type { BuilderData } from "@/actions/onboarding-builder-data";
import { builderDataToCatalog } from "@/lib/onboarding/assemble-catalog";
import { resolveStepGroups } from "@/lib/onboarding/catalog";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog";

const TYPE_LABEL: Record<string, string> = {
  text: "Short text",
  textarea: "Long text",
  url: "URL",
  select: "Dropdown",
  multiselect: "Multi-select",
  boolean: "Yes / no",
  date: "Date",
  file: "File",
  "grant-access": "Grant access",
};

export function PreviewDialog({
  data,
  offering,
  onClose,
}: {
  data: BuilderData;
  offering: { code: string; packageKey: string; label: string };
  onClose: () => void;
}) {
  const groups = useMemo(
    () => resolveStepGroups(builderDataToCatalog(data), [{ code: offering.code, packageKey: offering.packageKey }]),
    [data, offering],
  );

  const totalFields = groups.reduce((n, g) => n + g.steps.reduce((m, s) => m + s.fields.length, 0), 0);

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>Preview — “{offering.label}”</DialogTitle>
          <DialogDescription>
            Exactly what a client buying this offering is asked ({groups.length} section{groups.length === 1 ? "" : "s"} ·{" "}
            {totalFields} field{totalFields === 1 ? "" : "s"}). Shared forms de-duplicate across a client&apos;s services.
          </DialogDescription>
        </DialogHeader>

        {groups.length === 0 && (
          <p className="py-6 text-center text-sm text-muted-foreground">
            No questions resolve for this offering yet — attach a form in the Services tab.
          </p>
        )}

        <div className="space-y-5">
          {groups.map((g) => (
            <div key={g.key}>
              <p className="mb-2 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                {g.label}
              </p>
              <div className="space-y-3">
                {g.steps.map((step) => (
                  <div key={step.key} className="rounded-lg border border-border/60 bg-card/40 p-3">
                    <p className="text-sm font-medium">{step.title}</p>
                    {step.description && <p className="mt-0.5 text-xs text-muted-foreground">{step.description}</p>}
                    <ul className="mt-2 space-y-1.5">
                      {step.fields.map((f) => (
                        <li key={f.key} className="flex items-start justify-between gap-3 border-t border-border/40 pt-1.5 first:border-t-0 first:pt-0">
                          <div className="min-w-0">
                            <span className="text-[13px]">{f.label}</span>
                            {f.required && <span className="ml-1 text-[10px] text-destructive">required</span>}
                            {f.help && <p className="text-[11px] text-muted-foreground">{f.help}</p>}
                            {f.options && f.options.length > 0 && (
                              <p className="text-[11px] text-muted-foreground">Options: {f.options.join(", ")}</p>
                            )}
                          </div>
                          <span className="shrink-0 rounded bg-muted px-1.5 py-0.5 text-[9.5px] uppercase tracking-wide text-muted-foreground">
                            {TYPE_LABEL[f.type] ?? f.type}
                          </span>
                        </li>
                      ))}
                    </ul>
                  </div>
                ))}
              </div>
            </div>
          ))}
        </div>
      </DialogContent>
    </Dialog>
  );
}
