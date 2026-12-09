"use client";

import { useState, useTransition } from "react";
import { AlertTriangle, SlidersHorizontal } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { setAgencyFeatures, type AgencyDetail } from "@/actions/agencies";
import {
  TOOL_FEATURES,
  TOOL_FEATURE_LABELS,
  MAP_GRID_FEATURE,
  RUN_NOW_TOOLS,
  RUN_NOW_TOOL_FEATURE,
  runNowPermission,
  NO_HOUSE_EXEMPTION,
  automationFeature,
  missingLoginFor,
  type RunNowTool,
  type ToolFeature,
} from "@/lib/agencies/constants";
import { SectionHeader } from "./SectionHeader";

const TOOL_DESCRIPTIONS: Record<ToolFeature, string> = {
  "tool:lsa": "Replies and follow-ups for Local Services leads",
  "tool:gbp": "Posts, review replies and photos on Google",
  "tool:content": "Blog ideas and posts",
  "tool:seo-fixes": "Title, meta and schema fixes for existing pages",
  "tool:photos": "Picks and publishes the client's new photos",
  "tool:video": "Edits videos from Drive files",
  "tool:vault": "Client logins, kept in Vaultwarden",
  "tool:analytics": "Search Console, GA4, Ads, GBP, Facebook, CallRail and HighLevel reporting",
  "tool:tasks": "Shared client projects with sub-projects in the agency portal",
  "tool:map-grids": "Google Maps rank grid scans, monthly and on demand (paid per scan)",
};

const RUN_NOW_BY_FEATURE = new Map<string, RunNowTool>(RUN_NOW_TOOLS.map((t) => [RUN_NOW_TOOL_FEATURE[t], t]));

/** A copy of `prev` with `feature` switched on or off. */
export function toggleFeature(prev: ReadonlySet<string>, feature: string, on: boolean): Set<string> {
  const next = new Set(prev);
  if (on) next.add(feature);
  else next.delete(feature);
  return next;
}

function FeatureRow({
  id,
  label,
  description,
  warning,
  note,
  checked,
  onChange,
  nested,
}: {
  id: string;
  label: string;
  description?: string;
  warning?: string | null;
  note?: string | null;
  checked: boolean;
  onChange: (checked: boolean) => void;
  nested?: boolean;
}) {
  return (
    <div
      className={`-mx-2 flex items-center gap-4 rounded-lg px-2 py-2 transition-colors hover:bg-muted/40 ${
        nested ? "ml-4 min-h-[44px] border-l border-border/60 pl-4" : "min-h-[56px]"
      }`}
    >
      <Label htmlFor={id} className="block min-w-0 flex-1 cursor-pointer font-normal">
        <span className="block text-[13.5px] font-semibold leading-tight">{label}</span>
        {description && (
          <span className="mt-1 block text-xs leading-snug text-muted-foreground">{description}</span>
        )}
        {note && <span className="mt-1 block text-xs tabular-nums leading-snug text-foreground/80">{note}</span>}
        {warning && (
          <span className="mt-1 flex items-start gap-1.5 text-xs leading-snug text-amber-700 dark:text-amber-300">
            <AlertTriangle className="mt-px h-3 w-3 shrink-0" />
            {warning}
          </span>
        )}
      </Label>
      <Switch id={id} checked={checked} onCheckedChange={onChange} />
    </div>
  );
}

function GroupHeading({ title, on, total }: { title: string; on: number; total: number }) {
  return (
    <div className="mb-1 flex items-baseline justify-between gap-3">
      <h3 className="text-[13px] font-semibold tracking-tight">{title}</h3>
      <span className="text-xs tabular-nums text-muted-foreground">
        {on} of {total} on
      </span>
    </div>
  );
}

export function AgencyFeatures({ agency }: { agency: AgencyDetail }) {
  const [features, setFeatures] = useState(() => new Set(agency.features));
  const [saved, setSaved] = useState(() => new Set(agency.features));
  const [pending, start] = useTransition();

  const dirty = features.size !== saved.size || [...features].some((f) => !saved.has(f));
  const working: string[] = agency.connections.filter((c) => c.status !== "BROKEN").map((c) => c.service);
  // Work on the platform grey account still runs.
  working.push(...agency.onPlatform);
  // The house agency has every feature already; it only chooses the paid ones.
  const isHouse = agency.kind === "HOUSE";
  const tools = TOOL_FEATURES.filter((f) => !isHouse || NO_HOUSE_EXEMPTION.includes(f));
  const toolsOn = tools.filter((f) => features.has(f)).length;
  const automationsOn = agency.automations.filter((a) => features.has(automationFeature(a.key))).length;
  const spend = agency.mapGridSpend;
  const spendNote = `Map grid scans this month: $${spend.usd.toFixed(2)} (${spend.scans} ${spend.scans === 1 ? "scan" : "scans"})`;

  function toggle(feature: string, on: boolean) {
    setFeatures((prev) => toggleFeature(prev, feature, on));
  }

  function save() {
    start(async () => {
      const r = await setAgencyFeatures(agency.id, [...features]);
      if (r.ok) {
        setSaved(new Set(features));
        toast.success("Features saved");
      } else {
        toast.error(r.error);
      }
    });
  }

  return (
    <Card className="!gap-0 !py-0 overflow-hidden">
      <SectionHeader
        icon={SlidersHorizontal}
        title="Features"
        subtitle={
          isHouse
            ? "The house agency has every feature except these paid ones, which are off until you turn them on."
            : "What this agency's clients can use. Turning something off also stops its scheduled runs."
        }
      />
      <div className="grid gap-x-10 gap-y-6 p-5 lg:grid-cols-2">
        <div>
          <GroupHeading title="Tools" on={toolsOn} total={tools.length} />
          {tools.map((f) => {
            const login = features.has(f) ? missingLoginFor(f, working) : null;
            const runTool = RUN_NOW_BY_FEATURE.get(f);
            return (
              <div key={f}>
                <FeatureRow
                  id={`feature-${f}`}
                  label={TOOL_FEATURE_LABELS[f]}
                  description={TOOL_DESCRIPTIONS[f]}
                  note={f === MAP_GRID_FEATURE ? spendNote : null}
                  warning={login && `Won't run until the ${login} is connected.`}
                  checked={features.has(f)}
                  onChange={(on) => toggle(f, on)}
                />
                {runTool && features.has(f) && (
                  <FeatureRow
                    nested
                    id={`run-${runTool}`}
                    label="Agency can press Run now"
                    checked={features.has(runNowPermission(runTool))}
                    onChange={(on) => toggle(runNowPermission(runTool), on)}
                  />
                )}
              </div>
            );
          })}
        </div>
        {!isHouse && (
          <div>
          <GroupHeading title="Automations" on={automationsOn} total={agency.automations.length} />
          {agency.automations.map((a) => (
            <FeatureRow
              key={a.key}
              id={`feature-${a.key}`}
              label={a.name}
              checked={features.has(automationFeature(a.key))}
              onChange={(on) => toggle(automationFeature(a.key), on)}
            />
          ))}
          </div>
        )}
      </div>
      <div className="flex items-center justify-end gap-3 border-t border-border/50 px-5 py-3">
        {dirty && <p className="text-xs text-muted-foreground">You have unsaved changes</p>}
        <Button type="button" size="sm" disabled={pending || !dirty} onClick={save}>
          {pending ? "Saving..." : "Save features"}
        </Button>
      </div>
    </Card>
  );
}
