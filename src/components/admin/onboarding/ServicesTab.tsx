"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { ChevronUp, ChevronDown, Pencil, Trash2, Plus, ListChecks, Eye } from "lucide-react";
import type { BuilderData, BuilderGroup, BuilderOffering } from "@/actions/onboarding-builder-data";
import { PreviewDialog } from "./PreviewDialog";
import {
  createGroup,
  updateGroup,
  retireGroup,
  reorderGroups,
  createOffering,
  updateOffering,
  retireOffering,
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

const fieldCls =
  "w-full rounded-md border border-border bg-background px-3 py-1.5 text-sm outline-none focus:ring-2 focus:ring-primary/30";

// Move `id` one slot in `ids` by `dir`; returns the new order (or null if a no-op).
function moved(ids: string[], id: string, dir: -1 | 1): string[] | null {
  const i = ids.indexOf(id);
  const j = i + dir;
  if (i < 0 || j < 0 || j >= ids.length) return null;
  const next = [...ids];
  [next[i], next[j]] = [next[j], next[i]];
  return next;
}

export function ServicesTab({ data }: { data: BuilderData }) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [groupDialog, setGroupDialog] = useState<{ mode: "new" } | { mode: "edit"; group: BuilderGroup } | null>(null);
  const [offeringDialog, setOfferingDialog] = useState<
    { groupId: string; mode: "new" } | { groupId: string; mode: "edit"; offering: BuilderOffering } | null
  >(null);
  const [attach, setAttach] = useState<BuilderOffering | null>(null);
  const [preview, setPreview] = useState<{ code: string; packageKey: string; label: string } | null>(null);

  const run = (fn: () => Promise<{ ok: boolean; error?: string }>) =>
    startTransition(async () => {
      const res = await fn();
      if (res.ok) router.refresh();
      else alert(res.error || "Something went wrong");
    });

  const groupIds = data.groups.map((g) => g.id);

  return (
    <div className="space-y-4">
      <div className="flex justify-end">
        <Button size="sm" onClick={() => setGroupDialog({ mode: "new" })}>
          <Plus className="mr-1 h-4 w-4" /> Add group
        </Button>
      </div>

      {data.groups.length === 0 && (
        <p className="rounded-lg border border-dashed border-border/70 p-8 text-center text-sm text-muted-foreground">
          No service groups yet. Add one to start building the catalog.
        </p>
      )}

      {data.groups.map((g) => {
        const offIds = g.offerings.map((o) => o.id);
        return (
          <div key={g.id} className="rounded-xl border border-border/70 bg-card/40 p-4">
            <div className="flex items-start justify-between gap-3">
              <div>
                <div className="flex items-center gap-2">
                  <h3 className="text-sm font-semibold">{g.label}</h3>
                  {g.internalOnly && (
                    <span className="rounded-full bg-amber-500/12 px-1.5 py-0.5 text-[9.5px] font-medium text-amber-600 ring-1 ring-inset ring-amber-500/25 dark:text-amber-400">
                      Internal
                    </span>
                  )}
                  <span className="text-[11px] text-muted-foreground">
                    {g.defaultCadence === "MONTHLY" ? "Monthly" : "One-time"} · {g.key}
                  </span>
                </div>
                {g.blurb && <p className="mt-0.5 text-xs text-muted-foreground">{g.blurb}</p>}
              </div>
              <div className="flex shrink-0 items-center gap-1">
                <IconBtn title="Move up" disabled={isPending} onClick={() => { const o = moved(groupIds, g.id, -1); if (o) run(() => reorderGroups(o)); }}>
                  <ChevronUp className="h-4 w-4" />
                </IconBtn>
                <IconBtn title="Move down" disabled={isPending} onClick={() => { const o = moved(groupIds, g.id, 1); if (o) run(() => reorderGroups(o)); }}>
                  <ChevronDown className="h-4 w-4" />
                </IconBtn>
                <IconBtn title="Edit" disabled={isPending} onClick={() => setGroupDialog({ mode: "edit", group: g })}>
                  <Pencil className="h-4 w-4" />
                </IconBtn>
                <IconBtn title="Retire" disabled={isPending} onClick={() => { if (confirm(`Retire "${g.label}" and all its offerings? Clients keep any answers they gave.`)) run(() => retireGroup(g.id)); }}>
                  <Trash2 className="h-4 w-4 text-destructive" />
                </IconBtn>
              </div>
            </div>

            <div className="mt-3 space-y-1.5">
              {g.offerings.map((o) => (
                <div key={o.id} className="flex items-center justify-between gap-3 rounded-lg border border-border/50 bg-background/50 px-3 py-2">
                  <div className="min-w-0">
                    <span className="text-[13px] font-medium">{o.label}</span>
                    <span className="ml-2 text-[11px] text-muted-foreground">
                      {o.priceLabel ?? (o.priceCents != null ? `$${(o.priceCents / 100).toLocaleString()}` : "—")}
                      {" · "}
                      {o.sectionIds.length} form{o.sectionIds.length === 1 ? "" : "s"}
                    </span>
                  </div>
                  <div className="flex shrink-0 items-center gap-1">
                    <IconBtn title="Move up" disabled={isPending} onClick={() => { const ord = moved(offIds, o.id, -1); if (ord) run(() => reorderOfferings(g.id, ord)); }}>
                      <ChevronUp className="h-4 w-4" />
                    </IconBtn>
                    <IconBtn title="Move down" disabled={isPending} onClick={() => { const ord = moved(offIds, o.id, 1); if (ord) run(() => reorderOfferings(g.id, ord)); }}>
                      <ChevronDown className="h-4 w-4" />
                    </IconBtn>
                    <IconBtn title="Preview" disabled={isPending} onClick={() => setPreview({ code: g.key, packageKey: o.key, label: o.label })}>
                      <Eye className="h-4 w-4" />
                    </IconBtn>
                    <IconBtn title="Attach forms" disabled={isPending} onClick={() => setAttach(o)}>
                      <ListChecks className="h-4 w-4" />
                    </IconBtn>
                    <IconBtn title="Edit" disabled={isPending} onClick={() => setOfferingDialog({ groupId: g.id, mode: "edit", offering: o })}>
                      <Pencil className="h-4 w-4" />
                    </IconBtn>
                    <IconBtn title="Retire" disabled={isPending} onClick={() => { if (confirm(`Retire "${o.label}"?`)) run(() => retireOffering(o.id)); }}>
                      <Trash2 className="h-4 w-4 text-destructive" />
                    </IconBtn>
                  </div>
                </div>
              ))}
              <Button variant="ghost" size="sm" className="mt-1 h-7 text-xs" disabled={isPending} onClick={() => setOfferingDialog({ groupId: g.id, mode: "new" })}>
                <Plus className="mr-1 h-3.5 w-3.5" /> Add offering
              </Button>
            </div>
          </div>
        );
      })}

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
          <DialogDescription>A top-level category (e.g. SEO, Paid Ads). Its key is set automatically.</DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <Field label="Label">
            <Input value={label} onChange={(e) => setLabel(e.target.value)} placeholder="e.g. Paid Ads" />
          </Field>
          <Field label="Blurb (optional)">
            <Input value={blurb} onChange={(e) => setBlurb(e.target.value)} placeholder="One-line description" />
          </Field>
          <Field label="Default billing cadence">
            <select className={fieldCls} value={cadence} onChange={(e) => setCadence(e.target.value as "MONTHLY" | "ONE_TIME")}>
              <option value="MONTHLY">Monthly</option>
              <option value="ONE_TIME">One-time</option>
            </select>
          </Field>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={internalOnly} onChange={(e) => setInternalOnly(e.target.checked)} />
            Internal only (hidden from client self-serve pickers)
          </label>
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
          <Button
            disabled={!label.trim()}
            onClick={() => { onSubmit({ label: label.trim(), blurb, defaultCadence: cadence, internalOnly }); onClose(); }}
          >
            {initial ? "Save" : "Create"}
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
          <DialogTitle>{initial ? "Edit offering" : "New offering"}</DialogTitle>
          <DialogDescription>A purchasable service or bundle. Set a numeric price OR a custom label (e.g. &quot;Custom — quoted&quot;).</DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <Field label="Label">
            <Input value={label} onChange={(e) => setLabel(e.target.value)} placeholder="e.g. Local SEO" />
          </Field>
          <Field label="Blurb (optional)">
            <Input value={blurb} onChange={(e) => setBlurb(e.target.value)} placeholder="Shown in the picker" />
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Price ($, optional)">
              <Input inputMode="numeric" value={priceDollars} onChange={(e) => setPriceDollars(e.target.value)} placeholder="997" />
            </Field>
            <Field label="Cadence override">
              <select className={fieldCls} value={cadence} onChange={(e) => setCadence(e.target.value as "" | "MONTHLY" | "ONE_TIME")}>
                <option value="">Group default</option>
                <option value="MONTHLY">Monthly</option>
                <option value="ONE_TIME">One-time</option>
              </select>
            </Field>
          </div>
          <Field label="Price label (when no numeric price)">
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
            {initial ? "Save" : "Create"}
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
  const toggle = (id: string) =>
    setChecked((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Forms for “{offering.label}”</DialogTitle>
          <DialogDescription>Pick which forms a client buying this offering fills out. Shared forms de-duplicate across a client&apos;s services.</DialogDescription>
        </DialogHeader>
        <div className="max-h-[50vh] space-y-1 overflow-y-auto">
          {forms.length === 0 && <p className="py-4 text-center text-sm text-muted-foreground">No forms yet — create some in the Forms tab.</p>}
          {forms.map((f) => (
            <label key={f.id} className="flex items-center gap-2 rounded-md px-2 py-1.5 text-sm hover:bg-muted/50">
              <input type="checkbox" checked={checked.includes(f.id)} onChange={() => toggle(f.id)} />
              <span className="flex-1">{f.title}</span>
              {f.alwaysInclude && <span className="text-[10px] text-muted-foreground">common</span>}
            </label>
          ))}
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
          <Button onClick={() => { onSubmit(checked); onClose(); }}>Save</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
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
