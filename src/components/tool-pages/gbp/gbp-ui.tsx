"use client";

// Small pieces shared by the team's GBP manager and the portal's Business Profile page.
import type { ComponentType, ReactNode } from "react";
import { Switch } from "@/components/ui/switch";
import type { GbpWhatsappNotify } from "@/lib/gbp/config";

export const POST_STRATEGIES: [string, string][] = [
  ["PROFILE_ANGLES", "Profile + angles"],
  ["TOPIC_CALENDAR", "Topic calendar"],
  ["SIGNAL_DRIVEN", "Signal-driven"],
  ["KB_GROUNDED", "KB-grounded"],
];
export const POST_CADENCES: [string, string][] = [
  ["WEEKLY", "Weekly"],
  ["TWICE_WEEKLY", "Twice / week"],
  ["BIWEEKLY", "Every 2 weeks"],
  ["MONTHLY", "Monthly"],
];
export const POST_CTAS: string[] = ["LEARN_MORE", "CALL", "BOOK", "ORDER", "SIGN_UP", "SHOP"];
export const DEFAULT_WA: GbpWhatsappNotify = { enabled: false, onNewReview: false, onNegativeReview: true, onAutoPosted: false };

/** Which page hosts a shared piece: the team's own tool page, or the agency portal (agency fields only). */
export type GbpHost = "team" | "portal";

/** The result every settings save gives back. */
export type GbpSaveResult = { ok: true } | { ok: false; error: string };

export function Toggle({ label, checked, onChange, hint }: { label: string; checked: boolean; onChange: (v: boolean) => void; hint?: string }) {
  return (
    <label className="flex items-center justify-between gap-4 py-2 cursor-pointer">
      <span className="min-w-0">
        <span className="text-[13px] font-medium">{label}</span>
        {hint && <span className="block text-[11.5px] text-muted-foreground leading-relaxed">{hint}</span>}
      </span>
      <Switch checked={checked} onCheckedChange={onChange} />
    </label>
  );
}

export function SettingsSection({ title, icon: Icon, children }: { title: string; icon: ComponentType<{ className?: string }>; children: ReactNode }) {
  return (
    <section className="rounded-2xl border border-border/60 bg-card/40 p-4">
      <h3 className="text-[13px] font-semibold mb-2 inline-flex items-center gap-2"><Icon className="h-3.5 w-3.5 text-emerald-500 dark:text-emerald-400" />{title}</h3>
      {children}
    </section>
  );
}

export function Pill({ tone, children }: { tone: "emerald" | "amber" | "sky"; children: ReactNode }) {
  const map = {
    emerald: "bg-emerald-500/12 text-emerald-600 dark:text-emerald-400 ring-emerald-500/25",
    amber: "bg-amber-500/12 text-amber-600 dark:text-amber-400 ring-amber-500/25",
    sky: "bg-sky-500/12 text-sky-600 dark:text-sky-400 ring-sky-500/25",
  }[tone];
  return <span className={`shrink-0 rounded-full px-2 py-0.5 text-[10.5px] font-semibold ring-1 ring-inset ${map}`}>{children}</span>;
}
