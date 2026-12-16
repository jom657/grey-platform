"use client";

import { useState, useTransition } from "react";
import { toast } from "sonner";
import { updateAgencyPlaybook } from "@/actions/agency-playbook";
import { updatePortalAgencyPlaybook } from "@/actions/portal-agency-settings";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import type { AgencyPlaybook } from "@/lib/agencies/playbook";

const FIELDS = [
  { key: "about", label: "About the agency" },
  { key: "voice", label: "House voice" },
  { key: "rules", label: "Rules" },
  { key: "deliverableFormat", label: "Deliverable format" },
  { key: "neverDo", label: "Never do" },
] as const;

export function AgencyPlaybookCard({
  agencyId,
  initial,
  host = "team",
  readOnly = false,
}: {
  agencyId: string;
  initial: AgencyPlaybook | null;
  host?: "team" | "portal";
  readOnly?: boolean;
}) {
  const [values, setValues] = useState({
    about: initial?.about ?? "",
    voice: initial?.voice ?? "",
    rules: initial?.rules ?? "",
    deliverableFormat: initial?.deliverableFormat ?? "",
    neverDo: initial?.neverDo ?? "",
  });
  const [meta, setMeta] = useState({ at: initial?.updatedAt, by: initial?.updatedBy });
  const [pending, start] = useTransition();

  function save() {
    start(async () => {
      const res = host === "portal" ? await updatePortalAgencyPlaybook(values, meta.at ?? null) : await updateAgencyPlaybook(agencyId, values, meta.at ?? null);
      if ("error" in res) {
        toast.error(res.error);
        return;
      }
      setMeta({ at: res.playbook.updatedAt, by: res.playbook.updatedBy });
      toast.success("Playbook saved");
    });
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>Agent playbook</CardTitle>
        <CardDescription>Every AI agent run for {host === "portal" ? "your" : "this agency's"} clients follows this. A client&apos;s Brain overrides it.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {FIELDS.map((f) => (
          <div key={f.key} className="space-y-1.5">
            <Label htmlFor={`playbook-${f.key}`}>{f.label}</Label>
            <Textarea
              id={`playbook-${f.key}`}
              value={values[f.key]}
              maxLength={4000}
              readOnly={readOnly}
              rows={4}
              onChange={(e) => setValues((v) => ({ ...v, [f.key]: e.target.value }))}
            />
          </div>
        ))}
        <div className="flex items-center justify-between gap-3">
          <p className="text-xs text-muted-foreground">
            {meta.at ? `Updated by ${meta.by ?? "Team"} on ${new Date(meta.at).toLocaleDateString()}` : "Not saved yet"}
          </p>
          <Button onClick={save} disabled={pending || readOnly}>
            {pending ? "Saving…" : "Save playbook"}
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}
