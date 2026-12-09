"use client";

// The LSA auto-reply settings dialog, shared by the team page (/tools/lsa) and the agency portal
// (/portal/tools/lsa). `host` picks what shows: the portal never sees the team-only switches (call
// transcription and analysis, message analysis, the Google dashboard sync pilot) or the team's
// Discord alerts, and saves through its own action, which strips them again on the server.
import { useEffect, useState, useTransition, type ComponentType, type ReactNode } from "react";
import { toast } from "sonner";
import { Radio, Plus, X, Clock, Bell, MessageSquareText, RefreshCw, Sparkles, Zap, Info } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import type { LsaConfigInput } from "@/actions/lsa-automation";
import type { LsaAutomationConfig } from "@prisma/client";

export type LsaConfigHost = "team" | "portal";
/** The form's values; `enabled` is sent from the portal only (the team flips it on the row). */
export type LsaConfigPatch = Omit<LsaConfigInput, "lsaCustomerId"> & { enabled?: boolean };
export type LsaConfigActions = {
  load(): Promise<LsaAutomationConfig | null>;
  save(patch: LsaConfigPatch): Promise<{ ok: true } | { error: string }>;
  /** Team only: send this week's WhatsApp report now. */
  sendWeeklyReport?(): Promise<{ ok: true; sent: boolean; preview?: string; reason?: string } | { error: string }>;
};

/** Team-only switches: never shown or sent in portal mode. */
const TEAM_ONLY_KEYS = ["rateMessageAnalysis", "rateCallAnalysis", "callTranscription", "portalSyncEnabled", "alertsEnabled"] as const;
/**
 * The form's starting reply for an account with no settings yet. No placeholders: nothing fills them
 * in, and when the sidecar is down the reply drafter sends the template as it is.
 */
export const LSA_STARTER_TEMPLATE = "Hi, thanks for reaching out. We got your message and will get back to you shortly.";

type Followup = { delayMinutes: number; template: string };

/** Small info "?" with a tooltip — used to explain a field or control. */
export function InfoHint({ text }: { text: string }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button
          type="button"
          tabIndex={-1}
          aria-label="More info"
          className="inline-flex text-muted-foreground/50 hover:text-muted-foreground transition-colors"
        >
          <Info className="h-3.5 w-3.5" />
        </button>
      </TooltipTrigger>
      <TooltipContent className="max-w-[260px] text-[11.5px] leading-relaxed">
        {text}
      </TooltipContent>
    </Tooltip>
  );
}

/** Human description of the Auto-Rate intensity level, shown live under the slider. */
function intensityDescriptor(s: number): { name: string; desc: string } {
  if (s <= 20)
    return {
      name: "Always positive",
      desc: "Almost never disputes — only blatant spam is rated BAD.",
    };
  if (s <= 40)
    return {
      name: "Mostly positive",
      desc: "Gives leads the benefit of the doubt; rates BAD only when clearly invalid (obvious spam, plainly out of area).",
    };
  if (s <= 60)
    return {
      name: "Balanced",
      desc: "Reviews each conversation like a real manager — weighs customer intent, service fit, and location before rating.",
    };
  if (s <= 80)
    return {
      name: "Mostly negative",
      desc: "Leans toward disputing. A lead that only sends a first message and doesn't clearly match your service or area is rated BAD.",
    };
  return {
    name: "Always negative",
    desc: "Aggressively disputes anything that isn't an obvious, in-area, in-service prospect.",
  };
}

function IntensityDescription({ value }: { value: number }) {
  const d = intensityDescriptor(value);
  return (
    <div className="mt-2 rounded-lg bg-muted/40 px-3 py-2">
      <p className="text-[11.5px] font-medium">
        {d.name} <span className="text-muted-foreground font-normal">(selected)</span>
      </p>
      <p className="text-[11px] text-muted-foreground mt-0.5 leading-relaxed">{d.desc}</p>
    </div>
  );
}

/** Plain-language "what this tab does + impact" callout at the top of a tab. */
export function TabIntro({ children }: { children: ReactNode }) {
  return (
    <div className="flex gap-2.5 rounded-xl border border-emerald-500/20 bg-emerald-500/[0.06] px-3.5 py-2.5">
      <Info className="h-4 w-4 shrink-0 mt-0.5 text-emerald-600 dark:text-emerald-400" />
      <p className="text-[12px] leading-relaxed text-muted-foreground">{children}</p>
    </div>
  );
}

