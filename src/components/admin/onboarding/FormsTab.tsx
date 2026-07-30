"use client";

import { useState } from "react";
import { ChevronUp, ChevronDown, Pencil, Trash2, Plus, FileText, Link2, AlertTriangle } from "lucide-react";
import type { BuilderData, BuilderForm, BuilderQuestion, BuilderGroup } from "@/actions/onboarding-builder-data";
import { DeleteImpactDialog } from "./DeleteImpactDialog";
import { IconButton, Pill, Field, StringList, fieldCls, moved, useBuilderRun } from "./_shared";
import {
  createForm,
  updateForm,
  getFormImpact,
  deleteForm,
  reorderForms,
  createQuestion,
  updateQuestion,
  getQuestionImpact,
  deleteQuestion,
  reorderQuestions,
  setFormOfferings,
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

type UsedBy = { offeringId: string; label: string; groupLabel: string };

export function FormsTab({ data }: { data: BuilderData }) {
  const { isPending, run } = useBuilderRun();
  const [formDialog, setFormDialog] = useState<{ mode: "new" } | { mode: "edit"; form: BuilderForm } | null>(null);
  const [qDialog, setQDialog] = useState<
    { sectionId: string; mode: "new" } | { sectionId: string; mode: "edit"; question: BuilderQuestion } | null
  >(null);
  const [attach, setAttach] = useState<BuilderForm | null>(null);
  const [del, setDel] = useState<{ kind: "form" | "question"; id: string } | null>(null);

  // Reverse map: which services reference each form. Powers the "Used by" line
  // so a form is never a dead end you can't trace back to a service.
  const usedBy = new Map<string, UsedBy[]>();
  for (const g of data.groups) {
    for (const o of g.offerings) {
      for (const sid of o.sectionIds) {
        const arr = usedBy.get(sid) ?? [];
        arr.push({ offeringId: o.id, label: o.label, groupLabel: g.label });
        usedBy.set(sid, arr);
      }
    }
  }

  const formIds = data.forms.map((f) => f.id);

  return (
    <div className="space-y-4">
      <div className="flex items-end justify-between gap-3">
        <p className="text-sm text-muted-foreground">
          A form is a reusable block of questions. Build it once here, then attach it to any service — or mark it common to reach every client.
        </p>
        <Button size="sm" className="shrink-0" onClick={() => setFormDialog({ mode: "new" })}>
          <Plus className="mr-1 h-4 w-4" /> Add form
        </Button>
      </div>

      {data.forms.length === 0 && (
        <div className="flex flex-col items-center gap-2 rounded-2xl border border-dashed border-border/70 bg-muted/20 px-6 py-12 text-center">
          <div className="grid size-11 place-items-center rounded-xl bg-primary/10 text-primary ring-1 ring-inset ring-primary/20">
            <FileText className="h-5 w-5" />
          </div>
          <h3 className="mt-1 text-sm font-semibold text-foreground">No forms yet</h3>
          <p className="max-w-sm text-xs text-muted-foreground">Create a form, add questions to it, then attach it to the services that should ask them.</p>
          <Button size="sm" className="mt-2" onClick={() => setFormDialog({ mode: "new" })}>
            <Plus className="mr-1 h-4 w-4" /> Add your first form
          </Button>
        </div>
      )}

      <div className="space-y-3">
        {data.forms.map((f) => {
          const qIds = f.questions.map((q) => q.id);
          const uses = usedBy.get(f.id) ?? [];
          return (
            <section key={f.id} className="overflow-hidden rounded-2xl border border-border/60 bg-card/50 shadow-xs">
              {/* Form header */}
              <header className="flex items-start justify-between gap-3 border-b border-border/50 bg-muted/20 px-4 py-3">
                <div className="min-w-0 space-y-1.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="text-sm font-semibold tracking-tight text-foreground">{f.title}</h3>
                    {f.alwaysInclude && <Pill tone="emerald">Common · all clients</Pill>}
                    <Pill tone="mono">{f.key}</Pill>
                  </div>
                  {f.description && <p className="text-xs text-muted-foreground">{f.description}</p>}
                  <UsageLine form={f} uses={uses} onManage={() => setAttach(f)} disabled={isPending} />
                </div>
                <div className="flex shrink-0 items-center gap-0.5 opacity-70 transition-opacity focus-within:opacity-100 hover:opacity-100">
                  <IconButton label="Move up" disabled={isPending || f.id === formIds[0]} onClick={() => { const o = moved(formIds, f.id, -1); if (o) run(() => reorderForms(o)); }}>
                    <ChevronUp className="h-4 w-4" />
                  </IconButton>
                  <IconButton label="Move down" disabled={isPending || f.id === formIds[formIds.length - 1]} onClick={() => { const o = moved(formIds, f.id, 1); if (o) run(() => reorderForms(o)); }}>
                    <ChevronDown className="h-4 w-4" />
                  </IconButton>
                  <IconButton label="Edit form" disabled={isPending} onClick={() => setFormDialog({ mode: "edit", form: f })}>
                    <Pencil className="h-4 w-4" />
                  </IconButton>
                  <IconButton label="Delete form" tone="danger" disabled={isPending} onClick={() => setDel({ kind: "form", id: f.id })}>
                    <Trash2 className="h-4 w-4" />
                  </IconButton>
                </div>
              </header>

              {/* Questions */}
              <div className="divide-y divide-border/40">
                {f.questions.length === 0 && (
                  <p className="px-4 py-4 text-xs text-muted-foreground">No questions yet — add the first one below.</p>
                )}
                {f.questions.map((q) => (
                  <div key={q.id} className="group/row flex items-center justify-between gap-3 px-4 py-2.5 transition-colors hover:bg-muted/25">
                    <div className="flex min-w-0 items-center gap-2">
                      <span className="truncate text-[13px] font-medium text-foreground">{q.label}</span>
                      <Pill tone="neutral">{TYPES.find((t) => t.value === q.type)?.label ?? q.type}</Pill>
                      {q.required && <Pill tone="amber">Required</Pill>}
                    </div>
                    <div className="flex shrink-0 items-center gap-0.5 opacity-0 transition-opacity focus-within:opacity-100 group-hover/row:opacity-100">
                      <IconButton label="Move up" disabled={isPending || q.id === qIds[0]} onClick={() => { const o = moved(qIds, q.id, -1); if (o) run(() => reorderQuestions(f.id, o)); }}>
                        <ChevronUp className="h-4 w-4" />
                      </IconButton>
                      <IconButton label="Move down" disabled={isPending || q.id === qIds[qIds.length - 1]} onClick={() => { const o = moved(qIds, q.id, 1); if (o) run(() => reorderQuestions(f.id, o)); }}>
                        <ChevronDown className="h-4 w-4" />
                      </IconButton>
                      <IconButton label="Edit question" disabled={isPending} onClick={() => setQDialog({ sectionId: f.id, mode: "edit", question: q })}>
                        <Pencil className="h-4 w-4" />
                      </IconButton>
                      <IconButton label="Delete question" tone="danger" disabled={isPending} onClick={() => setDel({ kind: "question", id: q.id })}>
                        <Trash2 className="h-4 w-4" />
                      </IconButton>
                    </div>
                  </div>
                ))}
              </div>

              <div className="border-t border-border/40 px-2 py-1.5">
                <Button variant="ghost" size="sm" className="h-7 text-xs text-muted-foreground hover:text-foreground" disabled={isPending} onClick={() => setQDialog({ sectionId: f.id, mode: "new" })}>
                  <Plus className="mr-1 h-3.5 w-3.5" /> Add question
                </Button>
              </div>
            </section>
          );
        })}
      </div>

      {formDialog && (
        <FormDialog
          initial={formDialog.mode === "edit" ? formDialog.form : null}
          onClose={() => setFormDialog(null)}
          onSubmit={(vals) => run(() => (formDialog.mode === "edit" ? updateForm(formDialog.form.id, vals) : createForm(vals)))}
        />
      )}
      {qDialog && (
        <QuestionDialog
          initial={qDialog.mode === "edit" ? qDialog.question : null}
          onClose={() => setQDialog(null)}
          onSubmit={(vals) =>
            run(() => (qDialog.mode === "edit" ? updateQuestion(qDialog.question.id, vals) : createQuestion(qDialog.sectionId, vals)))
          }
        />
      )}
      {attach && (
        <FormServicesDialog
          form={attach}
          groups={data.groups}
          initialOfferingIds={(usedBy.get(attach.id) ?? []).map((u) => u.offeringId)}
          onClose={() => setAttach(null)}
          onSubmit={(offeringIds) => run(() => setFormOfferings(attach.id, offeringIds))}
        />
      )}
      {del && (
        <DeleteImpactDialog
          kind={del.kind}
          entityId={del.id}
          loadImpact={() => (del.kind === "form" ? getFormImpact(del.id) : getQuestionImpact(del.id))}
          onConfirm={() => run(() => (del.kind === "form" ? deleteForm(del.id) : deleteQuestion(del.id)))}
          onClose={() => setDel(null)}
        />
      )}
    </div>
  );
}

// "Used by" line under each form title — the trace back to services.
function UsageLine({ form, uses, onManage, disabled }: { form: BuilderForm; uses: UsedBy[]; onManage: () => void; disabled: boolean }) {
  if (form.alwaysInclude) {
    return (
      <p className="flex items-center gap-1.5 text-[11px] font-medium text-emerald-600 dark:text-emerald-400">
        <span className="grid size-4 place-items-center rounded-full bg-emerald-500/15 text-[9px]">✓</span>
        Shown to every client automatically
      </p>
    );
  }
  if (uses.length === 0) {
    return (
      <button
        type="button"
        disabled={disabled}
        onClick={onManage}
        className="group/attach inline-flex items-center gap-1.5 rounded-md text-[11px] font-medium text-amber-600 transition-colors hover:text-amber-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500/40 disabled:opacity-50 dark:text-amber-400 dark:hover:text-amber-300"
      >
        <AlertTriangle className="h-3.5 w-3.5" />
        Not attached to any service — <span className="underline underline-offset-2 group-hover/attach:no-underline">attach it now</span>
      </button>
    );
  }
  const shown = uses.slice(0, 4);
  const extra = uses.length - shown.length;
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <span className="text-[11px] text-muted-foreground/70">Used by</span>
      {shown.map((u) => (
        <Pill key={u.offeringId} tone="primary" title={`${u.groupLabel} → ${u.label}`}>{u.label}</Pill>
      ))}
      {extra > 0 && <Pill tone="neutral">+{extra} more</Pill>}
      <button
        type="button"
        disabled={disabled}
        onClick={onManage}
        className="inline-flex items-center gap-1 rounded-md px-1 text-[11px] font-medium text-primary transition-colors hover:text-primary/80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40 disabled:opacity-50"
      >
        <Link2 className="h-3 w-3" /> Manage
      </button>
    </div>
  );
}

