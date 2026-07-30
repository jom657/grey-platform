"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { ChevronUp, ChevronDown, Pencil, Trash2, Plus, X } from "lucide-react";
import type { BuilderData, BuilderForm, BuilderQuestion } from "@/actions/onboarding-builder-data";
import {
  createForm,
  updateForm,
  retireForm,
  reorderForms,
  createQuestion,
  updateQuestion,
  retireQuestion,
  reorderQuestions,
  type QuestionInput,
} from "@/actions/onboarding-builder";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "@/components/ui/dialog";

const fieldCls =
  "w-full rounded-md border border-border bg-background px-3 py-1.5 text-sm outline-none focus:ring-2 focus:ring-primary/30";

const TYPES: { value: QuestionInput["type"]; label: string }[] = [
  { value: "text", label: "Short text" },
  { value: "textarea", label: "Long text" },
  { value: "select", label: "Dropdown (one)" },
  { value: "multiselect", label: "Multi-select" },
  { value: "boolean", label: "Yes / no" },
  { value: "url", label: "URL" },
  { value: "date", label: "Date" },
  { value: "file", label: "File upload" },
  { value: "grantAccess", label: "Grant access" },
];

function moved(ids: string[], id: string, dir: -1 | 1): string[] | null {
  const i = ids.indexOf(id);
  const j = i + dir;
  if (i < 0 || j < 0 || j >= ids.length) return null;
  const next = [...ids];
  [next[i], next[j]] = [next[j], next[i]];
  return next;
}

export function FormsTab({ data }: { data: BuilderData }) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [formDialog, setFormDialog] = useState<{ mode: "new" } | { mode: "edit"; form: BuilderForm } | null>(null);
  const [qDialog, setQDialog] = useState<
    { sectionId: string; mode: "new" } | { sectionId: string; mode: "edit"; question: BuilderQuestion } | null
  >(null);

  const run = (fn: () => Promise<{ ok: boolean; error?: string }>) =>
    startTransition(async () => {
      const res = await fn();
      if (res.ok) router.refresh();
      else alert(res.error || "Something went wrong");
    });

  const formIds = data.forms.map((f) => f.id);

  return (
    <div className="space-y-4">
      <div className="flex justify-end">
        <Button size="sm" onClick={() => setFormDialog({ mode: "new" })}>
          <Plus className="mr-1 h-4 w-4" /> Add form
        </Button>
      </div>

      {data.forms.length === 0 && (
        <p className="rounded-lg border border-dashed border-border/70 p-8 text-center text-sm text-muted-foreground">
          No forms yet. A form is a reusable block of questions you attach to services.
        </p>
      )}

      {data.forms.map((f) => {
        const qIds = f.questions.map((q) => q.id);
        return (
          <div key={f.id} className="rounded-xl border border-border/70 bg-card/40 p-4">
            <div className="flex items-start justify-between gap-3">
              <div>
                <div className="flex items-center gap-2">
                  <h3 className="text-sm font-semibold">{f.title}</h3>
                  {f.alwaysInclude && (
                    <span className="rounded-full bg-primary/12 px-1.5 py-0.5 text-[9.5px] font-medium text-primary ring-1 ring-inset ring-primary/25">
                      Common — all clients
                    </span>
                  )}
                  <span className="text-[11px] text-muted-foreground">{f.key}</span>
                </div>
                {f.description && <p className="mt-0.5 text-xs text-muted-foreground">{f.description}</p>}
              </div>
              <div className="flex shrink-0 items-center gap-1">
                <IconBtn title="Move up" disabled={isPending} onClick={() => { const o = moved(formIds, f.id, -1); if (o) run(() => reorderForms(o)); }}>
                  <ChevronUp className="h-4 w-4" />
                </IconBtn>
                <IconBtn title="Move down" disabled={isPending} onClick={() => { const o = moved(formIds, f.id, 1); if (o) run(() => reorderForms(o)); }}>
                  <ChevronDown className="h-4 w-4" />
                </IconBtn>
                <IconBtn title="Edit" disabled={isPending} onClick={() => setFormDialog({ mode: "edit", form: f })}>
                  <Pencil className="h-4 w-4" />
                </IconBtn>
                <IconBtn title="Retire" disabled={isPending} onClick={() => { if (confirm(`Retire form "${f.title}"? Answered fields stay visible to clients who filled them.`)) run(() => retireForm(f.id)); }}>
                  <Trash2 className="h-4 w-4 text-destructive" />
                </IconBtn>
              </div>
            </div>

            <div className="mt-3 space-y-1.5">
              {f.questions.map((q) => (
                <div key={q.id} className="flex items-center justify-between gap-3 rounded-lg border border-border/50 bg-background/50 px-3 py-2">
                  <div className="min-w-0">
                    <span className="text-[13px] font-medium">{q.label}</span>
                    <span className="ml-2 rounded bg-muted px-1.5 py-0.5 text-[9.5px] uppercase tracking-wide text-muted-foreground">
                      {TYPES.find((t) => t.value === q.type)?.label ?? q.type}
                    </span>
                    {q.required && <span className="ml-1 text-[10px] text-destructive">required</span>}
                  </div>
                  <div className="flex shrink-0 items-center gap-1">
                    <IconBtn title="Move up" disabled={isPending} onClick={() => { const o = moved(qIds, q.id, -1); if (o) run(() => reorderQuestions(f.id, o)); }}>
                      <ChevronUp className="h-4 w-4" />
                    </IconBtn>
                    <IconBtn title="Move down" disabled={isPending} onClick={() => { const o = moved(qIds, q.id, 1); if (o) run(() => reorderQuestions(f.id, o)); }}>
                      <ChevronDown className="h-4 w-4" />
                    </IconBtn>
                    <IconBtn title="Edit" disabled={isPending} onClick={() => setQDialog({ sectionId: f.id, mode: "edit", question: q })}>
                      <Pencil className="h-4 w-4" />
                    </IconBtn>
                    <IconBtn title="Retire" disabled={isPending} onClick={() => { if (confirm(`Retire question "${q.label}"?`)) run(() => retireQuestion(q.id)); }}>
                      <Trash2 className="h-4 w-4 text-destructive" />
                    </IconBtn>
                  </div>
                </div>
              ))}
              <Button variant="ghost" size="sm" className="mt-1 h-7 text-xs" disabled={isPending} onClick={() => setQDialog({ sectionId: f.id, mode: "new" })}>
                <Plus className="mr-1 h-3.5 w-3.5" /> Add question
              </Button>
            </div>
          </div>
        );
      })}

      {formDialog && (
        <FormDialog
          initial={formDialog.mode === "edit" ? formDialog.form : null}
          onClose={() => setFormDialog(null)}
          onSubmit={(vals) =>
            run(() => (formDialog.mode === "edit" ? updateForm(formDialog.form.id, vals) : createForm(vals)))
          }
        />
      )}
      {qDialog && (
        <QuestionDialog
          initial={qDialog.mode === "edit" ? qDialog.question : null}
          onClose={() => setQDialog(null)}
          onSubmit={(vals) =>
            run(() =>
              qDialog.mode === "edit" ? updateQuestion(qDialog.question.id, vals) : createQuestion(qDialog.sectionId, vals),
            )
          }
        />
      )}
    </div>
  );
}

