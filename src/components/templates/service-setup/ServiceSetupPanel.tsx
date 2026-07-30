"use client";

// Service Setup (tab on /templates). Maps each service package to the boards
// (project templates) + a Drive template folder that auto-provision when a
// client finishes onboarding.
//
// UX: the team sees only the packages they've CONFIGURED, as summary cards.
// An "Add mapping" dialog walks them through service → package → boards → Drive.
// This keeps the surface calm instead of dumping every package + a checkbox wall.

import { useMemo, useState, useTransition } from "react";
import { getPackages, formatServicePrice } from "@/lib/onboarding/catalog";
import { useCatalog } from "@/components/onboarding/catalog-context";
import {
  upsertServicePackageConfig,
  deleteServicePackageConfig,
} from "@/actions/service-config";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Plus,
  Check,
  Loader2,
  LayoutGrid,
  FolderCheck,
  FolderX,
  Pencil,
  Trash2,
  Search,
  X,
} from "lucide-react";

interface TemplateOption {
  id: string;
  name: string;
}
interface PackageConfig {
  templateIds: string[];
  driveTemplateFolderId: string | null;
}
interface PackageMeta {
  code: string;
  packageKey: string;
  label: string;
  serviceLabel: string;
  price: string;
}

const keyOf = (code: string, pkg: string) => `${code}:${pkg}`;

export function ServiceSetupPanel({
  templateOptions,
  initialConfigs,
}: {
  templateOptions: TemplateOption[];
  initialConfigs: Record<string, PackageConfig>;
}) {
  const catalog = useCatalog();
  const [configs, setConfigs] = useState<Record<string, PackageConfig>>(initialConfigs);
  // `null` = closed; { …, isNew } = dialog target.
  const [dialog, setDialog] = useState<(PackageMeta & { isNew: boolean }) | null>(null);

  // Flat catalog of every package, in stable service+tier order.
  const allPackages = useMemo<PackageMeta[]>(
    () =>
      catalog.groups.flatMap((g) =>
        getPackages(catalog, g.key).map((p) => ({
          code: g.key,
          packageKey: p.key,
          label: p.label,
          serviceLabel: g.label,
          price: formatServicePrice(catalog, g.key, p.key),
        })),
      ),
    [catalog],
  );

  const configured = allPackages.filter((p) => configs[keyOf(p.code, p.packageKey)]);
  const available = allPackages.filter((p) => !configs[keyOf(p.code, p.packageKey)]);

  const tplName = useMemo(() => {
    const m = new Map<string, string>();
    for (const t of templateOptions) m.set(t.id, t.name);
    return m;
  }, [templateOptions]);

  const onSaved = (meta: PackageMeta, cfg: PackageConfig) => {
    setConfigs((prev) => ({ ...prev, [keyOf(meta.code, meta.packageKey)]: cfg }));
    setDialog(null);
  };
  const onRemoved = (code: string, packageKey: string) => {
    setConfigs((prev) => {
      const next = { ...prev };
      delete next[keyOf(code, packageKey)];
      return next;
    });
  };

  return (
    <div>
      {/* Toolbar */}
      <div className="mb-5 flex items-center justify-between gap-3">
        <p className="text-[13px] text-muted-foreground">
          {configured.length === 0
            ? "No packages configured yet."
            : `${configured.length} package${configured.length === 1 ? "" : "s"} configured.`}
        </p>
        <Button
          size="sm"
          className="gap-1.5"
          disabled={available.length === 0}
          onClick={() => setDialog({ ...available[0], isNew: true })}
        >
          <Plus className="h-4 w-4" /> Add mapping
        </Button>
      </div>

      {configured.length === 0 ? (
        <EmptyState onAdd={() => available.length > 0 && setDialog({ ...available[0], isNew: true })} />
      ) : (
        <div className="grid gap-3">
          {configured.map((p) => {
            const cfg = configs[keyOf(p.code, p.packageKey)];
            return (
              <MappingCard
                key={keyOf(p.code, p.packageKey)}
                meta={p}
                cfg={cfg}
                tplName={tplName}
                onEdit={() => setDialog({ ...p, isNew: false })}
                onRemoved={() => onRemoved(p.code, p.packageKey)}
              />
            );
          })}
        </div>
      )}

      {dialog && (
        <ConfigDialog
          target={dialog}
          isNew={dialog.isNew}
          availableToAdd={available}
          templateOptions={templateOptions}
          initial={configs[keyOf(dialog.code, dialog.packageKey)] ?? { templateIds: [], driveTemplateFolderId: null }}
          onClose={() => setDialog(null)}
          onSaved={onSaved}
        />
      )}
    </div>
  );
}