// ── Dialogs ─────────────────────────────────────────────────────────────────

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
          <DialogDescription>A reusable block of questions. Attach it to services from this tab once it&apos;s built.</DialogDescription>
        </DialogHeader>
        <div className="space-y-4 py-1">
          <Field label="Title">
            <Input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="e.g. Business profile" autoFocus />
          </Field>
          <Field label="Description" hint="optional">
            <Input value={description} onChange={(e) => setDescription(e.target.value)} placeholder="Shown under the form title" />
          </Field>
          <label className="flex items-start gap-2.5 rounded-lg border border-border/60 bg-muted/20 px-3 py-2.5 text-sm">
            <input type="checkbox" className="mt-0.5 size-4 accent-primary" checked={alwaysInclude} onChange={(e) => setAlwaysInclude(e.target.checked)} />
            <span>
              <span className="font-medium">Common — shown to every client</span>
              <span className="block text-xs text-muted-foreground">Included for all clients regardless of the services they buy. No need to attach it.</span>
            </span>
          </label>
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
          <Button disabled={!title.trim()} onClick={() => { onSubmit({ title: title.trim(), description: description.trim() || null, alwaysInclude }); onClose(); }}>
            {initial ? "Save changes" : "Create form"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// Attach a single form to a set of services (the inverse of the Services-tab flow).
function FormServicesDialog({
  form,
  groups,
  initialOfferingIds,
  onClose,
  onSubmit,
}: {
  form: BuilderForm;
  groups: BuilderGroup[];
  initialOfferingIds: string[];
  onClose: () => void;
  onSubmit: (offeringIds: string[]) => void;
}) {
  const [checked, setChecked] = useState<string[]>(initialOfferingIds);
  const toggle = (id: string) => setChecked((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  const hasOfferings = groups.some((g) => g.offerings.length > 0);

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Attach “{form.title}”</DialogTitle>
          <DialogDescription>Pick the services that should ask this form. A client buying any of them fills it out once.</DialogDescription>
        </DialogHeader>
        {form.alwaysInclude && (
          <p className="rounded-lg border border-emerald-500/25 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-700 dark:text-emerald-300">
            This form is marked <b>common</b>, so every client already sees it. Attaching to specific services is optional.
          </p>
        )}
        <div className="max-h-[52vh] space-y-3 overflow-y-auto py-1">
          {!hasOfferings && (
            <p className="rounded-lg border border-dashed border-border/60 py-6 text-center text-sm text-muted-foreground">
              No services exist yet — add some in the Services tab first.
            </p>
          )}
          {groups.map((g) =>
            g.offerings.length === 0 ? null : (
              <div key={g.id}>
                <p className="px-1 pb-1 text-[10.5px] font-semibold uppercase tracking-wide text-muted-foreground">{g.label}</p>
                <div className="space-y-1">
                  {g.offerings.map((o) => (
                    <label key={o.id} className="flex cursor-pointer items-center gap-2.5 rounded-lg border border-transparent px-2.5 py-2 text-sm transition-colors hover:border-border/60 hover:bg-muted/40 has-[:checked]:border-primary/40 has-[:checked]:bg-primary/5">
                      <input type="checkbox" className="size-4 accent-primary" checked={checked.includes(o.id)} onChange={() => toggle(o.id)} />
                      <span className="flex-1 truncate">{o.label}</span>
                      <span className="text-[10.5px] tabular-nums text-muted-foreground">{o.sectionIds.length} form{o.sectionIds.length === 1 ? "" : "s"}</span>
                    </label>
                  ))}
                </div>
              </div>
            ),
          )}
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
          <Button onClick={() => { onSubmit(checked); onClose(); }}>Save</Button>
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
        <div className="space-y-4 py-1">
          <Field label="Label / question">
            <Input value={label} onChange={(e) => setLabel(e.target.value)} placeholder="e.g. What's your Google Business Profile URL?" autoFocus />
          </Field>
          <div className="grid grid-cols-[1fr_auto] items-end gap-3">
            <Field label="Type">
              <select className={fieldCls} value={type} onChange={(e) => setType(e.target.value as QuestionInput["type"])}>
                {TYPES.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}
              </select>
            </Field>
            <label className="flex h-9 cursor-pointer items-center gap-2 rounded-md border border-border/60 bg-muted/20 px-3 text-sm">
              <input type="checkbox" className="size-4 accent-primary" checked={required} onChange={(e) => setRequired(e.target.checked)} /> Required
            </label>
          </div>
          <Field label="Help text" hint="optional">
            <Input value={help} onChange={(e) => setHelp(e.target.value)} placeholder="Guidance shown under the field" />
          </Field>
          {!isGrant && (
            <Field label="Placeholder" hint="optional">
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
              <Field label="Grant access to" hint="email / account">
                <Input value={grantTo} onChange={(e) => setGrantTo(e.target.value)} placeholder="access@youragency.com" />
              </Field>
              <Field label="Steps the client follows">
                <StringList values={instructions} onChange={setInstructions} placeholder="e.g. Open Search Console → Settings → Users" />
              </Field>
            </>
          )}

          <button type="button" className="text-xs font-medium text-muted-foreground underline-offset-2 hover:text-foreground hover:underline" onClick={() => setAdvanced((a) => !a)}>
            {advanced ? "Hide" : "Show"} advanced
          </button>
          {advanced && (
            <div className="space-y-4 rounded-lg border border-border/50 bg-muted/15 p-3">
              <Field label="Link token" hint="syncs identical fields across forms">
                <Input value={link} onChange={(e) => setLink(e.target.value)} placeholder="e.g. gbpUrl" />
              </Field>
              <Field label="Front-page key" hint="projects the answer into the project overview">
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
            {initial ? "Save changes" : "Create question"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
