"use client";

// Per-package provisioning mapping (Service Setup tab on /templates). For every
// service package, the team picks the ordered boards (project templates) to
// create and a Drive template folder to copy on onboarding completion.

import { useState, useTransition } from "react";
import type { ServiceCode } from "@prisma/client";
import {
  SERVICE_ORDER,
  getPackages,
  SERVICE_META,
  formatServicePrice,
} from "@/lib/onboarding/catalog";
import { upsertServicePackageConfig } from "@/actions/service-config";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Check, Loader2 } from "lucide-react";

interface TemplateOption {
  id: string;
  name: string;
}
interface PackageConfig {
  templateIds: string[];
  driveTemplateFolderId: string | null;
}

export function ServiceSetupPanel({
  templateOptions,
  initialConfigs,
}: {
  templateOptions: TemplateOption[];
  initialConfigs: Record<string, PackageConfig>;
}) {
  return (
    <div className="space-y-8">
      {templateOptions.length === 0 && (
        <p className="rounded-lg border border-border/60 bg-muted/30 p-3 text-sm text-muted-foreground">
          No project templates yet — create some on the <strong>Project templates</strong> tab
          first, then map them to packages here.
        </p>
      )}

      {SERVICE_ORDER.map((code) => {
        const pkgs = getPackages(code);
        if (pkgs.length === 0) return null;
        return (
          <section key={code} className="space-y-3">
            <h2 className="text-[13px] font-semibold uppercase tracking-wide text-muted-foreground">
              {SERVICE_META[code].label}
            </h2>
            <div className="space-y-3">
              {pkgs.map((pkg) => (
                <PackageConfigRow
                  key={pkg.key}
                  code={code}
                  packageKey={pkg.key}
                  label={pkg.label}
                  price={formatServicePrice(code, pkg.key)}
                  templateOptions={templateOptions}
                  initial={
                    initialConfigs[`${code}:${pkg.key}`] ?? {
                      templateIds: [],
                      driveTemplateFolderId: null,
                    }
                  }
                />
              ))}
            </div>
          </section>
        );
      })}
    </div>
  );
}

function PackageConfigRow({
  code,
  packageKey,
  label,
  price,
  templateOptions,
  initial,
}: {
  code: ServiceCode;
  packageKey: string;
  label: string;
  price: string;
  templateOptions: TemplateOption[];
  initial: PackageConfig;
}) {
  const [templateIds, setTemplateIds] = useState<string[]>(initial.templateIds);
  const [driveUrl, setDriveUrl] = useState(initial.driveTemplateFolderId ?? "");
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState("");
  const [isPending, startTransition] = useTransition();

  const toggle = (id: string) => {
    setSaved(false);
    setTemplateIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id],
    );
  };

  const save = () => {
    setError("");
    setSaved(false);
    startTransition(async () => {
      const res = await upsertServicePackageConfig({
        code,
        packageKey,
        templateIds,
        driveTemplateUrl: driveUrl.trim() || null,
      });
      if (res.ok) {
        setSaved(true);
        setTimeout(() => setSaved(false), 2500);
      } else {
        setError(res.error || "Failed to save");
      }
    });
  };

  return (
    <div className="rounded-xl border border-border/60 bg-card/50 p-4">
      <div className="mb-3 flex items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <span className="text-[14px] font-medium">{label}</span>
          {price && (
            <span className="rounded-full bg-primary/12 px-2 py-0.5 text-[11px] font-medium tabular-nums text-primary ring-1 ring-inset ring-primary/25">
              {price}
            </span>
          )}
        </div>
        <Button size="sm" onClick={save} disabled={isPending}>
          {isPending ? (
            <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
          ) : saved ? (
            <Check className="mr-1.5 h-3.5 w-3.5" />
          ) : null}
          {saved ? "Saved" : "Save"}
        </Button>
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        {/* Boards / templates */}
        <div>
          <p className="mb-1.5 text-[12px] font-medium uppercase tracking-wide text-muted-foreground">
            Boards ({templateIds.length})
          </p>
          <div className="max-h-44 divide-y divide-border/40 overflow-y-auto rounded-lg border border-border/60">
            {templateOptions.length === 0 ? (
              <p className="p-3 text-xs text-muted-foreground">No templates yet.</p>
            ) : (
              templateOptions.map((t) => {
                const on = templateIds.includes(t.id);
                const order = templateIds.indexOf(t.id);
                return (
                  <label
                    key={t.id}
                    className="flex cursor-pointer items-center gap-2.5 px-3 py-2 text-sm hover:bg-muted/40"
                  >
                    <span
                      className={`flex h-4 w-4 shrink-0 items-center justify-center rounded border ${
                        on
                          ? "border-primary bg-primary text-primary-foreground"
                          : "border-input bg-background"
                      }`}
                    >
                      {on && <Check className="h-3 w-3" />}
                    </span>
                    <span className="flex-1 truncate">{t.name}</span>
                    {on && (
                      <span className="text-[11px] tabular-nums text-muted-foreground">
                        #{order + 1}
                      </span>
                    )}
                    <input
                      type="checkbox"
                      className="sr-only"
                      checked={on}
                      onChange={() => toggle(t.id)}
                    />
                  </label>
                );
              })
            )}
          </div>
        </div>

        {/* Drive template */}
        <div>
          <p className="mb-1.5 text-[12px] font-medium uppercase tracking-wide text-muted-foreground">
            Drive template folder
          </p>
          <Input
            value={driveUrl}
            onChange={(e) => {
              setSaved(false);
              setDriveUrl(e.target.value);
            }}
            placeholder="Paste the Drive folder URL or ID"
          />
          <p className="mt-1 text-[11px] text-muted-foreground">
            Copied (with subfolders) into the client&apos;s project Drive folder on completion.
          </p>
        </div>
      </div>
      {error && <p className="mt-2 text-xs text-destructive">{error}</p>}
    </div>
  );
}
