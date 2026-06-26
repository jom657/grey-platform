"use client";

import { CheckCircle2, Link2, ShieldCheck } from "lucide-react";
import type { FieldDef } from "@/lib/onboarding/catalog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

type AnswerValue = unknown;

interface StepFieldsProps {
  fields: FieldDef[];
  answers: Record<string, AnswerValue>;
  errors: Record<string, string>;
  onChange: (key: string, value: AnswerValue) => void;
  /** Lay the fields out in a responsive grid. 1 = single column (wizard
   *  default); 2/3 = multi-column (used by the wider Forms tab). Full-width
   *  field types (textarea, multiselect, grant-access) always span every
   *  column so long inputs aren't cramped. */
  columns?: 1 | 2 | 3;
  /** Link tokens that are actually shared (present on 2+ fields in the resolved
   *  forms). A field whose `link` is in here shows a "synced" hint. */
  sharedLinks?: Set<string>;
}

export function StepFields({ fields, answers, errors, onChange, columns = 1, sharedLinks }: StepFieldsProps) {
  const wrapClass =
    columns === 1
      ? "flex flex-col gap-6"
      : columns === 2
        ? "grid grid-cols-1 gap-x-6 gap-y-5 sm:grid-cols-2"
        : "grid grid-cols-1 gap-x-6 gap-y-5 sm:grid-cols-2 xl:grid-cols-3";
  const fullSpan = columns === 3 ? "sm:col-span-2 xl:col-span-3" : "sm:col-span-2";

  return (
    <div className={wrapClass}>
      {fields.map((field) => {
        const wide =
          field.type === "textarea" ||
          field.type === "multiselect" ||
          field.type === "grant-access";
        return (
          <div key={field.key} className={columns !== 1 && wide ? fullSpan : undefined}>
            <Field
              field={field}
              value={answers[field.key]}
              error={errors[field.key]}
              shared={!!field.link && !!sharedLinks?.has(field.link)}
              onChange={(v) => onChange(field.key, v)}
            />
          </div>
        );
      })}
    </div>
  );
}

function Field({
  field,
  value,
  error,
  shared,
  onChange,
}: {
  field: FieldDef;
  value: AnswerValue;
  error?: string;
  shared?: boolean;
  onChange: (v: AnswerValue) => void;
}) {
  const str = typeof value === "string" ? value : "";

  if (field.type === "grant-access") {
    const granted = value === true;
    return (
      <div className="rounded-xl border border-border/60 bg-card/40 p-4">
        <div className="flex items-start gap-3">
          <span className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-primary/12 ring-1 ring-inset ring-primary/25">
            <ShieldCheck className="h-4 w-4 text-primary" />
          </span>
          <div className="min-w-0 flex-1">
            <p className="text-sm font-semibold">{field.label}</p>
            {field.instructions && field.instructions.length > 0 && (
              <ol className="mt-2 list-decimal space-y-1 pl-4 text-[13px] text-muted-foreground">
                {field.instructions.map((line, i) => (
                  <li key={i}>{line}</li>
                ))}
              </ol>
            )}
            <label className="mt-3 flex cursor-pointer items-center gap-2.5 text-sm">
              <Switch checked={granted} onCheckedChange={(c) => onChange(c === true)} />
              <span className="font-medium">
                {granted ? (
                  <span className="inline-flex items-center gap-1.5 text-emerald-500">
                    <CheckCircle2 className="h-4 w-4" /> Access granted
                  </span>
                ) : (
                  "I've granted access"
                )}
              </span>
            </label>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-1.5">
      <Label className="flex items-center gap-1.5 text-[13px] font-medium">
        <span>
          {field.label}
          {field.required && <span className="ml-1 text-rose-500">*</span>}
        </span>
        {shared && (
          <span
            title="Shared with your other forms — change it here and it updates everywhere"
            className="inline-flex items-center gap-1 rounded-full bg-primary/10 px-1.5 py-0.5 text-[10px] font-medium text-primary ring-1 ring-inset ring-primary/20"
          >
            <Link2 className="h-2.5 w-2.5" />
            Synced
          </span>
        )}
      </Label>

      {field.type === "textarea" && (
        <Textarea
          value={str}
          placeholder={field.placeholder}
          rows={4}
          className="placeholder:italic placeholder:text-muted-foreground/50"
          onChange={(e) => onChange(e.target.value)}
        />
      )}

      {(field.type === "text" || field.type === "url" || field.type === "date") && (
        <Input
          type={field.type === "date" ? "date" : field.type === "url" ? "url" : "text"}
          value={str}
          placeholder={field.placeholder}
          className="placeholder:italic placeholder:text-muted-foreground/50"
          onChange={(e) => onChange(e.target.value)}
        />
      )}

      {field.type === "file" && (
        <Input
          type="url"
          value={str}
          placeholder={field.placeholder ?? "Paste a shareable link (Google Drive, Dropbox, …)"}
          className="placeholder:italic placeholder:text-muted-foreground/50"
          onChange={(e) => onChange(e.target.value)}
        />
      )}

      {field.type === "boolean" && (
        <label className="flex cursor-pointer items-center gap-2.5 text-sm">
          <Switch checked={value === true} onCheckedChange={(c) => onChange(c === true)} />
          <span className="text-muted-foreground">{value === true ? "Yes" : "No"}</span>
        </label>
      )}

      {field.type === "select" && (
        <Select value={str || undefined} onValueChange={(v) => onChange(v)}>
          <SelectTrigger className="w-full">
            <SelectValue placeholder="Select…" />
          </SelectTrigger>
          <SelectContent>
            {(field.options ?? []).map((opt) => (
              <SelectItem key={opt} value={opt}>
                {opt}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      )}

      {field.type === "multiselect" && (
        <div className="flex flex-wrap gap-2">
          {(field.options ?? []).map((opt) => {
            const selected = Array.isArray(value) && (value as string[]).includes(opt);
            return (
              <button
                key={opt}
                type="button"
                onClick={() => {
                  const arr = Array.isArray(value) ? [...(value as string[])] : [];
                  const next = selected ? arr.filter((x) => x !== opt) : [...arr, opt];
                  onChange(next);
                }}
                className={
                  "rounded-full px-3 py-1.5 text-[13px] ring-1 ring-inset transition " +
                  (selected
                    ? "bg-primary/15 text-primary ring-primary/30"
                    : "bg-muted/50 text-muted-foreground ring-border/60 hover:bg-muted")
                }
              >
                {opt}
              </button>
            );
          })}
        </div>
      )}

      {field.type === "file" && (
        <p className="text-xs text-muted-foreground">
          Prefer to upload directly? You can send files to your account manager anytime.
        </p>
      )}

      {field.help && field.type !== "file" && (
        <p className="text-xs text-muted-foreground">{field.help}</p>
      )}
      {error && <p className="text-xs text-rose-500">{error}</p>}
    </div>
  );
}
