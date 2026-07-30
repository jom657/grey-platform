"use client";

import { useState } from "react";
import { ChevronUp, ChevronDown, Pencil, Trash2, Plus, ListChecks, Eye, Layers, DollarSign } from "lucide-react";
import type { BuilderData, BuilderGroup, BuilderOffering } from "@/actions/onboarding-builder-data";
import { PreviewDialog } from "./PreviewDialog";
import { DeleteImpactDialog } from "./DeleteImpactDialog";
import { IconButton, Pill, PillButton, Field, fieldCls, moved, useBuilderRun } from "./_shared";
import {
  createGroup,
  updateGroup,
  getGroupImpact,
  deleteGroup,
  reorderGroups,
  createOffering,
  updateOffering,
  getOfferingImpact,
  deleteOffering,
  reorderOfferings,
  setOfferingForms,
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

export function ServicesTab({ data }: { data: BuilderData }) {
  const { isPending, run } = useBuilderRun();
  const [groupDialog, setGroupDialog] = useState<{ mode: "new" } | { mode: "edit"; group: BuilderGroup } | null>(null);
  const [offeringDialog, setOfferingDialog] = useState<
    { groupId: string; mode: "new" } | { groupId: string; mode: "edit"; offering: BuilderOffering } | null
  >(null);
  const [attach, setAttach] = useState<BuilderOffering | null>(null);
  const [preview, setPreview] = useState<{ code: string; packageKey: string; label: string } | null>(null);
  const [del, setDel] = useState<{ kind: "group" | "service"; id: string } | null>(null);

  const formTitleById = new Map(data.forms.map((f) => [f.id, f.title]));
  const groupIds = data.groups.map((g) => g.id);

  return (
    <div className="space-y-4">
      <div className="flex items-end justify-between gap-3">
        <p className="text-sm text-muted-foreground">
          Groups hold the individual services a client can buy. Attach forms to each service to decide what it asks.
        </p>
        <Button size="sm" className="shrink-0" onClick={() => setGroupDialog({ mode: "new" })}>
          <Plus className="mr-1 h-4 w-4" /> Add group
        </Button>
      </div>

      {data.groups.length === 0 && (
        <EmptyState
          icon={<Layers className="h-5 w-5" />}
          title="No service groups yet"
          body="Start with a top-level group like SEO or Paid Ads, then add the individual services clients purchase inside it."
          action={
            <Button size="sm" onClick={() => setGroupDialog({ mode: "new" })}>
              <Plus className="mr-1 h-4 w-4" /> Add your first group
            </Button>
          }
        />
      )}

      <div className="space-y-3">
        {data.groups.map((g) => {
          const offIds = g.offerings.map((o) => o.id);
          return (
            <section key={g.id} className="overflow-hidden rounded-2xl border border-border/60 bg-card/50 shadow-xs">
              {/* Group header */}
              <header className="flex items-start justify-between gap-3 border-b border-border/50 bg-muted/20 px-4 py-3">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="text-sm font-semibold tracking-tight text-foreground">{g.label}</h3>
                    {g.internalOnly && <Pill tone="amber">Internal</Pill>}
                    <Pill tone="neutral">{g.defaultCadence === "MONTHLY" ? "Monthly" : "One-time"}</Pill>
                    <Pill tone="mono">{g.key}</Pill>
                  </div>
                  {g.blurb && <p className="mt-1 text-xs text-muted-foreground">{g.blurb}</p>}
                </div>
                <div className="flex shrink-0 items-center gap-0.5 opacity-70 transition-opacity focus-within:opacity-100 hover:opacity-100">
                  <IconButton label="Move up" disabled={isPending || g.id === groupIds[0]} onClick={() => { const o = moved(groupIds, g.id, -1); if (o) run(() => reorderGroups(o)); }}>
                    <ChevronUp className="h-4 w-4" />
                  </IconButton>
                  <IconButton label="Move down" disabled={isPending || g.id === groupIds[groupIds.length - 1]} onClick={() => { const o = moved(groupIds, g.id, 1); if (o) run(() => reorderGroups(o)); }}>
                    <ChevronDown className="h-4 w-4" />
                  </IconButton>
                  <IconButton label="Edit group" disabled={isPending} onClick={() => setGroupDialog({ mode: "edit", group: g })}>
                    <Pencil className="h-4 w-4" />
                  </IconButton>
                  <IconButton label="Delete group" tone="danger" disabled={isPending} onClick={() => setDel({ kind: "group", id: g.id })}>
                    <Trash2 className="h-4 w-4" />
                  </IconButton>
                </div>
              </header>

              {/* Offerings */}
              <div className="divide-y divide-border/40">
                {g.offerings.length === 0 && (
                  <p className="px-4 py-4 text-xs text-muted-foreground">No services in this group yet.</p>
                )}
                {g.offerings.map((o) => {
                  const attachedTitles = o.sectionIds.map((id) => formTitleById.get(id)).filter(Boolean) as string[];
                  return (
                    <div key={o.id} className="group/row flex items-center justify-between gap-3 px-4 py-2.5 transition-colors hover:bg-muted/25">
                      <div className="min-w-0 space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-[13px] font-medium text-foreground">{o.label}</span>
                          <Pill tone="neutral">
                            {o.priceLabel ?? (o.priceCents != null ? `$${(o.priceCents / 100).toLocaleString()}` : "No price")}
                          </Pill>
                        </div>
                        {attachedTitles.length > 0 ? (
                          <p className="truncate text-[11px] text-muted-foreground">
                            <span className="text-muted-foreground/60">Forms:</span> {attachedTitles.join(" · ")}
                          </p>
                        ) : (
                          <PillButton tone="amber" disabled={isPending} onClick={() => setAttach(o)}>
                            No forms yet — attach one
                          </PillButton>
                        )}
                      </div>
                      <div className="flex shrink-0 items-center gap-1">
                        <Button variant="outline" size="sm" className="h-7 gap-1 px-2 text-xs" disabled={isPending} onClick={() => setAttach(o)}>
                          <ListChecks className="h-3.5 w-3.5" />
                          Forms
                          <span className="ml-0.5 rounded bg-muted/80 px-1 text-[10px] font-semibold tabular-nums text-muted-foreground">{o.sectionIds.length}</span>
                        </Button>
                        <Button variant="ghost" size="sm" className="h-7 gap-1 px-2 text-xs" disabled={isPending} onClick={() => setPreview({ code: g.key, packageKey: o.key, label: o.label })}>
                          <Eye className="h-3.5 w-3.5" /> Preview
                        </Button>
                        <div className="flex items-center gap-0.5 opacity-0 transition-opacity focus-within:opacity-100 group-hover/row:opacity-100">
                          <IconButton label="Move up" disabled={isPending || o.id === offIds[0]} onClick={() => { const ord = moved(offIds, o.id, -1); if (ord) run(() => reorderOfferings(g.id, ord)); }}>
                            <ChevronUp className="h-4 w-4" />
                          </IconButton>
                          <IconButton label="Move down" disabled={isPending || o.id === offIds[offIds.length - 1]} onClick={() => { const ord = moved(offIds, o.id, 1); if (ord) run(() => reorderOfferings(g.id, ord)); }}>
                            <ChevronDown className="h-4 w-4" />
                          </IconButton>
                          <IconButton label="Edit service" disabled={isPending} onClick={() => setOfferingDialog({ groupId: g.id, mode: "edit", offering: o })}>
                            <Pencil className="h-4 w-4" />
                          </IconButton>
                          <IconButton label="Delete service" tone="danger" disabled={isPending} onClick={() => setDel({ kind: "service", id: o.id })}>
                            <Trash2 className="h-4 w-4" />
                          </IconButton>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>

              <div className="border-t border-border/40 px-2 py-1.5">
                <Button variant="ghost" size="sm" className="h-7 text-xs text-muted-foreground hover:text-foreground" disabled={isPending} onClick={() => setOfferingDialog({ groupId: g.id, mode: "new" })}>
                  <Plus className="mr-1 h-3.5 w-3.5" /> Add service to {g.label}
                </Button>
              </div>
            </section>
          );
        })}
      </div>

      {groupDialog && (
        <GroupDialog
          initial={groupDialog.mode === "edit" ? groupDialog.group : null}
          onClose={() => setGroupDialog(null)}
          onSubmit={(vals) =>
            run(() =>
              groupDialog.mode === "edit" ? updateGroup(groupDialog.group.id, vals) : createGroup({ ...vals, defaultCadence: vals.defaultCadence }),
            )
          }
        />
      )}
      {offeringDialog && (
        <OfferingDialog
          initial={offeringDialog.mode === "edit" ? offeringDialog.offering : null}
          onClose={() => setOfferingDialog(null)}
          onSubmit={(vals) =>
            run(() =>
              offeringDialog.mode === "edit"
                ? updateOffering(offeringDialog.offering.id, vals)
                : createOffering({ groupId: offeringDialog.groupId, ...vals }),
            )
          }
        />
      )}
      {attach && (
        <AttachFormsDialog
          offering={attach}
          forms={data.forms}
          onClose={() => setAttach(null)}
          onSubmit={(ids) => run(() => setOfferingForms(attach.id, ids))}
        />
      )}
      {preview && <PreviewDialog data={data} offering={preview} onClose={() => setPreview(null)} />}
      {del && (
        <DeleteImpactDialog
          kind={del.kind}
          entityId={del.id}
          loadImpact={() => (del.kind === "group" ? getGroupImpact(del.id) : getOfferingImpact(del.id))}
          onConfirm={() => run(() => (del.kind === "group" ? deleteGroup(del.id) : deleteOffering(del.id)))}
          onClose={() => setDel(null)}
        />
      )}
    </div>
  );
}

function EmptyState({ icon, title, body, action }: { icon: React.ReactNode; title: string; body: string; action?: React.ReactNode }) {
  return (
    <div className="flex flex-col items-center gap-2 rounded-2xl border border-dashed border-border/70 bg-muted/20 px-6 py-12 text-center">
      <div className="grid size-11 place-items-center rounded-xl bg-primary/10 text-primary ring-1 ring-inset ring-primary/20">{icon}</div>
      <h3 className="mt-1 text-sm font-semibold text-foreground">{title}</h3>
      <p className="max-w-sm text-xs text-muted-foreground">{body}</p>
      {action && <div className="mt-2">{action}</div>}
    </div>
  );
}

// ── Dialogs ─────────────────────────────────────────────────────────────────

function GroupDialog({
  initial,
  onClose,
  onSubmit,
}: {
  initial: BuilderGroup | null;
  onClose: () => void;
  onSubmit: (vals: { label: string; blurb: string; defaultCadence: "MONTHLY" | "ONE_TIME"; internalOnly: boolean }) => void;
}) {
  const [label, setLabel] = useState(initial?.label ?? "");
  const [blurb, setBlurb] = useState(initial?.blurb ?? "");
  const [cadence, setCadence] = useState<"MONTHLY" | "ONE_TIME">((initial?.defaultCadence as "MONTHLY" | "ONE_TIME") ?? "MONTHLY");
  const [internalOnly, setInternalOnly] = useState(initial?.internalOnly ?? false);

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{initial ? "Edit group" : "New service group"}</DialogTitle>
          <DialogDescription>A top-level category (e.g. SEO, Paid Ads). Its key is set automatically and never changes.</DialogDescription>
        </DialogHeader>
        <div className="space-y-4 py-1">
          <Field label="Label">
            <Input value={label} onChange={(e) => setLabel(e.target.value)} placeholder="e.g. Paid Ads" autoFocus />
          </Field>
          <Field label="Blurb" hint="optional">
            <Input value={blurb} onChange={(e) => setBlurb(e.target.value)} placeholder="One-line description" />
          </Field>
          <Field label="Default billing cadence">
            <select className={fieldCls} value={cadence} onChange={(e) => setCadence(e.target.value as "MONTHLY" | "ONE_TIME")}>
              <option value="MONTHLY">Monthly</option>
              <option value="ONE_TIME">One-time</option>
            </select>
          </Field>
          <label className="flex items-center gap-2.5 rounded-lg border border-border/60 bg-muted/20 px-3 py-2.5 text-sm">
            <input type="checkbox" className="size-4 accent-primary" checked={internalOnly} onChange={(e) => setInternalOnly(e.target.checked)} />
            <span>
              <span className="font-medium">Internal only</span>
              <span className="block text-xs text-muted-foreground">Hidden from client self-serve pickers.</span>
            </span>
          </label>
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
          <Button
            disabled={!label.trim()}
            onClick={() => { onSubmit({ label: label.trim(), blurb, defaultCadence: cadence, internalOnly }); onClose(); }}
          >
            {initial ? "Save changes" : "Create group"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function OfferingDialog({
  initial,
  onClose,
  onSubmit,
}: {
  initial: BuilderOffering | null;
  onClose: () => void;
  onSubmit: (vals: { label: string; blurb: string | null; priceCents: number | null; priceLabel: string | null; cadence: "MONTHLY" | "ONE_TIME" | null }) => void;
}) {
  const [label, setLabel] = useState(initial?.label ?? "");
  const [blurb, setBlurb] = useState(initial?.blurb ?? "");
  const [priceLabel, setPriceLabel] = useState(initial?.priceLabel ?? "");
  const [priceDollars, setPriceDollars] = useState(initial?.priceCents != null ? String(initial.priceCents / 100) : "");
  const [cadence, setCadence] = useState<"" | "MONTHLY" | "ONE_TIME">((initial?.cadence as "MONTHLY" | "ONE_TIME") ?? "");

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{initial ? "Edit service" : "New service"}</DialogTitle>
          <DialogDescription>A purchasable service or bundle. Set a numeric price, or leave it blank and use a custom label.</DialogDescription>
        </DialogHeader>
        <div className="space-y-4 py-1">
          <Field label="Label">
            <Input value={label} onChange={(e) => setLabel(e.target.value)} placeholder="e.g. Local SEO" autoFocus />
          </Field>
          <Field label="Blurb" hint="shown in the picker">
            <Input value={blurb} onChange={(e) => setBlurb(e.target.value)} placeholder="One-line description" />
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Price" hint="USD">
              <div className="relative">
                <DollarSign className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
                <Input className="pl-7" inputMode="numeric" value={priceDollars} onChange={(e) => setPriceDollars(e.target.value)} placeholder="997" />
              </div>
            </Field>
            <Field label="Cadence">
              <select className={fieldCls} value={cadence} onChange={(e) => setCadence(e.target.value as "" | "MONTHLY" | "ONE_TIME")}>
                <option value="">Group default</option>
                <option value="MONTHLY">Monthly</option>
                <option value="ONE_TIME">One-time</option>
              </select>
            </Field>
          </div>
          <Field label="Price label" hint="used when no numeric price">
            <Input value={priceLabel} onChange={(e) => setPriceLabel(e.target.value)} placeholder="Custom — quoted" />
          </Field>
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
          <Button
            disabled={!label.trim()}
            onClick={() => {
              const cents = priceDollars.trim() ? Math.round(parseFloat(priceDollars) * 100) : null;
              onSubmit({
                label: label.trim(),
                blurb: blurb.trim() || null,
                priceCents: Number.isFinite(cents as number) ? cents : null,
                priceLabel: cents == null ? priceLabel.trim() || null : null,
                cadence: cadence || null,
              });
              onClose();
            }}
          >
            {initial ? "Save changes" : "Create service"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function AttachFormsDialog({
  offering,
  forms,
  onClose,
  onSubmit,
}: {
  offering: BuilderOffering;
  forms: BuilderData["forms"];
  onClose: () => void;
  onSubmit: (sectionIds: string[]) => void;
}) {
  const [checked, setChecked] = useState<string[]>(offering.sectionIds);
  const toggle = (id: string) => setChecked((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  const optional = forms.filter((f) => !f.alwaysInclude);
  const common = forms.filter((f) => f.alwaysInclude);

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Forms for “{offering.label}”</DialogTitle>
          <DialogDescription>Pick which forms a client buying this service fills out. Shared forms de-duplicate across a client&apos;s services.</DialogDescription>
        </DialogHeader>
        <div className="max-h-[50vh] space-y-1 overflow-y-auto py-1">
          {forms.length === 0 && (
            <p className="rounded-lg border border-dashed border-border/60 py-6 text-center text-sm text-muted-foreground">
              No forms yet — create some in the Forms &amp; questions tab.
            </p>
          )}
          {optional.map((f) => (
            <label key={f.id} className="flex cursor-pointer items-center gap-2.5 rounded-lg border border-transparent px-2.5 py-2 text-sm transition-colors hover:border-border/60 hover:bg-muted/40 has-[:checked]:border-primary/40 has-[:checked]:bg-primary/5">
              <input type="checkbox" className="size-4 accent-primary" checked={checked.includes(f.id)} onChange={() => toggle(f.id)} />
              <span className="flex-1 truncate">{f.title}</span>
              <span className="text-[10.5px] tabular-nums text-muted-foreground">{f.questions.length} q</span>
            </label>
          ))}
          {common.length > 0 && (
            <div className="mt-2 border-t border-border/50 pt-2">
              <p className="px-2.5 pb-1 text-[10.5px] font-medium uppercase tracking-wide text-muted-foreground">Always included</p>
              {common.map((f) => (
                <div key={f.id} className="flex items-center gap-2.5 rounded-lg px-2.5 py-2 text-sm text-muted-foreground">
                  <span className="grid size-4 place-items-center rounded bg-emerald-500/15 text-[9px] text-emerald-600 dark:text-emerald-400">✓</span>
                  <span className="flex-1 truncate">{f.title}</span>
                  <Pill tone="emerald">Common</Pill>
                </div>
              ))}
            </div>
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