// ── Empty state ────────────────────────────────────────────────────────────
function EmptyState({ onAdd }: { onAdd: () => void }) {
  return (
    <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-border/70 bg-card/30 px-6 py-14 text-center">
      <span className="mb-3 flex h-12 w-12 items-center justify-center rounded-xl bg-primary/12 text-primary ring-1 ring-inset ring-primary/20">
        <LayoutGrid className="h-6 w-6" />
      </span>
      <h3 className="text-[15px] font-semibold">Set up automatic provisioning</h3>
      <p className="mt-1 max-w-sm text-[13px] text-muted-foreground">
        Map a package to the boards and Drive template it should create when a client
        finishes onboarding. Pick a service, then a package, then the boards.
      </p>
      <Button size="sm" className="mt-4 gap-1.5" onClick={onAdd}>
        <Plus className="h-4 w-4" /> Add your first mapping
      </Button>
    </div>
  );
}

// ── Configured card ────────────────────────────────────────────────────────
function MappingCard({
  meta,
  cfg,
  tplName,
  onEdit,
  onRemoved,
}: {
  meta: PackageMeta;
  cfg: PackageConfig;
  tplName: Map<string, string>;
  onEdit: () => void;
  onRemoved: () => void;
}) {
  const [isPending, startTransition] = useTransition();
  const boards = cfg.templateIds.map((id) => tplName.get(id)).filter(Boolean) as string[];

  const remove = () => {
    startTransition(async () => {
      await deleteServicePackageConfig({ code: meta.code, packageKey: meta.packageKey });
      onRemoved();
    });
  };

  return (
    <div className="group rounded-xl border border-border/60 bg-card/50 p-4 transition-colors hover:border-border">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-[10px] font-medium uppercase tracking-wide text-muted-foreground">
              {meta.serviceLabel}
            </span>
            <span className="text-[14px] font-semibold">{meta.label}</span>
            {meta.price && (
              <span className="rounded-full bg-primary/12 px-2 py-0.5 text-[11px] font-medium tabular-nums text-primary ring-1 ring-inset ring-primary/25">
                {meta.price}
              </span>
            )}
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-1 opacity-70 transition-opacity group-hover:opacity-100">
          <Button variant="ghost" size="icon" className="h-8 w-8" onClick={onEdit} title="Edit">
            <Pencil className="h-3.5 w-3.5" />
          </Button>
          <Button
            variant="ghost"
            size="icon"
            className="h-8 w-8 text-muted-foreground hover:text-destructive"
            onClick={remove}
            disabled={isPending}
            title="Remove mapping"
          >
            {isPending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Trash2 className="h-3.5 w-3.5" />}
          </Button>
        </div>
      </div>

      {/* Boards */}
      <div className="mt-3 flex flex-wrap items-center gap-1.5">
        <span className="inline-flex items-center gap-1 text-[11px] font-medium text-muted-foreground">
          <LayoutGrid className="h-3 w-3" /> {boards.length} board{boards.length === 1 ? "" : "s"}
        </span>
        {boards.length > 0 && <span className="text-border">·</span>}
        {boards.map((name, i) => (
          <span
            key={i}
            className="inline-flex items-center rounded-md bg-muted/70 px-1.5 py-0.5 text-[11px] font-medium text-foreground/80 ring-1 ring-inset ring-border/60"
          >
            {name}
          </span>
        ))}
      </div>

      {/* Drive */}
      <div className="mt-2 flex items-center gap-1.5 text-[11px]">
        {cfg.driveTemplateFolderId ? (
          <span className="inline-flex items-center gap-1 font-medium text-emerald-600 dark:text-emerald-400">
            <FolderCheck className="h-3.5 w-3.5" /> Drive template set
          </span>
        ) : (
          <span className="inline-flex items-center gap-1 text-muted-foreground">
            <FolderX className="h-3.5 w-3.5" /> No Drive template
          </span>
        )}
      </div>
    </div>
  );
}

