"use client";

import { useState, useTransition } from "react";
import Link from "next/link";
import { AlertTriangle, SlidersHorizontal } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { setAgencyFeatures, type AgencyDetail } from "@/actions/agencies";
import { settingsTabHref } from "@/lib/portal/settings-tabs";
import {
  TOOL_FEATURES,
  TOOL_FEATURE_LABELS,
  TOOL_HREF_FEATURE,
  MAP_GRID_FEATURE,
  RUN_NOW_TOOLS,
  RUN_NOW_TOOL_FEATURE,
  runNowPermission,
  automationFeature,
  missingLoginFor,
  missingLoginServiceFor,
  type RunNowTool,
  type ToolFeature,
} from "@/lib/agencies/constants";
import { isPathHidden } from "@/lib/platform/modules";
import { AGENTS_FEATURE, RUNNABLE_AGENT_KEYS, agentFeatureKey } from "@/lib/agency-agents/features";
import { AGENT_LABELS } from "@/lib/agency-agents/brain-profile";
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
  "tool:ai-visibility": "Monthly check of whether ChatGPT, Gemini and Google AI Mode recommend each client (paid per check)",
};

const AGENT_DESCRIPTIONS: Record<(typeof RUNNABLE_AGENT_KEYS)[number], string> = {
  seo: "Audits, local SEO plans and fixes for a client's site and profile",
  content: "Blog posts, social posts and page copy in the client's voice",
  ads: "Google Ads reviews, search term clean-up and campaign ideas",
};

export const CONTACT_MANAGER = "Contact your account manager to add this";

const RUN_NOW_BY_FEATURE = new Map<string, RunNowTool>(RUN_NOW_TOOLS.map((t) => [RUN_NOW_TOOL_FEATURE[t], t]));

const TOOL_HREF = new Map<string, string>(Object.entries(TOOL_HREF_FEATURE).map(([href, f]) => [f, href]));

