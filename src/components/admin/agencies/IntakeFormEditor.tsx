"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { ArrowDown, ArrowUp, ExternalLink, ListChecks, Loader2, Pencil, Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { setAgencyIntakeForm } from "@/actions/intake";
import { setPortalIntakeForm } from "@/actions/portal-intake";
import { MAX_CUSTOM_QUESTIONS, type AgencyIntakeForm, type CustomQuestion } from "@/lib/intake/basic-form-shared";

export type CommonRow = { key: string; label: string; locked: boolean; platformRequired: boolean };

const TYPE_LABELS: Record<CustomQuestion["type"], string> = {
  text: "Short answer",
  textarea: "Long answer",
  select: "Pick one",
  boolean: "Yes or no",
};

type Draft = {
  id?: string;
  label: string;
  type: CustomQuestion["type"];
  optionsText: string;
  required: boolean;
  help: string;
};

const blankDraft = (): Draft => ({ label: "", type: "text", optionsText: "", required: false, help: "" });

function toDraft(q: CustomQuestion): Draft {
  return { id: q.id, label: q.label, type: q.type, optionsText: (q.options ?? []).join("\n"), required: q.required === true, help: q.help ?? "" };
}

function fromDraft(d: Draft): CustomQuestion {
  return {
    id: d.id ?? "",
    label: d.label,
    type: d.type,
    ...(d.type === "select" ? { options: d.optionsText.split("\n") } : {}),
    ...(d.required ? { required: true } : {}),
    ...(d.help.trim() ? { help: d.help } : {}),
  };
}

