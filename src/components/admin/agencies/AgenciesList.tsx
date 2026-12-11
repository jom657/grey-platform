"use client";

import { Fragment, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowRight, Building, ChevronRight, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Card, CardContent } from "@/components/ui/card";
import { createAgency } from "@/actions/agencies";
import type { AgencySummary } from "@/lib/agencies/constants";
import { AgencyOnboarding, onboardingProgress, type AgencyOnboardingData } from "@/components/health/AgencyOnboarding";
import { cn } from "@/lib/utils";

export function AgenciesList({
  agencies,
  onboarding,
  canEditOnboarding,
  initialOpen = null,
}: {
  agencies: (AgencySummary & { clientCount: number })[];
  /** Each agency's onboarding (setup checklist + clients x services), by agency id. */
  onboarding: Record<string, AgencyOnboardingData>;
  canEditOnboarding: boolean;
  /** An agency to show expanded on load (`?open=<id>`, from Health's "and N more"). */
  initialOpen?: string | null;
}) {
  const router = useRouter();
  const [open, setOpen] = useState<Set<string>>(() => new Set(initialOpen ? [initialOpen] : []));
  const [onlyMissing, setOnlyMissing] = useState(false);
  const toggleRow = (id: string) =>
    setOpen((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    start(async () => {
      const r = await createAgency({ name, brandName: name });
      if (!r.ok) {
        setError(r.error);
        return;
      }
      router.push(`/admin/agencies/${r.id}`);
    });
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <span className="inline-flex h-9 w-9 items-center justify-center rounded-xl bg-primary/12 text-primary ring-1 ring-inset ring-primary/20 sm:h-11 sm:w-11">
            <Building className="h-5 w-5" />
          </span>
          <div>
            <h1 className="text-2xl font-bold tracking-tight">Agencies</h1>
            <p className="text-sm text-muted-foreground">
              Every client belongs to an agency, and only ever sees that agency&apos;s brand.
            </p>
          </div>
        </div>
        {!adding && (
          <Button onClick={() => setAdding(true)}>
            <Plus className="mr-1.5 h-4 w-4" />
            Add agency
          </Button>
        )}
      </div>

      {adding && (
        <Card className="!py-0">
          <CardContent className="p-4">
            <form onSubmit={submit} className="flex flex-wrap items-end gap-3">
              <div className="min-w-64 flex-1 space-y-1.5">
                <Label htmlFor="agency-name">Agency name</Label>
                <Input
                  id="agency-name"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Kogan LLC"
                  autoFocus
                />
              </div>
              <Button type="submit" disabled={pending || !name.trim()}>
                {pending ? "Creating..." : "Create agency"}
              </Button>
              <Button type="button" variant="ghost" onClick={() => setAdding(false)}>
                Cancel
              </Button>
            </form>
            {error && <p className="mt-2 text-sm text-destructive">{error}</p>}
          </CardContent>
        </Card>
      )}

      <label className="flex w-fit items-center gap-2 text-sm text-foreground">
        <input
          type="checkbox"
          checked={onlyMissing}
          onChange={(e) => setOnlyMissing(e.target.checked)}
          className="size-4 accent-primary"
        />
        In expanded agencies, only show clients with something missing
      </label>

      <Card className="!py-0 overflow-hidden">
        {/* Its own scroll area once the list outgrows the screen; the header stays put. */}
        <div className="max-h-[calc(100dvh-16rem)] min-h-0 overflow-y-auto overscroll-contain">
          <table className="w-full text-sm">
            <thead className="sticky top-0 z-10 bg-card">
              <tr className="border-b border-border/60 text-left text-xs uppercase tracking-wide text-muted-foreground">
                <th className="bg-card px-4 py-3 font-medium">Agency</th>
                <th className="bg-card px-4 py-3 font-medium">Onboarding</th>
                <th className="bg-card px-4 py-3 text-right font-medium">Clients</th>
                <th className="w-10 bg-card px-4 py-3" />
              </tr>
            </thead>
            <tbody>
              {agencies.map((a) => {
                const ob = onboarding[a.id];
                const progress = ob ? onboardingProgress(ob) : null;
                const isOpen = open.has(a.id);
                const detailId = `agency-onboarding-${a.id}`;
                return (
                  <Fragment key={a.id}>
                    <tr id={`agency-${a.id}`} className={cn("scroll-mt-4 border-b border-border/40 hover:bg-muted/50", isOpen && "bg-muted/30")}>
                      <td className="px-4 py-3 font-medium">
                        <div className="flex items-center gap-1.5">
                          {ob ? (
                            <button
                              type="button"
                              onClick={() => toggleRow(a.id)}
                              aria-expanded={isOpen}
                              aria-controls={detailId}
                              aria-label={`${isOpen ? "Hide" : "Show"} ${a.name} onboarding`}
                              className="-ml-1.5 inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-muted-foreground outline-none transition-colors hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-primary/50"
                            >
                              <ChevronRight className={cn("h-4 w-4 transition-transform", isOpen && "rotate-90")} />
                            </button>
                          ) : (
                            <span aria-hidden className="-ml-1.5 w-7 shrink-0" />
                          )}
                          <Link href={`/admin/agencies/${a.id}`} prefetch={false} className="hover:underline">
                            {a.name}
                          </Link>
                        </div>
                      </td>
                      <td
                        className={cn(
                          "px-4 py-3 tabular-nums",
                          progress?.complete ? "text-emerald-700 dark:text-emerald-400" : "text-muted-foreground",
                        )}
                      >
                        {progress?.text ?? "–"}
                      </td>
                      <td className="px-4 py-3 text-right tabular-nums">{a.clientCount}</td>
                      <td className="px-4 py-3 text-muted-foreground">
                        <Link href={`/admin/agencies/${a.id}`} prefetch={false} aria-label={`Open ${a.name}`}>
                          <ArrowRight className="h-4 w-4" />
                        </Link>
                      </td>
                    </tr>
                    {ob && isOpen && (
                      <tr id={detailId} className="border-b border-border/40 bg-muted/20">
                        <td colSpan={4} className="py-3">
                          {/* w-0 min-w-full: the detail takes the row's width instead of widening the list,
                              so its own table scrolls sideways on narrow screens. */}
                          <div className="w-0 min-w-full">
                            <AgencyOnboarding agency={ob} canEdit={canEditOnboarding} onlyMissing={onlyMissing} />
                          </div>
                        </td>
                      </tr>
                    )}
                  </Fragment>
                );
              })}
            </tbody>
          </table>
        </div>
      </Card>
    </div>
  );
}
