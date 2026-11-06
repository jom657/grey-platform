"use client";

import { useState, useTransition } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { setAgencyFeatures, type AgencyDetail } from "@/actions/agencies";
import { TOOL_FEATURES, TOOL_FEATURE_LABELS, automationFeature } from "@/lib/agencies/constants";

function Option({
  label,
  checked,
  onChange,
}: {
  label: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
}) {
  return (
    <label className="flex items-center gap-2 text-sm">
      <input
        type="checkbox"
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
        className="h-4 w-4 accent-primary"
      />
      {label}
    </label>
  );
}

export function AgencyFeatures({ agency }: { agency: AgencyDetail }) {
  const [features, setFeatures] = useState(new Set(agency.features));
  const [pending, start] = useTransition();

  function toggle(feature: string, on: boolean) {
    setFeatures((prev) => {
      const next = new Set(prev);
      if (on) next.add(feature);
      else next.delete(feature);
      return next;
    });
  }

  function save() {
    start(async () => {
      const r = await setAgencyFeatures(agency.id, [...features]);
      if (r.ok) toast.success("Features saved");
      else toast.error(r.error);
    });
  }

  return (
    <Card className="!py-0">
      <CardHeader className="p-4 pb-0">
        <CardTitle className="text-base">Features</CardTitle>
      </CardHeader>
      <CardContent className="space-y-4 p-4">
        <p className="text-sm text-muted-foreground">
          What this agency&apos;s clients can use. Turning something off also stops its scheduled runs for them.
        </p>
        <div className="grid gap-6 sm:grid-cols-2">
          <div className="space-y-2">
            <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Tools</p>
            {TOOL_FEATURES.map((f) => (
              <Option
                key={f}
                label={TOOL_FEATURE_LABELS[f]}
                checked={features.has(f)}
                onChange={(on) => toggle(f, on)}
              />
            ))}
          </div>
          <div className="space-y-2">
            <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Automations</p>
            {agency.automations.map((a) => (
              <Option
                key={a.key}
                label={a.name}
                checked={features.has(automationFeature(a.key))}
                onChange={(on) => toggle(automationFeature(a.key), on)}
              />
            ))}
          </div>
        </div>
        <div className="flex justify-end">
          <Button type="button" disabled={pending} onClick={save}>
            {pending ? "Saving..." : "Save features"}
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}