export function IntakeFormEditor({
  host,
  agencyId,
  readOnly,
  common,
  initial,
  previewUrl,
}: {
  host: "team" | "portal";
  agencyId: string;
  readOnly: boolean;
  common: CommonRow[];
  initial: AgencyIntakeForm;
  previewUrl: string | null;
}) {
  const [hidden, setHidden] = useState<string[]>(initial.hidden);
  const [required, setRequired] = useState<string[]>(initial.required);
  const [custom, setCustom] = useState<CustomQuestion[]>(initial.custom);
  const [intro, setIntro] = useState(initial.intro ?? "");
  const [draft, setDraft] = useState<Draft | null>(null);
  const [draftIndex, setDraftIndex] = useState<number | null>(null);
  const [pending, startTransition] = useTransition();
  const router = useRouter();

  const toggle = (list: string[], key: string, on: boolean) => (on ? [...new Set([...list, key])] : list.filter((k) => k !== key));

  function save() {
    startTransition(async () => {
      const input = { hidden, required, intro, custom: custom.map((q) => ({ ...q })) };
      const r = host === "portal" ? await setPortalIntakeForm(input) : await setAgencyIntakeForm(agencyId, input);
      if (r.ok) {
        toast.success("Start form saved");
        // Reload so new questions carry the ids the server assigned.
        router.refresh();
      } else toast.error(r.error);
    });
  }

  function move(i: number, by: -1 | 1) {
    const j = i + by;
    if (j < 0 || j >= custom.length) return;
    const next = [...custom];
    [next[i], next[j]] = [next[j], next[i]];
    setCustom(next);
  }

  function commitDraft() {
    if (!draft) return;
    const q = fromDraft(draft);
    if (!q.label.trim()) return toast.error("Give the question a label");
    if (draft.type === "select") {
      const n = new Set(draft.optionsText.split("\n").map((o) => o.trim().toLowerCase()).filter(Boolean)).size;
      if (n < 2 || n > 12) return toast.error("A pick-one question needs 2 to 12 options");
    }
    // A new question gets a placeholder id; the server assigns the real one on save.
    setCustom(draftIndex === null ? [...custom, q] : custom.map((c, i) => (i === draftIndex ? q : c)));
    setDraft(null);
    setDraftIndex(null);
  }

  const patchDraft = (p: Partial<Draft>) => setDraft((d) => (d ? { ...d, ...p } : d));

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base">
          <ListChecks className="h-4 w-4 text-primary" />
          Start form questions
        </CardTitle>
        <p className="text-sm text-muted-foreground">Choose what the form asks, and add questions of your own.</p>
      </CardHeader>
      <CardContent className="flex flex-col gap-6">
        <section>
          <p className="text-sm font-medium text-foreground">Common questions</p>
          <div className="mt-2 divide-y divide-border rounded-lg border border-border">
            {common.map((c) => {
              const shown = c.locked || !hidden.includes(c.key);
              const req = c.locked || c.platformRequired || required.includes(c.key);
              return (
                <div key={c.key} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-3 py-2">
                  <span className="min-w-0 flex-1 text-sm text-foreground">
                    {c.label}
                    {c.locked && <span className="ml-2 text-xs text-muted-foreground">Always asked</span>}
                  </span>
                  <label className="flex items-center gap-2 text-xs text-muted-foreground">
                    <Switch
                      aria-label={`Show ${c.label}`}
                      checked={shown}
                      disabled={readOnly || c.locked}
                      onCheckedChange={(on) => setHidden(toggle(hidden, c.key, !on))}
                    />
                    Show
                  </label>
                  <label className="flex items-center gap-2 text-xs text-muted-foreground">
                    <Switch
                      aria-label={`Require ${c.label}`}
                      checked={req}
                      disabled={readOnly || c.locked || c.platformRequired || !shown}
                      onCheckedChange={(on) => setRequired(toggle(required, c.key, on))}
                    />
                    Required
                  </label>
                </div>
              );
            })}
          </div>
        </section>

        <section>
          <div className="flex items-center justify-between gap-2">
            <p className="text-sm font-medium text-foreground">Your questions</p>
            {!readOnly && (
              <Button
                size="sm"
                variant="outline"
                disabled={custom.length >= MAX_CUSTOM_QUESTIONS}
                onClick={() => {
                  setDraft(blankDraft());
                  setDraftIndex(null);
                }}
              >
                <Plus className="h-4 w-4" />
                Add a question
              </Button>
            )}
          </div>
          {custom.length === 0 ? (
            <p className="mt-2 text-sm text-muted-foreground">No questions of your own yet.</p>
          ) : (
            <ul className="mt-2 divide-y divide-border rounded-lg border border-border">
              {custom.map((q, i) => (
                <li key={q.id || `new-${i}`} className="flex items-center gap-2 px-3 py-2">
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm text-foreground">{q.label}</p>
                    <p className="text-xs text-muted-foreground">
                      {TYPE_LABELS[q.type]}
                      {q.required ? " · Required" : ""}
                    </p>
                  </div>
                  {!readOnly && (
                    <div className="flex shrink-0 items-center gap-1">
                      <Button size="icon" variant="ghost" aria-label="Move up" disabled={i === 0} onClick={() => move(i, -1)}>
                        <ArrowUp className="h-4 w-4" />
                      </Button>
                      <Button size="icon" variant="ghost" aria-label="Move down" disabled={i === custom.length - 1} onClick={() => move(i, 1)}>
                        <ArrowDown className="h-4 w-4" />
                      </Button>
                      <Button
                        size="icon"
                        variant="ghost"
                        aria-label="Edit question"
                        onClick={() => {
                          setDraft(toDraft(q));
                          setDraftIndex(i);
                        }}
                      >
                        <Pencil className="h-4 w-4" />
                      </Button>
                      <Button
                        size="icon"
                        variant="ghost"
                        aria-label="Delete question"
                        onClick={() => {
                          if (confirm(`Delete "${q.label}"? Answers already received are kept.`)) setCustom(custom.filter((_, j) => j !== i));
                        }}
                      >
                        <Trash2 className="h-4 w-4 text-destructive" />
                      </Button>
                    </div>
                  )}
                </li>
              ))}
            </ul>
          )}
        </section>

        <section>
          <label htmlFor="intake-intro" className="text-sm font-medium text-foreground">
            Intro line
          </label>
          <p className="text-xs text-muted-foreground">Shown at the top of the form. Optional.</p>
          <Textarea
            id="intake-intro"
            className="mt-2"
            rows={2}
            maxLength={300}
            disabled={readOnly}
            value={intro}
            onChange={(e) => setIntro(e.target.value)}
          />
        </section>

        <div className="flex flex-wrap items-center gap-2">
          {!readOnly && (
            <Button size="sm" onClick={save} disabled={pending}>
              {pending && <Loader2 className="h-4 w-4 animate-spin" />}
              Save
            </Button>
          )}
          {previewUrl && (
            <Button size="sm" variant="outline" asChild>
              <a href={previewUrl} target="_blank" rel="noreferrer">
                <ExternalLink className="h-4 w-4" />
                Preview form
              </a>
            </Button>
          )}
        </div>
      </CardContent>

      <Dialog
        open={draft !== null}
        onOpenChange={(open) => {
          if (!open) {
            setDraft(null);
            setDraftIndex(null);
          }
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{draftIndex === null ? "Add a question" : "Edit question"}</DialogTitle>
            <DialogDescription>Nothing changes for your clients until you press Save on the form.</DialogDescription>
          </DialogHeader>
          {draft && (
            <div className="flex flex-col gap-3">
              <div>
                <label htmlFor="q-label" className="text-sm font-medium text-foreground">
                  Question
                </label>
                <Input id="q-label" maxLength={200} value={draft.label} onChange={(e) => patchDraft({ label: e.target.value })} />
              </div>
              <div>
                <label htmlFor="q-type" className="text-sm font-medium text-foreground">
                  Answer type
                </label>
                <select
                  id="q-type"
                  className="border-input bg-background text-foreground mt-1 h-9 w-full rounded-md border px-3 text-sm"
                  value={draft.type}
                  onChange={(e) => patchDraft({ type: e.target.value as CustomQuestion["type"] })}
                >
                  {(Object.keys(TYPE_LABELS) as CustomQuestion["type"][]).map((t) => (
                    <option key={t} value={t}>
                      {TYPE_LABELS[t]}
                    </option>
                  ))}
                </select>
              </div>
              {draft.type === "select" && (
                <div>
                  <label htmlFor="q-options" className="text-sm font-medium text-foreground">
                    Options
                  </label>
                  <p className="text-xs text-muted-foreground">One per line, 2 to 12.</p>
                  <Textarea id="q-options" rows={4} value={draft.optionsText} onChange={(e) => patchDraft({ optionsText: e.target.value })} />
                </div>
              )}
              <div>
                <label htmlFor="q-help" className="text-sm font-medium text-foreground">
                  Hint
                </label>
                <Input id="q-help" maxLength={300} value={draft.help} onChange={(e) => patchDraft({ help: e.target.value })} />
              </div>
              <label className="flex items-center gap-2 text-sm text-foreground">
                <Switch checked={draft.required} onCheckedChange={(on) => patchDraft({ required: on })} />
                Required
              </label>
            </div>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => setDraft(null)}>
              Cancel
            </Button>
            <Button onClick={commitDraft}>{draftIndex === null ? "Add" : "Done"}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Card>
  );
}