function ToggleRow({
  label,
  checked,
  onChange,
  disabled,
  hint,
}: {
  label: string;
  checked: boolean;
  onChange: (v: boolean) => void;
  disabled?: boolean;
  hint?: string;
}) {
  return (
    <div
      className={`analytics-subcard flex items-center justify-between gap-3 rounded-xl border border-border/60 px-3 py-2.5 ${
        disabled ? "opacity-50" : ""
      }`}
    >
      <span className="flex items-center gap-1.5 text-[12.5px]">
        {label}
        {hint && (
          <Tooltip>
            <TooltipTrigger asChild>
              <button
                type="button"
                tabIndex={-1}
                aria-label={`${label} — details`}
                className="text-muted-foreground/60 transition-colors hover:text-muted-foreground"
              >
                <Info className="h-3.5 w-3.5" />
              </button>
            </TooltipTrigger>
            <TooltipContent className="max-w-[240px] text-left leading-relaxed">
              {hint}
            </TooltipContent>
          </Tooltip>
        )}
      </span>
      <Switch checked={checked} onCheckedChange={onChange} disabled={disabled} />
    </div>
  );
}

/* ---- Config dialog -------------------------------------------------- */

function SectionEyebrow({
  icon: Icon,
  children,
}: {
  icon: ComponentType<{ className?: string }>;
  children: React.ReactNode;
}) {
  return (
    <div className="flex items-center gap-2.5">
      <p className="inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-[0.12em] text-emerald-600 dark:text-emerald-400">
        <Icon className="h-3.5 w-3.5" />
        {children}
      </p>
      <div className="flex-1 h-px bg-gradient-to-r from-emerald-500/30 via-border/60 to-transparent" />
    </div>
  );
}

