"use client";

// Local post settings for one client (content source, cadence, image and call-to-action, publishing).
// The team's Posts tab and the portal's settings sheet share it; the Drive photo folder is team-only
// and shows (and saves) only when host is "team".
import { useState, useTransition } from "react";
import { toast } from "sonner";
import { ImageIcon, Megaphone, Settings2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import type { GbpConfigInput } from "@/lib/gbp/config";
import type { GbpAutomationConfig } from "@prisma/client";
import { POST_CADENCES, POST_CTAS, POST_STRATEGIES, SettingsSection, Toggle, type GbpHost, type GbpSaveResult } from "./gbp-ui";

export type GbpPostSettingsActions = {
  save: (clientId: string, patch: Partial<GbpConfigInput>) => Promise<GbpSaveResult>;
};

export function PostSettings({ clientId, config, actions, host, readOnly, onSaved }: {
  clientId: string;
  config: GbpAutomationConfig;
  actions: GbpPostSettingsActions;
  host: GbpHost;
  readOnly?: boolean;
  onSaved?: () => void;
}) {
  const [saving, startSaving] = useTransition();
  const topicsBlob = config.postTopics as { topics?: string[]; cursor?: number } | null;
  const [pf, setPf] = useState({
    postsEnabled: config.postsEnabled,
    postAutoPublish: config.postAutoPublish,
    postContentStrategy: config.postContentStrategy,
    postCadence: config.postCadence,
    postDriveFolderId: config.postDriveFolderId ?? "",
    postCtaType: config.postCtaType,
    postCtaUrl: config.postCtaUrl ?? "",
    postInstructions: config.postInstructions ?? "",
    postTopicsText: Array.isArray(topicsBlob?.topics) ? topicsBlob!.topics!.join("\n") : "",
  });
  function setField<K extends keyof typeof pf>(k: K, v: (typeof pf)[K]) { setPf((f) => ({ ...f, [k]: v })); }
  const team = host === "team";

  function savePostConfig() {
    startSaving(async () => {
      const topics = pf.postTopicsText.split("\n").map((s) => s.trim()).filter(Boolean);
      const res = await actions.save(clientId, {
        postsEnabled: pf.postsEnabled,
        postAutoPublish: pf.postAutoPublish,
        postContentStrategy: pf.postContentStrategy,
        postCadence: pf.postCadence,
        ...(team ? { postDriveFolderId: pf.postDriveFolderId || null } : {}),
        postCtaType: pf.postCtaType,
        postCtaUrl: pf.postCtaUrl || null,
        postInstructions: pf.postInstructions || null,
        postTopics:
          pf.postContentStrategy === "TOPIC_CALENDAR"
            ? { topics, cursor: topicsBlob?.cursor ?? 0 }
            : ((config.postTopics as GbpConfigInput["postTopics"]) ?? null),
      });
      if (!res.ok) { toast.error(res.error); return; }
      toast.success("Post settings saved");
      onSaved?.();
    });
  }

  return (
    <fieldset disabled={readOnly} className="space-y-4 min-w-0">
      <SettingsSection title="Local posts automation" icon={Megaphone}>
        <Toggle label="Posts enabled" checked={pf.postsEnabled} onChange={(v) => setField("postsEnabled", v)} hint="Draft posts on a schedule for this client. Fully independent of review automation." />
        <div className="pt-3">
          <p className="text-[12.5px] font-medium mb-1.5">Content source</p>
          <div className="flex gap-1.5 flex-wrap">
            {POST_STRATEGIES.map(([k, label]) => (
              <button key={k} type="button" onClick={() => setField("postContentStrategy", k)}
                className={`rounded-lg px-3 py-1.5 text-[11.5px] font-medium ring-1 ring-inset transition-colors ${pf.postContentStrategy === k ? "bg-emerald-500/12 text-emerald-600 dark:text-emerald-400 ring-emerald-500/30" : "text-muted-foreground ring-border/50 hover:bg-muted/50"}`}>{label}</button>
            ))}
          </div>
        </div>
        <div className="pt-3">
          <p className="text-[12.5px] font-medium mb-1.5">Cadence</p>
          <div className="flex gap-1.5 flex-wrap">
            {POST_CADENCES.map(([k, label]) => (
              <button key={k} type="button" onClick={() => setField("postCadence", k)}
                className={`rounded-lg px-3 py-1.5 text-[11.5px] font-medium ring-1 ring-inset transition-colors ${pf.postCadence === k ? "bg-emerald-500/12 text-emerald-600 dark:text-emerald-400 ring-emerald-500/30" : "text-muted-foreground ring-border/50 hover:bg-muted/50"}`}>{label}</button>
            ))}
          </div>
        </div>
        {pf.postContentStrategy === "TOPIC_CALENDAR" && (
          <div className="pt-3">
            <label className="text-[12.5px] text-muted-foreground">Topics (one per line)</label>
            <Textarea value={pf.postTopicsText} onChange={(e) => setField("postTopicsText", e.target.value)} rows={4} placeholder={"Spring gutter cleaning special\nWhy seamless gutters last longer"} className="mt-1 text-[13px]" />
          </div>
        )}
      </SettingsSection>

      <SettingsSection title="Image & call-to-action" icon={ImageIcon}>
        <div className="space-y-2.5">
          {team && (
            <div>
              <label className="text-[12.5px] text-muted-foreground">Drive photo folder ID</label>
              <Input value={pf.postDriveFolderId} onChange={(e) => setField("postDriveFolderId", e.target.value)} placeholder="Google Drive folder id with the client's job photos" className="mt-1 h-9 text-[13px]" />
              <p className="mt-1 text-[11.5px] text-muted-foreground">The team drops real job photos here; each post pulls an unused one. No image available → the post waits in the queue (never posts text-only).</p>
            </div>
          )}
          <div className="grid sm:grid-cols-2 gap-2.5">
            <div>
              <label className="text-[12.5px] text-muted-foreground">CTA button</label>
              <div className="mt-1 flex gap-1.5 flex-wrap">
                {POST_CTAS.map((c) => (
                  <button key={c} type="button" onClick={() => setField("postCtaType", c)} className={`rounded-lg px-2.5 py-1 text-[11px] font-medium ring-1 ring-inset transition-colors ${pf.postCtaType === c ? "bg-emerald-500/12 text-emerald-600 dark:text-emerald-400 ring-emerald-500/30" : "text-muted-foreground ring-border/50 hover:bg-muted/50"}`}>{c.replace("_", " ")}</button>
                ))}
              </div>
            </div>
            <div>
              <label className="text-[12.5px] text-muted-foreground">CTA link</label>
              <Input value={pf.postCtaUrl} onChange={(e) => setField("postCtaUrl", e.target.value)} placeholder="https://client-site.com" className="mt-1 h-9 text-[13px]" />
            </div>
          </div>
          <div>
            <label className="text-[12.5px] text-muted-foreground">Style / instructions</label>
            <Textarea value={pf.postInstructions} onChange={(e) => setField("postInstructions", e.target.value)} rows={2} placeholder="Mention the service area. Keep it friendly and local." className="mt-1 text-[13px]" />
          </div>
        </div>
      </SettingsSection>

      <SettingsSection title="Publishing" icon={Settings2}>
        <Toggle label="Auto-publish (fully automatic)" checked={pf.postAutoPublish} onChange={(v) => setField("postAutoPublish", v)} hint="Publish drafts straight to Google on schedule, skipping the queue. Leave off to review every post." />
        {pf.postAutoPublish && (
          <p className="mt-1 text-[11.5px] text-amber-600/90 dark:text-amber-400/80 bg-amber-500/[0.07] rounded-lg px-3 py-2 ring-1 ring-inset ring-amber-500/15">
            Fully automatic: posts publish to the live Google listing with no human review. Posts with no available image still fall back to this approval queue.
          </p>
        )}
      </SettingsSection>

      {!readOnly && (
        <div className="flex justify-end pt-1">
          <Button type="button" size="sm" className="h-9 gap-1.5 bg-emerald-600 hover:bg-emerald-500 text-white" disabled={saving} onClick={savePostConfig}>{saving ? "Saving…" : "Save post settings"}</Button>
        </div>
      )}
    </fieldset>
  );
}