/** The tools whose page isn't on a module hidden platform-wide (Photos, Video editor, Vault while off). */
export function visibleTools(enabledModules: readonly string[]): ToolFeature[] {
  return TOOL_FEATURES.filter((f) => {
    const href = TOOL_HREF.get(f);
    return !href || !isPathHidden(href, enabledModules);
  });
}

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
  readOnly,
  connectHref,
}: {
  id: string;
  label: string;
  description?: string;
  warning?: string | null;
  note?: string | null;
  checked: boolean;
  onChange: (checked: boolean) => void;
  nested?: boolean;
  /** The agency's own view: no switch, just whether it is on. */
  readOnly?: boolean;
  /** With `warning`, a Connect link to the Connected accounts tab. */
  connectHref?: string | null;
}) {
  return (
    <div
      className={`-mx-2 flex items-center gap-4 rounded-lg px-2 py-2 transition-colors hover:bg-muted/40 ${
        nested ? "ml-4 min-h-[44px] border-l border-border/60 pl-4" : "min-h-[56px]"
      }`}
    >
      <Label htmlFor={id} className={`block min-w-0 flex-1 font-normal ${readOnly ? "" : "cursor-pointer"}`}>
        <span className="block text-[13.5px] font-semibold leading-tight">{label}</span>
        {description && (
          <span className="mt-1 block text-xs leading-snug text-muted-foreground">{description}</span>
        )}
        {note && <span className="mt-1 block text-xs tabular-nums leading-snug text-foreground/80">{note}</span>}
        {warning && (
          <span className="mt-1 flex items-start gap-1.5 text-xs leading-snug text-amber-700 dark:text-amber-300">
            <AlertTriangle className="mt-px h-3 w-3 shrink-0" />
            {warning}
            {connectHref && (
              <Link href={connectHref} className="ml-1 font-semibold underline underline-offset-2">
                Connect
              </Link>
            )}
          </span>
        )}
        {readOnly && !checked && (
          <span className="mt-1 block text-xs leading-snug text-muted-foreground">{CONTACT_MANAGER}</span>
        )}
      </Label>
      {readOnly ? (
        <span className="shrink-0 text-xs font-medium text-muted-foreground">{checked ? "On" : "Off"}</span>
      ) : (
        <Switch id={id} checked={checked} onCheckedChange={onChange} />
      )}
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

export type AgencyFeaturesData = Pick<AgencyDetail, "id" | "features" | "onPlatform" | "automations"> & {
  connections: { service: string; status: string }[];
  mapGridSpend?: AgencyDetail["mapGridSpend"];
};

/**
 * `host: "portal"` is the read-only view (an agency viewer, or a team MEMBER): no switches, no
 * spend, no Save, and no tools on modules hidden platform-wide (`enabledModules`, from the server).
 * An agency viewer doesn't see the "Agency can press Run now" rows (spec §6.4); team viewers do.
 */
export function AgencyFeatures({
  agency,
  host = "team",
  viewer = "team",
  enabledModules,
}: {
  agency: AgencyFeaturesData;
  host?: "team" | "portal";
  viewer?: "agency" | "team";
  enabledModules?: readonly string[];
}) {
  const portal = host === "portal";
  const showRunNow = !(portal && viewer === "agency");
  const [features, setFeatures] = useState(() => new Set(agency.features));
  const [saved, setSaved] = useState(() => new Set(agency.features));
  const [pending, start] = useTransition();

  const dirty = features.size !== saved.size || [...features].some((f) => !saved.has(f));
  const working: string[] = agency.connections.filter((c) => c.status !== "BROKEN").map((c) => c.service);
  // Work on the platform grey account still runs.
  working.push(...agency.onPlatform);
  // Every agency, the house agency included, chooses from the same list.
  const tools = portal && enabledModules ? visibleTools(enabledModules) : TOOL_FEATURES;
  const toolsOn = tools.filter((f) => features.has(f)).length;
  const automationsOn = agency.automations.filter((a) => features.has(automationFeature(a.key))).length;
  const agentsOn = RUNNABLE_AGENT_KEYS.filter((k) => features.has(agentFeatureKey(k))).length;
  const spend = agency.mapGridSpend;
  // Our costs are never shown to the agency.
  const spendNote = !portal && spend ? `Map grid scans this month: $${spend.usd.toFixed(2)} (${spend.scans} ${spend.scans === 1 ? "scan" : "scans"})` : null;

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
          portal
            ? "What your clients can use. Your account manager changes this."
            : "What this agency's clients can use. Turning something off also stops its scheduled runs."
        }
      />
      <div className="grid gap-x-10 gap-y-6 p-5 lg:grid-cols-2">
        <div>
          <GroupHeading title="Tools" on={toolsOn} total={tools.length} />
          {tools.map((f) => {
            const login = features.has(f) ? missingLoginFor(f, working) : null;
            const loginService = login ? missingLoginServiceFor(f) : null;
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
                  readOnly={portal}
                  connectHref={portal && loginService ? settingsTabHref("accounts", loginService) : null}
                />
                {showRunNow && runTool && features.has(f) && (
                  <FeatureRow
                    nested
                    id={`run-${runTool}`}
                    label="Agency can press Run now"
                    checked={features.has(runNowPermission(runTool))}
                    onChange={(on) => toggle(runNowPermission(runTool), on)}
                    readOnly={portal}
                  />
                )}
              </div>
            );
          })}
        </div>
        <div>
          <GroupHeading title="Automations" on={automationsOn} total={agency.automations.length} />
          {agency.automations.map((a) => (
            <FeatureRow
              key={a.key}
              id={`feature-${a.key}`}
              label={a.name}
              checked={features.has(automationFeature(a.key))}
              onChange={(on) => toggle(automationFeature(a.key), on)}
              readOnly={portal}
            />
          ))}
          <div className="mt-6">
            <GroupHeading title="AI agents" on={agentsOn} total={RUNNABLE_AGENT_KEYS.length} />
            <FeatureRow
              id={`feature-${AGENTS_FEATURE}`}
              label="AI agents"
              description="Chat with agents that work on this agency's clients"
              checked={features.has(AGENTS_FEATURE)}
              onChange={(on) => toggle(AGENTS_FEATURE, on)}
              readOnly={portal}
            />
            {RUNNABLE_AGENT_KEYS.map((k) => (
              <FeatureRow
                key={k}
                nested
                id={`feature-${agentFeatureKey(k)}`}
                label={AGENT_LABELS[k]}
                description={AGENT_DESCRIPTIONS[k]}
                checked={features.has(agentFeatureKey(k))}
                onChange={(on) => toggle(agentFeatureKey(k), on)}
                readOnly={portal}
              />
            ))}
          </div>
        </div>
      </div>
      {!portal && (
        <div className="flex items-center justify-end gap-3 border-t border-border/50 px-5 py-3">
          {dirty && <p className="text-xs text-muted-foreground">You have unsaved changes</p>}
          <Button type="button" size="sm" disabled={pending || !dirty} onClick={save}>
            {pending ? "Saving..." : "Save features"}
          </Button>
        </div>
      )}
    </Card>
  );
}