// ── Add / edit dialog ──────────────────────────────────────────────────────
function ConfigDialog({
  target,
  isNew,
  availableToAdd,
  templateOptions,
  initial,
  onClose,
  onSaved,
}: {
  target: PackageMeta;
  isNew: boolean;
  availableToAdd: PackageMeta[];
  templateOptions: TemplateOption[];
  initial: PackageConfig;
  onClose: () => void;
  onSaved: (meta: PackageMeta, cfg: PackageConfig) => void;
}) {
  // Which package this dialog targets. In add mode it's user-selectable; in edit
  // mode it's fixed to `target`.
  const [sel, setSel] = useState<PackageMeta>(target);
  const [templateIds, setTemplateIds] = useState<string[]>(initial.templateIds);
  const [driveUrl, setDriveUrl] = useState(initial.driveTemplateFolderId ?? "");
  const [search, setSearch] = useState("");
  const [error, setError] = useState("");
  const [isPending, startTransition] = useTransition();

  // Add mode: distinct services with at least one still-unconfigured package.
  const services = useMemo(() => {
    const seen = new Set<string>();
    const out: { code: string; label: string }[] = [];
    for (const p of availableToAdd) {
      if (!seen.has(p.code)) {
        seen.add(p.code);
        out.push({ code: p.code, label: p.serviceLabel });
      }
    }
    return out;
  }, [availableToAdd]);

  const packagesForService = useMemo(
    () => availableToAdd.filter((p) => p.code === sel.code),
    [availableToAdd, sel.code],
  );

  const filteredTemplates = useMemo(() => {
    const q = search.trim().toLowerCase();
    return q ? templateOptions.filter((t) => t.name.toLowerCase().includes(q)) : templateOptions;
  }, [templateOptions, search]);

  const nameById = useMemo(() => {
    const m = new Map<string, string>();
    for (const t of templateOptions) m.set(t.id, t.name);
    return m;
  }, [templateOptions]);

  const toggle = (id: string) =>
    setTemplateIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));

  const pickService = (code: string) => {
    const first = availableToAdd.find((p) => p.code === code);
    if (first) setSel(first);
  };

  const save = () => {
    setError("");
    startTransition(async () => {
      const res = await upsertServicePackageConfig({
        code: sel.code,
        packageKey: sel.packageKey,
        templateIds,
        driveTemplateUrl: driveUrl.trim() || null,
      });
      if (res.ok) onSaved(sel, { templateIds, driveTemplateFolderId: driveUrl.trim() || null });
      else setError(res.error || "Failed to save");
    });
  };

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="flex max-h-[88vh] flex-col sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>{isNew ? "Add mapping" : `${sel.serviceLabel} · ${sel.label}`}</DialogTitle>
          <DialogDescription>
            Boards and the Drive template below are created automatically when a client
            finishes onboarding for this package.
          </DialogDescription>
        </DialogHeader>

        <div className="min-h-0 flex-1 space-y-5 overflow-y-auto pr-1">
          {/* Step 1 + 2 — only in add mode */}
          {isNew && (
            <>
              <Field label="Service">
                <div className="flex flex-wrap gap-1.5">
                  {services.map((s) => (
                    <button
                      key={s.code}
                      type="button"
                      onClick={() => pickService(s.code)}
                      className={pill(sel.code === s.code)}
                    >
                      {s.label}
                    </button>
                  ))}
                </div>
              </Field>

              <Field label="Package">
                <div className="grid gap-1.5">
                  {packagesForService.map((p) => {
                    const on = sel.packageKey === p.packageKey;
                    return (
                      <button
                        key={p.packageKey}
                        type="button"
                        onClick={() => setSel(p)}
                        className={`flex items-center justify-between gap-3 rounded-lg border px-3 py-2 text-left transition-colors ${
                          on ? "border-primary/50 bg-primary/5" : "border-border hover:bg-muted/50"
                        }`}
                      >
                        <span className="flex items-center gap-2">
                          <span
                            className={`flex h-4 w-4 items-center justify-center rounded-full border ${
                              on ? "border-primary bg-primary text-primary-foreground" : "border-input"
                            }`}
                          >
                            {on && <Check className="h-3 w-3" />}
                          </span>
                          <span className="text-[13px] font-medium">{p.label}</span>
                        </span>
                        {p.price && (
                          <span className="text-[12px] tabular-nums text-muted-foreground">{p.price}</span>
                        )}
                      </button>
                    );
                  })}
                </div>
              </Field>
            </>
          )}

          {/* Step 3 — boards */}
          <Field label={`Boards (${templateIds.length})`} hint="Each becomes a board on the project, in the order picked.">
            {templateIds.length > 0 && (
              <div className="mb-2 flex flex-wrap gap-1.5">
                {templateIds.map((id, i) => (
                  <span
                    key={id}
                    className="inline-flex items-center gap-1 rounded-md bg-primary/10 py-0.5 pl-1.5 pr-1 text-[12px] font-medium text-primary ring-1 ring-inset ring-primary/20"
                  >
                    <span className="tabular-nums opacity-60">{i + 1}.</span>
                    {nameById.get(id) ?? id}
                    <button type="button" onClick={() => toggle(id)} className="rounded p-0.5 hover:bg-primary/20">
                      <X className="h-3 w-3" />
                    </button>
                  </span>
                ))}
              </div>
            )}
            <div className="relative mb-1.5">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
              <Input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search templates…"
                className="h-9 pl-8"
              />
            </div>
            <div className="max-h-52 divide-y divide-border/40 overflow-y-auto rounded-lg border border-border/60">
              {templateOptions.length === 0 ? (
                <p className="p-3 text-xs text-muted-foreground">
                  No project templates yet — create some on the Project templates tab first.
                </p>
              ) : filteredTemplates.length === 0 ? (
                <p className="p-3 text-xs text-muted-foreground">No templates match “{search}”.</p>
              ) : (
                filteredTemplates.map((t) => {
                  const on = templateIds.includes(t.id);
                  const order = templateIds.indexOf(t.id);
                  return (
                    <label
                      key={t.id}
                      className="flex cursor-pointer items-center gap-2.5 px-3 py-2 text-sm hover:bg-muted/40"
                    >
                      <span
                        className={`flex h-4 w-4 shrink-0 items-center justify-center rounded border ${
                          on ? "border-primary bg-primary text-primary-foreground" : "border-input bg-background"
                        }`}
                      >
                        {on && <Check className="h-3 w-3" />}
                      </span>
                      <span className="flex-1 truncate">{t.name}</span>
                      {on && <span className="text-[11px] tabular-nums text-muted-foreground">#{order + 1}</span>}
                      <input type="checkbox" className="sr-only" checked={on} onChange={() => toggle(t.id)} />
                    </label>
                  );
                })
              )}
            </div>
          </Field>

          {/* Step 4 — drive */}
          <Field label="Drive template folder" hint="Copied (with subfolders) into the client's project Drive folder.">
            <Input
              value={driveUrl}
              onChange={(e) => setDriveUrl(e.target.value)}
              placeholder="Paste the Drive folder URL or ID (optional)"
            />
          </Field>

          {error && <p className="text-xs text-destructive">{error}</p>}
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={isPending}>
            Cancel
          </Button>
          <Button onClick={save} disabled={isPending}>
            {isPending ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
            {isNew ? "Add mapping" : "Save changes"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function Field({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return (
    <div>
      <p className="mb-1.5 text-[12px] font-medium uppercase tracking-wide text-muted-foreground">{label}</p>
      {children}
      {hint && <p className="mt-1 text-[11px] text-muted-foreground">{hint}</p>}
    </div>
  );
}

function pill(active: boolean): string {
  return (
    "rounded-full px-3 py-1.5 text-[13px] font-medium ring-1 ring-inset transition-colors " +
    (active
      ? "bg-primary/15 text-primary ring-primary/30"
      : "bg-muted/50 text-muted-foreground ring-border/60 hover:bg-muted")
  );
}
