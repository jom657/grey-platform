"use client";

import { useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowRight, Building, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Card, CardContent } from "@/components/ui/card";
import { createAgency } from "@/actions/agencies";
import type { AgencySummary } from "@/lib/agencies/constants";
import { AgencyKindPill } from "./AgencyKindPill";

export function AgenciesList({
  agencies,
}: {
  agencies: (AgencySummary & { clientCount: number })[];
}) {
  const router = useRouter();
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
              Every client belongs to an agency. White label agencies stay hidden from their clients.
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

      <Card className="!py-0 overflow-hidden">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-border/60 text-left text-xs uppercase tracking-wide text-muted-foreground">
              <th className="px-4 py-3 font-medium">Agency</th>
              <th className="px-4 py-3 font-medium">Type</th>
              <th className="px-4 py-3 text-right font-medium">Clients</th>
              <th className="w-10 px-4 py-3" />
            </tr>
          </thead>
          <tbody>
            {agencies.map((a) => (
              <tr key={a.id} className="border-b border-border/40 last:border-0 hover:bg-muted/50">
                <td className="px-4 py-3 font-medium">
                  <Link href={`/admin/agencies/${a.id}`} className="hover:underline">
                    {a.name}
                  </Link>
                </td>
                <td className="px-4 py-3">
                  <AgencyKindPill kind={a.kind} />
                </td>
                <td className="px-4 py-3 text-right tabular-nums">{a.clientCount}</td>
                <td className="px-4 py-3 text-muted-foreground">
                  <Link href={`/admin/agencies/${a.id}`} aria-label={`Open ${a.name}`}>
                    <ArrowRight className="h-4 w-4" />
                  </Link>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </Card>
    </div>
  );
}