export function LsaConfigDialog({
  account,
  host,
  actions,
  onClose,
  onSaved,
  readOnly = false,
  showEnabledSwitch = host === "portal",
}: {
  /** `projectId` null shows the "link a WhatsApp group" note; leave it out to skip the note. */
  account: { lsaCustomerId: string; businessName: string; projectId?: string | null };
  host: LsaConfigHost;
  actions: LsaConfigActions;
  onClose: () => void;
  onSaved?: () => void;
  readOnly?: boolean;
  /**
   * Show the Auto-reply on/off switch and send `enabled` with the save. On by default in the portal;
   * the team's /tools/lsa page switches accounts on its rows instead.
   */
  showEnabledSwitch?: boolean;
}) {
  const team = host === "team";
  const [enabled, setEnabled] = useState(false);
  const [initialTemplate, setInitialTemplate] = useState("");
  const [afterHoursTemplate, setAfterHours] = useState("");
  const [noPhoneTemplate, setNoPhone] = useState("");
  const [businessInfo, setBusinessInfo] = useState("");
  const [replyInstructions, setReplyInstructions] = useState("");
  const [timezone, setTimezone] = useState("America/New_York");
  const [bhStart, setBhStart] = useState(9);
  const [bhEnd, setBhEnd] = useState(17);
  const [alertsEnabled, setAlertsEnabled] = useState(true);
  const [followups, setFollowups] = useState<Followup[]>([]);
  // Notifications — WhatsApp lead alerts
  const [waEnabled, setWaEnabled] = useState(false);
  const [waNewLead, setWaNewLead] = useState(false);
  const [waConsumerReply, setWaConsumerReply] = useState(false);
  const [waAutoReply, setWaAutoReply] = useState(false);
  const [waSequenceComplete, setWaSequenceComplete] = useState(false);
  // Auto-Rate (persist-only)
  const [rateInstructions, setRateInstructions] = useState("");
  const [sensitivity, setSensitivity] = useState(50);
  const [rateMessageAnalysis, setRateMessageAnalysis] = useState(true);
  const [rateCallAnalysis, setRateCallAnalysis] = useState(false);
  const [callTranscription, setCallTranscription] = useState(false);
  const [autoRateEnabled, setAutoRateEnabled] = useState(false);
  const [autoRateAutoSubmit, setAutoRateAutoSubmit] = useState(false);
  // Notifications — weekly WhatsApp report
  const [weeklyReportEnabled, setWeeklyReportEnabled] = useState(false);
  // Google dashboard sync (pilot) — push Booked/Archive to LSA
  const [portalSyncEnabled, setPortalSyncEnabled] = useState(false);
  const [pending, startTransition] = useTransition();
  const [sendingReport, startSendReport] = useTransition();

  useEffect(() => {
    startTransition(async () => {
      const cfg = await actions.load();
      if (cfg) {
        setEnabled(cfg.enabled);
        setInitialTemplate(cfg.initialTemplate);
        setAfterHours(cfg.afterHoursTemplate ?? "");
        setNoPhone(cfg.noPhoneTemplate ?? "");
        setBusinessInfo(cfg.businessInfo ?? "");
        setReplyInstructions(cfg.replyInstructions ?? "");
        setTimezone(cfg.timezone);
        setAlertsEnabled(cfg.alertsEnabled);
        const bh = cfg.businessHours as { start?: number; end?: number } | null;
        if (bh && typeof bh.start === "number") setBhStart(bh.start);
        if (bh && typeof bh.end === "number") setBhEnd(bh.end);
        setFollowups(
          Array.isArray(cfg.followups) ? (cfg.followups as Followup[]) : []
        );
        const nw = (cfg.notifyWhatsapp ?? {}) as Record<string, boolean>;
        setWaEnabled(!!nw.enabled);
        setWaNewLead(!!nw.onNewLead);
        setWaConsumerReply(!!nw.onConsumerReply);
        setWaAutoReply(!!nw.onAutoReply);
        setWaSequenceComplete(!!nw.onSequenceComplete);
        setRateInstructions(cfg.rateInstructions ?? "");
        setSensitivity(typeof cfg.sensitivity === "number" ? cfg.sensitivity : 50);
        setRateMessageAnalysis(cfg.rateMessageAnalysis ?? true);
        setRateCallAnalysis(cfg.rateCallAnalysis ?? false);
        setCallTranscription(cfg.callTranscription ?? false);
        setAutoRateEnabled(cfg.autoRateEnabled ?? false);
        setAutoRateAutoSubmit(cfg.autoRateAutoSubmit ?? false);
        setWeeklyReportEnabled(cfg.weeklyReportEnabled ?? false);
        setPortalSyncEnabled(cfg.portalSyncEnabled ?? false);
      } else {
        setInitialTemplate(LSA_STARTER_TEMPLATE);
      }
    });
    // Load once per account; `actions` is a new object on every parent render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [account.lsaCustomerId]);

  function save() {
    const input: LsaConfigPatch = {
      businessName: account.businessName,
      businessInfo,
      replyInstructions,
      initialTemplate,
      followups,
      afterHoursTemplate,
      noPhoneTemplate,
      businessHours: { start: clampHour(bhStart), end: clampHour(bhEnd) },
      timezone,
      alertsEnabled,
      notifyWhatsapp: {
        enabled: waEnabled,
        onNewLead: waNewLead,
        onConsumerReply: waConsumerReply,
        onAutoReply: waAutoReply,
        onSequenceComplete: waSequenceComplete,
      },
      rateInstructions,
      rateMessageAnalysis,
      rateCallAnalysis,
      callTranscription,
      autoRateEnabled,
      autoRateAutoSubmit,
      weeklyReportEnabled,
      portalSyncEnabled,
    };
    if (!team) for (const k of TEAM_ONLY_KEYS) delete input[k];
    if (showEnabledSwitch) input.enabled = enabled;
    startTransition(async () => {
      const res = await actions.save(input);
      if ("error" in res) {
        toast.error(res.error);
        return;
      }
      toast.success("Configuration saved");
      onSaved?.();
      onClose();
    });
  }

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="w-[95vw] sm:max-w-[min(900px,95vw)] max-h-[88vh] overflow-y-auto gap-0">
        <DialogHeader className="pb-2">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-emerald-500/12 text-emerald-600 dark:text-emerald-400 ring-1 ring-inset ring-emerald-500/25 shrink-0">
              <Radio className="h-[18px] w-[18px]" />
            </div>
            <div className="min-w-0">
              <DialogTitle className="text-[16px] tracking-tight truncate">
                {account.businessName}
              </DialogTitle>
              <p className="text-[11px] text-muted-foreground tabular-nums mt-0.5">
                LSA #{account.lsaCustomerId}
              </p>
            </div>
          </div>
        </DialogHeader>

        <Tabs defaultValue="message" className="pt-4">
          <TabsList className={`grid w-full ${team ? "grid-cols-4" : "grid-cols-3"}`}>
            <TabsTrigger value="message">Message Lead</TabsTrigger>
            {team ? <TabsTrigger value="calls">Call Leads</TabsTrigger> : null}
            <TabsTrigger value="autorate">Auto-Rate</TabsTrigger>
            <TabsTrigger value="notifications">Notifications</TabsTrigger>
          </TabsList>

          <TabsContent value="message" className="space-y-6 pt-4">
            <TabIntro>
              When enabled, we auto-reply to each new Google message lead within
              ~10 minutes, then send your follow-ups until the lead responds.{" "}
              <span className="text-foreground/80 font-medium">
                These messages go to real customers on the client&apos;s behalf
              </span>{" "}
              {!showEnabledSwitch ? (
                <>
                  — review the templates carefully. Saving here does <em>not</em> turn
                  it on; flip the Auto-reply switch on the client&apos;s row.
                </>
              ) : (
                <>— review the templates carefully before you turn it on.</>
              )}
            </TabIntro>
            {!showEnabledSwitch ? null : (
              <div className="analytics-subcard flex items-center justify-between gap-3 rounded-xl border border-border/60 px-4 py-3">
                <div>
                  <p className="text-[13px] font-medium">Auto-reply</p>
                  <p className="text-[11px] text-muted-foreground">
                    Reply to new message leads and send the follow-ups below.
                  </p>
                </div>
                <Switch checked={enabled} onCheckedChange={setEnabled} aria-label="Auto-reply" />
              </div>
            )}
          {/* Templates */}
          <section className="space-y-3">
            <SectionEyebrow icon={MessageSquareText}>Reply templates</SectionEyebrow>
            <FieldTextarea
              label="Initial reply"
              hint="Sent within ~2 min of a new message lead. {name} is replaced with the lead's name."
              value={initialTemplate}
              onChange={setInitialTemplate}
              rows={2}
            />
            <div className="grid gap-3 sm:grid-cols-2">
              <FieldTextarea
                label="After-hours reply"
                hint="Used outside business hours."
                value={afterHoursTemplate}
                onChange={setAfterHours}
                rows={3}
              />
              <FieldTextarea
                label="No-phone reply"
                hint="Used when the lead has no phone number."
                value={noPhoneTemplate}
                onChange={setNoPhone}
                rows={3}
              />
            </div>
          </section>

          {/* Follow-ups */}
          <section className="space-y-3">
            <SectionEyebrow icon={Zap}>Follow-up sequence</SectionEyebrow>
            <p className="text-[11.5px] text-muted-foreground -mt-1">
              Sent in order if the lead doesn&apos;t reply. Delay is measured from
              the previous message. Stops the moment they respond or you mark the
              lead booked.
            </p>
            {followups.length === 0 && (
              <p className="text-[12px] text-muted-foreground rounded-lg border border-dashed border-border/60 px-3 py-4 text-center">
                No follow-ups — only the initial reply is sent.
              </p>
            )}
            <div className="space-y-2">
              {followups.map((f, i) => (
                <div
                  key={i}
                  className="analytics-subcard rounded-xl border border-border/60 p-3"
                >
                  <div className="flex items-center gap-2 mb-2">
                    <span className="flex h-5 w-5 items-center justify-center rounded-full bg-emerald-500/15 text-emerald-600 dark:text-emerald-300 ring-1 ring-inset ring-emerald-500/25 text-[10.5px] font-bold tabular-nums">
                      {i + 1}
                    </span>
                    <div className="flex items-center gap-1.5 text-[11.5px] text-muted-foreground">
                      <Clock className="h-3.5 w-3.5" />
                      after
                      <Input
                        type="number"
                        min={1}
                        className="h-7 w-20 text-center tabular-nums"
                        value={f.delayMinutes}
                        onChange={(e) =>
                          setFollowups((fs) =>
                            fs.map((x, j) =>
                              j === i
                                ? { ...x, delayMinutes: Number(e.target.value) }
                                : x
                            )
                          )
                        }
                      />
                      minutes
                    </div>
                    <button
                      type="button"
                      onClick={() =>
                        setFollowups((fs) => fs.filter((_, j) => j !== i))
                      }
                      className="ml-auto flex h-6 w-6 items-center justify-center rounded-md text-muted-foreground hover:text-destructive hover:bg-destructive/10 transition-colors"
                      aria-label="Remove follow-up"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </div>
                  <Textarea
                    value={f.template}
                    onChange={(e) =>
                      setFollowups((fs) =>
                        fs.map((x, j) =>
                          j === i ? { ...x, template: e.target.value } : x
                        )
                      )
                    }
                    rows={2}
                    placeholder="Follow-up message…"
                  />
                </div>
              ))}
            </div>
            {followups.length < 4 && (
              <Button
                variant="outline"
                size="sm"
                className="gap-1.5"
                onClick={() =>
                  setFollowups((fs) => [
                    ...fs,
                    { delayMinutes: 60, template: "" },
                  ])
                }
              >
                <Plus className="h-3.5 w-3.5" />
                Add follow-up{" "}
                <span className="text-muted-foreground tabular-nums">
                  ({followups.length}/4)
                </span>
              </Button>
            )}
          </section>

          {/* Schedule */}
          <section className="space-y-3">
            <SectionEyebrow icon={Clock}>Business hours &amp; timezone</SectionEyebrow>
            <div className="grid gap-3 sm:grid-cols-3">
              <div>
                <Label className="text-[11.5px] flex items-center gap-1">
                  Opens (hour)
                  <InfoHint text="Hour the business opens (0–23). Before this, the after-hours reply is used instead of the normal one." />
                </Label>
                <Input
                  type="number"
                  min={0}
                  max={23}
                  className="mt-1 tabular-nums"
                  value={bhStart}
                  onChange={(e) => setBhStart(Number(e.target.value))}
                />
              </div>
              <div>
                <Label className="text-[11.5px] flex items-center gap-1">
                  Closes (hour)
                  <InfoHint text="Hour the business closes (0–23). At or after this, the after-hours reply is used." />
                </Label>
                <Input
                  type="number"
                  min={0}
                  max={23}
                  className="mt-1 tabular-nums"
                  value={bhEnd}
                  onChange={(e) => setBhEnd(Number(e.target.value))}
                />
              </div>
              <div>
                <Label className="text-[11.5px] flex items-center gap-1">
                  Timezone
                  <InfoHint text="IANA timezone (e.g. America/New_York) the business hours are measured in." />
                </Label>
                <Input
                  className="mt-1"
                  value={timezone}
                  onChange={(e) => setTimezone(e.target.value)}
                  placeholder="America/New_York"
                />
              </div>
            </div>
            <p className="text-[11px] text-muted-foreground">
              24-hour clock. Outside {clampHour(bhStart)}:00–{clampHour(bhEnd)}:00
              the after-hours reply is used.
            </p>
          </section>

          {/* AI voice */}
          <section className="space-y-3">
            <SectionEyebrow icon={Sparkles}>AI voice</SectionEyebrow>
            <FieldTextarea
              label="Business info"
              hint="Context the AI uses to personalize replies (services, hours, service area)."
              value={businessInfo}
              onChange={setBusinessInfo}
              rows={2}
            />
            <FieldTextarea
              label="Style rules"
              hint="Tone and do/don't guidance for the drafted replies."
              value={replyInstructions}
              onChange={setReplyInstructions}
              rows={2}
            />
          </section>

          </TabsContent>

          {/* CALL LEADS — transcription (free) + AI analysis, independent toggles (team only) */}
          {team ? (
          <TabsContent value="calls" className="space-y-5 pt-4">
            <TabIntro>
              Google records LSA phone calls. Transcription runs on your
              self-hosted Whisper (free); AI analysis (summary + rating) is a
              separate step. There&apos;s no in-app audio player yet — you get the
              transcript and summary. You can also transcribe a single call on
              demand from its lead page.
            </TabIntro>

            <div className="analytics-subcard flex items-center justify-between gap-3 rounded-xl border border-border/60 px-4 py-3">
              <div>
                <p className="text-[13px] font-medium">Call transcription</p>
                <p className="text-[11px] text-muted-foreground">
                  Automatically transcribe new call recordings (free, self-hosted).
                  Independent of AI analysis.
                </p>
              </div>
              <Switch checked={callTranscription} onCheckedChange={setCallTranscription} />
            </div>

            <div className="analytics-subcard flex items-center justify-between gap-3 rounded-xl border border-border/60 px-4 py-3">
              <div>
                <p className="text-[13px] font-medium">Call lead analysis (AI)</p>
                <p className="text-[11px] text-muted-foreground">
                  Once a call has a transcript, use AI to summarize it (Won / Lost /
                  Needs follow-up / Spam) and propose a rating. Uses the Auto-Rate
                  business rules + intensity.
                </p>
              </div>
              <Switch checked={rateCallAnalysis} onCheckedChange={setRateCallAnalysis} />
            </div>
          </TabsContent>
          ) : null}

          {/* AUTO-RATE — message-lead rating + shared rules */}
          <TabsContent value="autorate" className="space-y-5 pt-4">
            <TabIntro>
              The AI reads each message lead and proposes{" "}
              <span className="text-foreground/80 font-medium">GOOD or BAD</span>.
              You approve BAD ones to dispute the lead with Google for a billing
              credit.{" "}
              <span className="text-foreground/80 font-medium">
                Nothing is sent to Google until you click Submit
              </span>{" "}
              {team
                ? "in the Auto-Rate dialog (the star icon on the client's row)."
                : "under To review on this page."}
            </TabIntro>
            <div className="analytics-subcard flex items-center justify-between gap-3 rounded-xl border border-border/60 px-4 py-3">
              <div>
                <p className="text-[13px] font-medium">Enable Auto-Rate sweep</p>
                <p className="text-[11px] text-muted-foreground">
                  Hourly, the AI proposes ratings for new leads. Review + submit
                  them from the Auto-Rate button. Nothing is sent to Google
                  automatically.
                </p>
              </div>
              <Switch checked={autoRateEnabled} onCheckedChange={setAutoRateEnabled} />
            </div>

            <div
              className={`analytics-subcard flex items-center justify-between gap-3 rounded-xl border px-4 py-3 ${
                autoRateAutoSubmit
                  ? "border-amber-500/40 bg-amber-500/[0.06]"
                  : "border-border/60"
              } ${!autoRateEnabled ? "opacity-50" : ""}`}
            >
              <div>
                <p className="text-[13px] font-medium">
                  Auto-submit ratings to Google (no review)
                </p>
                <p className="text-[11px] text-muted-foreground">
                  Fully automatic. High-confidence proposals (≥85%) are submitted
                  to Google in the hourly sweep — GOOD and BAD. BAD ratings dispute
                  the lead for credit, so lower-confidence ones still wait for you.
                </p>
              </div>
              <Switch
                checked={autoRateAutoSubmit}
                disabled={!autoRateEnabled}
                onCheckedChange={setAutoRateAutoSubmit}
              />
            </div>

            <div>
              <FieldTextarea
                label="Business info for the rating AI"
                hint="What the AI needs to know to judge a lead — services, service area, and what to treat as a bad lead. Applies to message-lead ratings."
                value={rateInstructions}
                onChange={setRateInstructions}
                rows={4}
              />
              <div className="mt-1.5 rounded-lg border border-dashed border-border/60 px-3 py-2">
                <p className="text-[10.5px] font-semibold uppercase tracking-wide text-muted-foreground mb-1">
                  Examples
                </p>
                <ul className="text-[11px] text-muted-foreground space-y-0.5 list-disc pl-4">
                  <li>We only serve residential customers.</li>
                  <li>Archive leads outside Austin, Round Rock, and Cedar Park.</li>
                  <li>We do not offer drain cleaning.</li>
                  <li>Treat same-day emergency repair requests as high-value leads.</li>
                </ul>
              </div>
            </div>

            <div>
              <Label className="text-[11.5px]">Rating intensity</Label>
              <input
                type="range"
                min={0}
                max={100}
                value={sensitivity}
                onChange={(e) => setSensitivity(Number(e.target.value))}
                className="mt-2 w-full accent-emerald-600"
              />
              <div className="mt-1 flex justify-between text-[10.5px] text-muted-foreground">
                <span>Always positive</span>
                <span>Balanced</span>
                <span>Always negative</span>
              </div>
              <IntensityDescription value={sensitivity} />
              <p className="text-[11px] text-muted-foreground mt-2">
                Note: if a lead&apos;s first message doesn&apos;t match your service
                type or area, the AI will rate it negatively.
              </p>
            </div>

            {team ? (
              <>
                <ToggleRow
                  label="Message lead analysis"
                  checked={rateMessageAnalysis}
                  onChange={setRateMessageAnalysis}
                />
                <p className="text-[11px] text-muted-foreground">
                  Call-lead rating uses these same rules + intensity — turn it on under
                  the <span className="font-medium">Call Leads</span> tab.
                </p>
              </>
            ) : null}
          </TabsContent>

          {/* NOTIFICATIONS — WhatsApp wired; Discord team alerts; email/SMS soon */}
          <TabsContent value="notifications" className="space-y-5 pt-4">
            <TabIntro>
              {team
                ? "Get pinged when leads come in. WhatsApp alerts post into this client's linked WhatsApp group; team alerts go to your Discord channel. Alerts never include customer name or phone (Google redacts those)."
                : "Get pinged when leads come in. WhatsApp alerts post into this client's linked WhatsApp group. Alerts never include customer name or phone (Google redacts those)."}
            </TabIntro>
            {/* Team alerts (Discord, team only) */}
            {team ? (
            <div className="analytics-subcard flex items-center justify-between gap-3 rounded-xl border border-border/60 px-4 py-3">
              <div className="flex items-center gap-2.5">
                <Bell className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
                <div>
                  <p className="text-[13px] font-medium">Team alerts (Discord)</p>
                  <p className="text-[11px] text-muted-foreground">
                    Notify the team on new + replied leads.
                  </p>
                </div>
              </div>
              <Switch checked={alertsEnabled} onCheckedChange={setAlertsEnabled} />
            </div>
            ) : null}

            {/* WhatsApp lead alerts */}
            <section className="space-y-3">
              <SectionEyebrow icon={MessageSquareText}>
                WhatsApp lead alerts
              </SectionEyebrow>
              {account.projectId === null && (
                <p className="text-[11.5px] text-muted-foreground rounded-lg border border-dashed border-border/60 px-3 py-2">
                  Link a WhatsApp group to this client&apos;s project to enable
                  alerts. Toggles save now and start firing once a group is linked.
                </p>
              )}
              <div className="analytics-subcard flex items-center justify-between gap-3 rounded-xl border border-border/60 px-4 py-3">
                <span className="flex items-center gap-1.5 text-[13px] font-medium">
                  Send WhatsApp alerts
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <button
                        type="button"
                        tabIndex={-1}
                        aria-label="Send WhatsApp alerts — details"
                        className="text-muted-foreground/60 transition-colors hover:text-muted-foreground"
                      >
                        <Info className="h-3.5 w-3.5" />
                      </button>
                    </TooltipTrigger>
                    <TooltipContent className="max-w-[260px] text-left leading-relaxed">
                      Master switch. When on, the events below post into this
                      client&apos;s linked WhatsApp group. When off, no alerts are
                      sent regardless of the individual toggles.
                    </TooltipContent>
                  </Tooltip>
                </span>
                <Switch checked={waEnabled} onCheckedChange={setWaEnabled} />
              </div>
              <div className="grid gap-2 sm:grid-cols-2">
                <ToggleRow
                  label="New lead"
                  checked={waNewLead}
                  onChange={setWaNewLead}
                  disabled={!waEnabled}
                  hint="Posts to the WhatsApp group the moment a brand-new LSA lead is pulled in from Google, with the service and a preview of the message."
                />
                <ToggleRow
                  label="Consumer replies"
                  checked={waConsumerReply}
                  onChange={setWaConsumerReply}
                  disabled={!waEnabled}
                  hint="Alerts when the customer sends a message back on a lead, with a preview of what they said — so the team can jump in."
                />
                <ToggleRow
                  label="Auto-reply sent"
                  checked={waAutoReply}
                  onChange={setWaAutoReply}
                  disabled={!waEnabled}
                  hint="Confirms in the group each time the automation sends a reply — the first auto-reply or any follow-up step — including the exact text sent."
                />
                <ToggleRow
                  label="Lead went cold"
                  checked={waSequenceComplete}
                  onChange={setWaSequenceComplete}
                  disabled={!waEnabled}
                  hint="Fires when the whole follow-up sequence finishes with no reply from the customer, e.g. 'went cold after 3 follow-ups.'"
                />
              </div>
            </section>

            {/* Weekly WhatsApp report */}
            <section className="space-y-3">
              <SectionEyebrow icon={Clock}>Weekly WhatsApp report</SectionEyebrow>
              <div className="analytics-subcard flex items-center justify-between gap-3 rounded-xl border border-border/60 px-4 py-3">
                <div className="flex items-center gap-2.5">
                  <MessageSquareText className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
                  <div>
                    <p className="text-[13px] font-medium">Send a weekly summary</p>
                    <p className="text-[11px] text-muted-foreground">
                      Posts a 7-day recap (leads, calls vs messages, charged/credited,
                      outcomes) to this client&apos;s WhatsApp group every Monday.
                    </p>
                  </div>
                </div>
                <Switch checked={weeklyReportEnabled} onCheckedChange={setWeeklyReportEnabled} />
              </div>
              {actions.sendWeeklyReport ? (
              <div className="flex items-center justify-between gap-3">
                <p className="text-[11.5px] text-muted-foreground">
                  Send this week&apos;s report right now to preview it.
                </p>
                <Button
                  size="sm"
                  variant="outline"
                  className="h-8 gap-1.5"
                  disabled={sendingReport}
                  onClick={() =>
                    startSendReport(async () => {
                      const res = await actions.sendWeeklyReport!();
                      if ("error" in res) {
                        toast.error(res.error);
                        return;
                      }
                      if (res.sent) toast.success("Weekly report sent to WhatsApp");
                      else toast.message(res.reason ?? "Nothing to send", { description: res.preview });
                    })
                  }
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${sendingReport ? "animate-spin" : ""}`} />
                  Send now
                </Button>
              </div>
              ) : null}
            </section>

            {/* Google dashboard sync (pilot, team only) */}
            {team ? (
            <section className="space-y-3">
              <SectionEyebrow icon={Zap}>Google dashboard sync (pilot)</SectionEyebrow>
              <div className="analytics-subcard flex items-center justify-between gap-3 rounded-xl border border-border/60 px-4 py-3">
                <div>
                  <p className="text-[13px] font-medium">Push Booked / Archive to Google</p>
                  <p className="text-[11px] text-muted-foreground">
                    Marks leads Booked/Archived in the LSA dashboard. Requires the
                    automation account to be granted access to this client&apos;s LSA
                    account.
                  </p>
                </div>
                <Switch checked={portalSyncEnabled} onCheckedChange={setPortalSyncEnabled} />
              </div>
            </section>
            ) : null}

            <div className="rounded-xl border border-dashed border-border/60 px-4 py-3 text-[12px] text-muted-foreground">
              Email / SMS alerts — <span className="font-medium">coming soon</span>.
            </div>
          </TabsContent>
        </Tabs>

        <DialogFooter className="pt-5">
          <Button variant="outline" onClick={onClose} disabled={pending}>
            Cancel
          </Button>
          <Button
            onClick={save}
            disabled={pending || readOnly}
            className="bg-emerald-600 hover:bg-emerald-500 text-white"
          >
            {pending ? "Saving…" : "Save configuration"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function FieldTextarea({
  label,
  hint,
  value,
  onChange,
  rows = 2,
}: {
  label: string;
  hint?: string;
  value: string;
  onChange: (v: string) => void;
  rows?: number;
}) {
  return (
    <div>
      <Label className="text-[11.5px]">{label}</Label>
      <Textarea
        className="mt-1"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        rows={rows}
      />
      {hint && <p className="mt-1 text-[11px] text-muted-foreground">{hint}</p>}
    </div>
  );
}

function clampHour(n: number): number {
  if (!Number.isFinite(n)) return 0;
  return Math.min(23, Math.max(0, Math.round(n)));
}