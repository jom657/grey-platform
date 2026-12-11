"use client";

import { useState, useTransition, type ComponentType, type ReactNode } from "react";
import Link from "next/link";
import {
  AlertTriangle,
  BarChart3,
  Bot,
  Clapperboard,
  FolderKanban,
  Images,
  KeyRound,
  MapPin,
  Megaphone,
  Newspaper,
  Play,
  SlidersHorizontal,
  Sparkles,
  Star,
  Workflow,
  Wrench,
} from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { cn } from "@/lib/utils";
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

type IconType = ComponentType<{ className?: string }>;

const TOOL_ICONS: Record<ToolFeature, IconType> = {
  "tool:lsa": Megaphone,
  "tool:gbp": Star,
  "tool:content": Newspaper,
  "tool:seo-fixes": Wrench,
  "tool:photos": Images,
  "tool:video": Clapperboard,
  "tool:vault": KeyRound,
  "tool:analytics": BarChart3,
  "tool:tasks": FolderKanban,
  "tool:map-grids": MapPin,
  "tool:ai-visibility": Sparkles,
};

/** On / Off as a status pill, for the read-only view. */
function StatePill({ id, on }: { id: string; on: boolean }) {
  return (
    <span
      id={id}
      className={cn(
        "inline-flex shrink-0 items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-medium leading-none ring-1 ring-inset",
        on ? "bg-[var(--good-soft)] text-good ring-current/25" : "bg-muted text-muted-foreground ring-border",
      )}
    >
      <span className={cn("h-1.5 w-1.5 rounded-full", on ? "bg-current" : "bg-muted-foreground/50")} />
      {on ? "On" : "Off"}
    </span>
  );
}

function Control({
  id,
  checked,
  onChange,
  readOnly,
  size = "default",
}: {
  id: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
  readOnly?: boolean;
  size?: "sm" | "default";
}) {
  if (readOnly) return <StatePill id={id} on={checked} />;
  return <Switch id={id} size={size} checked={checked} onCheckedChange={onChange} />;
}

/** One feature: a tile icon whose colour says on or off, its name and what it does, and its switch. */
function FeatureItem({
  id,
  icon: Icon,
  label,
  description,
  warning,
  note,
  checked,
  onChange,
  readOnly,
  connectHref,
  children,
}: {
  id: string;
  icon: IconType;
  label: string;
  description?: string;
  warning?: string | null;
  note?: string | null;
  checked: boolean;
  onChange: (checked: boolean) => void;
  /** The agency's own view: no switch, just whether it is on. */
  readOnly?: boolean;
  /** With `warning`, a Connect link to the Connected accounts tab. */
  connectHref?: string | null;
  /** Sub-permissions, shown under the description. */
  children?: ReactNode;
}) {
  return (
    <li className="border-t border-border/60 py-4">
      <div className="flex items-start gap-3.5">
        <span
          aria-hidden
          className={cn(
            "flex h-9 w-9 shrink-0 items-center justify-center rounded-xl ring-1 ring-inset transition-colors duration-200",
            checked ? "bg-primary/10 text-primary ring-primary/20" : "bg-muted text-muted-foreground/70 ring-border/70",
          )}
        >
          <Icon className="h-[17px] w-[17px]" />
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex items-start gap-4">
            <Label
              htmlFor={readOnly ? undefined : id}
              className={cn("block min-w-0 flex-1 pt-px font-normal", !readOnly && "cursor-pointer")}
            >
              <span
                className={cn(
                  "block text-[13.5px] font-semibold leading-tight transition-colors duration-200",
                  checked ? "text-foreground" : "text-foreground/60",
                )}
              >
                {label}
              </span>
              {description && (
                <span className="mt-1 block text-xs leading-snug text-muted-foreground">{description}</span>
              )}
            </Label>
            <Control id={id} checked={checked} onChange={onChange} readOnly={readOnly} />
          </div>
          {note && <p className="mt-1.5 text-xs leading-snug text-foreground/80">{note}</p>}
          {warning && (
            <p className="mt-1.5 flex items-start gap-1.5 text-xs leading-snug text-warn">
              <AlertTriangle className="mt-px h-3 w-3 shrink-0" />
              <span>
                {warning}
                {connectHref && (
                  <Link href={connectHref} className="ml-1.5 font-semibold underline underline-offset-2">
                    Connect
                  </Link>
                )}
              </span>
            </p>
          )}
          {readOnly && !checked && (
            <p className="mt-1.5 text-xs leading-snug text-muted-foreground">{CONTACT_MANAGER}</p>
          )}
          {children && (
            <ul className="mt-3 divide-y divide-border/60 rounded-xl bg-muted/50 ring-1 ring-inset ring-border/60">
              {children}
            </ul>
          )}
        </div>
      </div>
    </li>
  );
}