function IconBtn({ children, ...rest }: React.ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button
      type="button"
      className="rounded-md p-1.5 text-muted-foreground transition-colors hover:bg-muted/60 hover:text-foreground disabled:opacity-40"
      {...rest}
    >
      {children}
    </button>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="space-y-1">
      <label className="text-xs font-medium text-muted-foreground">{label}</label>
      {children}
    </div>
  );
}

// A simple add/remove list-of-strings editor (for select options + grant-access steps).
function StringList({ values, onChange, placeholder }: { values: string[]; onChange: (v: string[]) => void; placeholder: string }) {
  return (
    <div className="space-y-1.5">
      {values.map((v, i) => (
        <div key={i} className="flex items-center gap-1.5">
          <Input value={v} placeholder={placeholder} onChange={(e) => onChange(values.map((x, j) => (j === i ? e.target.value : x)))} />
          <button type="button" className="rounded p-1 text-muted-foreground hover:text-destructive" onClick={() => onChange(values.filter((_, j) => j !== i))}>
            <X className="h-4 w-4" />
          </button>
        </div>
      ))}
      <Button type="button" variant="ghost" size="sm" className="h-7 text-xs" onClick={() => onChange([...values, ""])}>
        <Plus className="mr-1 h-3.5 w-3.5" /> Add
      </Button>
    </div>
  );
}

