"use client";

// Review settings for one client (automation, reply voice, alerts). Shared by the team's GBP manager
// (host "team", team actions) and the portal's settings sheet (host "portal", portal actions).
import { useState, useTransition } from "react";
import { toast } from "sonner";
import { MessageSquare, Settings2, Sparkles, Wand2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import type { GbpConfigInput, GbpWhatsappNotify } from "@/lib/gbp/config";
import type { GbpAutomationConfig } from "@prisma/client";
import { DEFAULT_WA, SettingsSection, Toggle, type GbpHost, type GbpSaveResult } from "./gbp-ui";

export type GbpLearnResult =
  | { signature: string | null; replyInstructions: string; sampleSize: number }
  | { error: string };

export type GbpSettingsActions = {
  save: (clientId: string, patch: Partial<GbpConfigInput>) => Promise<GbpSaveResult>;
  learnVoice: (clientId: string) => Promise<GbpLearnResult>;
};

type ReviewFields = Pick<
  GbpConfigInput,
  | "enabled" | "monitorEnabled" | "replyMode" | "autoPostMinStars" | "signature" | "replyInstructions"
  | "alertsEnabled" | "notifyDiscord" | "notifyInApp" | "notifyEmail" | "notifyWhatsapp" | "negativeThreshold" | "timezone"
>;

export function SettingsTab({ clientId, config, actions, host, readOnly, onSaved }: {
  clientId: string;
  config: GbpAutomationConfig;
  actions: GbpSettingsActions;
  /** Which page hosts it. The portal hides Discord alerts (they go to the platform team's Discord). */
  host: GbpHost;
  /** A read-only viewer sees the settings but can't change them. */
  readOnly?: boolean;
  onSaved?: () => void;
}) {
  const wa = (config.notifyWhatsapp as GbpWhatsappNotify | null) ?? DEFAULT_WA;
  // Only the fields this tab shows are saved, so it never overwrites the post settings saved elsewhere.
  const [form, setForm] = useState<ReviewFields>({
    enabled: config.enabled, monitorEnabled: config.monitorEnabled, replyMode: config.replyMode,
    autoPostMinStars: config.autoPostMinStars, signature: config.signature, replyInstructions: config.replyInstructions,
    alertsEnabled: config.alertsEnabled, notifyDiscord: config.notifyDiscord, notifyInApp: config.notifyInApp,
    notifyEmail: config.notifyEmail, notifyWhatsapp: wa, negativeThreshold: config.negativeThreshold, timezone: config.timezone,
  });
  const [saving, startSaving] = useTransition();
  function set<K extends keyof ReviewFields>(k: K, v: ReviewFields[K]) { setForm((f) => ({ ...f, [k]: v })); }
  function setWa<K extends keyof GbpWhatsappNotify>(k: K, v: GbpWhatsappNotify[K]) { setForm((f) => ({ ...f, notifyWhatsapp: { ...(f.notifyWhatsapp ?? DEFAULT_WA), [k]: v } })); }
  function save() {
    startSaving(async () => {
      // The portal never sends Discord alerts (the portal action strips it too).
      const { notifyDiscord, ...rest } = form;
      const res = await actions.save(clientId, host === "team" ? { ...rest, notifyDiscord } : rest);
      if (!res.ok) { toast.error(res.error); return; }
      toast.success("Settings saved");
      onSaved?.();
    });
  }
  const [learning, startLearning] = useTransition();
  function learnVoice() {
    startLearning(async () => {
      const res = await actions.learnVoice(clientId);
      if ("error" in res) { toast.error(res.error); return; }
      set("replyInstructions", res.replyInstructions);
      if (res.signature) set("signature", res.signature); // no consistent sign-off → keep the current one
      toast.success(`Learned from ${res.sampleSize} replies. Review, then Save.`);
    });
  }
  const waCfg = form.notifyWhatsapp ?? DEFAULT_WA;

  return (
    <fieldset disabled={readOnly} className="space-y-4 min-w-0">
      <SettingsSection title="Automation" icon={Settings2}>
        <Toggle label="Enabled" checked={form.enabled} onChange={(v) => set("enabled", v)} hint="Master switch. When off, no replies, alerts or automatic posts run for this client. Posts already scheduled for a date still go out." />
        <Toggle label="Background monitoring" checked={form.monitorEnabled} onChange={(v) => set("monitorEnabled", v)} hint="Poll for new reviews every 15 minutes and alert on new ones." />
        <div className="pt-3">
          <p className="text-[12.5px] font-medium mb-1.5">Reply mode</p>
          <div className="flex gap-1.5 flex-wrap">
            {([["MANUAL", "Manual"], ["AUTO_DRAFT", "Auto-draft"], ["AUTO_POST", "Auto-post"]] as const).map(([m, label]) => (
              <button key={m} type="button" onClick={() => set("replyMode", m)}
                className={`rounded-lg px-3 py-1.5 text-[11.5px] font-medium ring-1 ring-inset transition-colors ${form.replyMode === m ? "bg-emerald-500/12 text-emerald-600 dark:text-emerald-400 ring-emerald-500/30" : "text-muted-foreground ring-border/50 hover:bg-muted/50"}`}>{label}</button>
            ))}
          </div>
          <div className="mt-3 flex items-center gap-2">
            <span className="text-[12.5px] text-muted-foreground">Auto-post only reviews ≥</span>
            <Input type="number" min={1} max={5} value={form.autoPostMinStars} onChange={(e) => set("autoPostMinStars", Math.max(1, Math.min(5, Number(e.target.value) || 4)))} className="h-8 w-16 text-[13px]" />
            <span className="text-[12.5px] text-muted-foreground">★</span>
          </div>
          <p className="mt-2 text-[11.5px] text-amber-600/90 dark:text-amber-400/80 bg-amber-500/[0.07] rounded-lg px-3 py-2 ring-1 ring-inset ring-amber-500/15">Reviews at or below the negative threshold are always held for a manual reply — never auto-posted.</p>
        </div>
      </SettingsSection>

      <SettingsSection title="Reply voice" icon={Sparkles}>
        <div className="space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-muted/40 px-3 py-2 ring-1 ring-inset ring-border/50">
            <p className="text-[12px] text-muted-foreground">Fill these from replies the client wrote on Google themselves.</p>
            <Button type="button" size="sm" variant="outline" className="h-8 gap-1.5 text-[12.5px]" disabled={learning} onClick={learnVoice}>
              <Wand2 className="h-3.5 w-3.5" />{learning ? "Learning…" : "Learn from past replies"}
            </Button>
          </div>
          <div><label className="text-[12.5px] text-muted-foreground">Signature</label><Input value={form.signature ?? ""} onChange={(e) => set("signature", e.target.value || null)} placeholder="— The Founders Team" className="mt-1 h-9 text-[13px]" /></div>
          <div><label className="text-[12.5px] text-muted-foreground">Style / do &amp; don&apos;t rules</label><Textarea value={form.replyInstructions ?? ""} onChange={(e) => set("replyInstructions", e.target.value || null)} rows={3} placeholder="Never mention pricing. Keep it friendly and local." className="mt-1 text-[13px]" /></div>
          <p className="text-[11.5px] text-muted-foreground">Drafts also copy the client&apos;s own past replies automatically. The Client Brain adds brand context.</p>
        </div>
      </SettingsSection>

      <SettingsSection title="Alerts" icon={MessageSquare}>
        <Toggle label="Alerts enabled" checked={form.alertsEnabled} onChange={(v) => set("alertsEnabled", v)} hint="Master switch for all alert channels below." />
        <div className="mt-1 grid sm:grid-cols-2 gap-x-4">
          <Toggle label="In-app" checked={form.notifyInApp} onChange={(v) => set("notifyInApp", v)} />
          {host === "team" && <Toggle label="Discord" checked={form.notifyDiscord} onChange={(v) => set("notifyDiscord", v)} />}
          <Toggle label="Email" checked={form.notifyEmail} onChange={(v) => set("notifyEmail", v)} />
          <Toggle label="WhatsApp" checked={waCfg.enabled} onChange={(v) => setWa("enabled", v)} hint="To the client's linked group." />
        </div>
        {waCfg.enabled && (
          <div className="mt-1 ml-1 border-l border-border/40 pl-3.5">
            <Toggle label="On new review" checked={waCfg.onNewReview} onChange={(v) => setWa("onNewReview", v)} />
            <Toggle label="On negative review" checked={waCfg.onNegativeReview} onChange={(v) => setWa("onNegativeReview", v)} />
            <Toggle label="On auto-posted reply" checked={waCfg.onAutoPosted} onChange={(v) => setWa("onAutoPosted", v)} />
          </div>
        )}
        <div className="pt-3 flex items-center gap-2">
          <span className="text-[12.5px] text-muted-foreground">Negative review = ≤</span>
          <Input type="number" min={1} max={5} value={form.negativeThreshold} onChange={(e) => set("negativeThreshold", Math.max(1, Math.min(5, Number(e.target.value) || 3)))} className="h-8 w-16 text-[13px]" />
          <span className="text-[12.5px] text-muted-foreground">★</span>
        </div>
      </SettingsSection>

      {!readOnly && (
        <div className="flex justify-end pt-1">
          <Button type="button" size="sm" className="h-9 gap-1.5 bg-emerald-600 hover:bg-emerald-500 text-white" disabled={saving} onClick={save}>{saving ? "Saving…" : "Save settings"}</Button>
        </div>
      )}
    </fieldset>
  );
}