/** A permission that belongs to the feature above it (Run now, one agent). */
function SubPermission({
  id,
  icon: Icon,
  label,
  description,
  checked,
  onChange,
  readOnly,
  muted,
}: {
  id: string;
  icon: IconType;
  label: string;
  description?: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
  readOnly?: boolean;
  /** The parent feature is off, so this has no effect yet. */
  muted?: boolean;
}) {
  return (
    <li className="flex items-center gap-3 px-3 py-2.5">
      <Icon
        aria-hidden
        className={cn("h-3.5 w-3.5 shrink-0", checked && !muted ? "text-primary" : "text-muted-foreground/70")}
      />
      <Label
        htmlFor={readOnly ? undefined : id}
        className={cn("block min-w-0 flex-1 font-normal", !readOnly && "cursor-pointer")}
      >
        <span
          className={cn(
            "block text-[12.5px] font-medium leading-tight",
            checked && !muted ? "text-foreground" : "text-foreground/60",
          )}
        >
          {label}
        </span>
        {description && (
          <span className="mt-0.5 block text-[11.5px] leading-snug text-muted-foreground">{description}</span>
        )}
        {readOnly && !checked && (
          <span className="mt-0.5 block text-[11.5px] leading-snug text-muted-foreground">{CONTACT_MANAGER}</span>
        )}
      </Label>
      <Control id={id} size="sm" checked={checked} onChange={onChange} readOnly={readOnly} />
    </li>
  );
}

function Group({ title, on, total, children }: { title: string; on: number; total: number; children: ReactNode }) {
  return (
    <section aria-label={title}>
      <div className="mb-2 flex items-baseline gap-2.5">
        <h3 className="text-[13.5px] font-semibold tracking-tight">{title}</h3>
        <span className="text-xs tabular-nums text-muted-foreground">
          {on} of {total} on
        </span>
      </div>
      <ul className="grid gap-x-10 lg:grid-cols-2">{children}</ul>
    </section>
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
 * A group with nothing in it (no automations yet) isn't shown.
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
  const agentsEnabled = features.has(AGENTS_FEATURE);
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
      <div className="space-y-7 px-5 pb-3 pt-5">
        <Group title="Tools" on={toolsOn} total={tools.length}>
          {tools.map((f) => {
            const on = features.has(f);
            const login = on ? missingLoginFor(f, working) : null;
            const loginService = login ? missingLoginServiceFor(f) : null;
            const runTool = RUN_NOW_BY_FEATURE.get(f);
            return (
              <FeatureItem
                key={f}
                id={`feature-${f}`}
                icon={TOOL_ICONS[f]}
                label={TOOL_FEATURE_LABELS[f]}
                description={TOOL_DESCRIPTIONS[f]}
                note={f === MAP_GRID_FEATURE ? spendNote : null}
                warning={login && `Won't run until the ${login} is connected.`}
                checked={on}
                onChange={(next) => toggle(f, next)}
                readOnly={portal}
                connectHref={portal && loginService ? settingsTabHref("accounts", loginService) : null}
              >
                {showRunNow && runTool && on && (
                  <SubPermission
                    id={`run-${runTool}`}
                    icon={Play}
                    label="Agency can press Run now"
                    checked={features.has(runNowPermission(runTool))}
                    onChange={(next) => toggle(runNowPermission(runTool), next)}
                    readOnly={portal}
                  />
                )}
              </FeatureItem>
            );
          })}
        </Group>

        {agency.automations.length > 0 && (
          <Group title="Automations" on={automationsOn} total={agency.automations.length}>
            {agency.automations.map((a) => (
              <FeatureItem
                key={a.key}
                id={`feature-${a.key}`}
                icon={Workflow}
                label={a.name}
                checked={features.has(automationFeature(a.key))}
                onChange={(on) => toggle(automationFeature(a.key), on)}
                readOnly={portal}
              />
            ))}
          </Group>
        )}

        <Group title="AI agents" on={agentsOn} total={RUNNABLE_AGENT_KEYS.length}>
          <FeatureItem
            id={`feature-${AGENTS_FEATURE}`}
            icon={Sparkles}
            label="AI agents"
            description="Chat with agents that work on this agency's clients"
            checked={agentsEnabled}
            onChange={(on) => toggle(AGENTS_FEATURE, on)}
            readOnly={portal}
          >
            {RUNNABLE_AGENT_KEYS.map((k) => (
              <SubPermission
                key={k}
                id={`feature-${agentFeatureKey(k)}`}
                icon={Bot}
                label={AGENT_LABELS[k]}
                description={AGENT_DESCRIPTIONS[k]}
                checked={features.has(agentFeatureKey(k))}
                onChange={(on) => toggle(agentFeatureKey(k), on)}
                readOnly={portal}
                muted={!agentsEnabled}
              />
            ))}
          </FeatureItem>
        </Group>
      </div>
      {!portal && (
        <div className="flex items-center justify-end gap-3 border-t border-border/60 px-5 py-3">
          {dirty && <p className="text-xs text-muted-foreground">You have unsaved changes</p>}
          <Button type="button" size="sm" disabled={pending || !dirty} onClick={save}>
            {pending ? "Saving..." : "Save features"}
          </Button>
        </div>
      )}
    </Card>
  );
}