function FormDialog({
  initial,
  onClose,
  onSubmit,
}: {
  initial: BuilderForm | null;
  onClose: () => void;
  onSubmit: (vals: { title: string; description: string | null; alwaysInclude: boolean }) => void;
}) {
  const [title, setTitle] = useState(initial?.title ?? "");
  const [description, setDescription] = useState(initial?.description ?? "");
  const [alwaysInclude, setAlwaysInclude] = useState(initial?.alwaysInclude ?? false);

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{initial ? "Edit form" : "New form"}</DialogTitle>
          <DialogDescription>A reusable block of questions. Attach it to services in the Services tab.</DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <Field label="Title">
            <Input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="e.g. Business profile" />
          </Field>
          <Field label="Description (optional)">
            <Input value={description} onChange={(e) => setDescription(e.target.value)} placeholder="Shown under the form title" />
          </Field>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={alwaysInclude} onChange={(e) => setAlwaysInclude(e.target.checked)} />
            Common — shown to every client (regardless of services)
          </label>
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
          <Button disabled={!title.trim()} onClick={() => { onSubmit({ title: title.trim(), description: description.trim() || null, alwaysInclude }); onClose(); }}>
            {initial ? "Save" : "Create"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function QuestionDialog({
  initial,
  onClose,
  onSubmit,
}: {
  initial: BuilderQuestion | null;
  onClose: () => void;
  onSubmit: (vals: QuestionInput) => void;
}) {
  const [label, setLabel] = useState(initial?.label ?? "");
  const [type, setType] = useState<QuestionInput["type"]>((initial?.type as QuestionInput["type"]) ?? "text");
  const [help, setHelp] = useState(initial?.help ?? "");
  const [placeholder, setPlaceholder] = useState(initial?.placeholder ?? "");
  const [required, setRequired] = useState(initial?.required ?? false);
  const [options, setOptions] = useState<string[]>(initial?.options ?? []);
  const [grantTo, setGrantTo] = useState(initial?.grantTo ?? "");
  const [instructions, setInstructions] = useState<string[]>(initial?.instructions ?? []);
  const [advanced, setAdvanced] = useState(false);
  const [link, setLink] = useState(initial?.link ?? "");
  const [frontPageKey, setFrontPageKey] = useState(initial?.frontPageKey ?? "");

  const isOptions = type === "select" || type === "multiselect";
  const isGrant = type === "grantAccess";

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{initial ? "Edit question" : "New question"}</DialogTitle>
          <DialogDescription>The key is generated from the label and never changes, so answers stay safe when you rename.</DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <Field label="Label / question">
            <Input value={label} onChange={(e) => setLabel(e.target.value)} placeholder="e.g. What's your Google Business Profile URL?" />
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Type">
              <select className={fieldCls} value={type} onChange={(e) => setType(e.target.value as QuestionInput["type"])}>
                {TYPES.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}
              </select>
            </Field>
            <label className="mt-6 flex items-center gap-2 text-sm">
              <input type="checkbox" checked={required} onChange={(e) => setRequired(e.target.checked)} /> Required
            </label>
          </div>
          <Field label="Help text (optional)">
            <Input value={help} onChange={(e) => setHelp(e.target.value)} placeholder="Guidance shown under the field" />
          </Field>
          {!isGrant && (
            <Field label="Placeholder (optional)">
              <Input value={placeholder} onChange={(e) => setPlaceholder(e.target.value)} />
            </Field>
          )}
          {isOptions && (
            <Field label="Options">
              <StringList values={options} onChange={setOptions} placeholder="Option label" />
            </Field>
          )}
          {isGrant && (
            <>
              <Field label="Grant access to (email/account)">
                <Input value={grantTo} onChange={(e) => setGrantTo(e.target.value)} placeholder="access@youragency.com" />
              </Field>
              <Field label="Steps the client follows">
                <StringList values={instructions} onChange={setInstructions} placeholder="e.g. Open Search Console → Settings → Users" />
              </Field>
            </>
          )}

          <button type="button" className="text-xs font-medium text-muted-foreground underline-offset-2 hover:underline" onClick={() => setAdvanced((a) => !a)}>
            {advanced ? "Hide" : "Show"} advanced
          </button>
          {advanced && (
            <div className="space-y-3 rounded-lg border border-border/50 p-3">
              <Field label="Link token (syncs identical fields across forms)">
                <Input value={link} onChange={(e) => setLink(e.target.value)} placeholder="e.g. gbpUrl" />
              </Field>
              <Field label="Front-page key (projects the answer into the project overview)">
                <Input value={frontPageKey} onChange={(e) => setFrontPageKey(e.target.value)} placeholder="e.g. website" />
              </Field>
            </div>
          )}
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
          <Button
            disabled={!label.trim()}
            onClick={() => {
              onSubmit({
                label: label.trim(),
                type,
                help: help.trim() || null,
                placeholder: placeholder.trim() || null,
                required,
                options: isOptions ? options.filter((o) => o.trim()) : [],
                link: link.trim() || null,
                frontPageKey: frontPageKey.trim() || null,
                instructions: isGrant ? instructions.filter((i) => i.trim()) : [],
                grantTo: isGrant ? grantTo.trim() || null : null,
              });
              onClose();
            }}
          >
            {initial ? "Save" : "Create"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
