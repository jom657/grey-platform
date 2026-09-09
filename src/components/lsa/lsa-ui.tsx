import type { ReactNode } from "react";

/**
 * Shared visual primitives for the LSA surfaces (Tools config page +
 * per-project inbox). LSA's identity accent is emerald (matches the
 * analytics LSA source color); interactive accents stay on the app's
 * teal `primary`. All theme-aware via semantic tokens.
 */

/* ---- Lead status chips ---------------------------------------------- */

export const LEAD_STATUS_META: Record<
  string,
  { label: string; chip: string; dot: string }
> = {
  NEW: {
    label: "New",
    chip: "bg-primary/12 text-primary ring-primary/25",
    dot: "bg-primary",
  },
  RESPONDED: {
    label: "Responded",
    chip: "bg-emerald-500/12 text-emerald-600 dark:text-emerald-300 ring-emerald-500/25",
    dot: "bg-emerald-500",
  },
  BOOKED: {
    label: "Booked",
    chip: "bg-emerald-500/15 text-emerald-700 dark:text-emerald-200 ring-emerald-500/30",
    dot: "bg-emerald-500",
  },
  ARCHIVED: {
    label: "Archived",
    chip: "bg-slate-500/10 text-slate-600 dark:text-slate-300 ring-slate-500/20",
    dot: "bg-slate-400",
  },
};

export function LeadStatusChip({ status }: { status: string }) {
  const m = LEAD_STATUS_META[status] ?? LEAD_STATUS_META.NEW;
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-medium leading-none ring-1 ring-inset ${m.chip}`}
    >
      <span className={`h-1.5 w-1.5 rounded-full shrink-0 ${m.dot}`} />
      {m.label}
    </span>
  );
}

/* ---- Per-id avatar palette (deterministic hash) --------------------- */

const AVATAR_PALETTE = [
  "bg-blue-500/15 text-blue-700 ring-blue-500/30 dark:text-blue-200",
  "bg-emerald-500/15 text-emerald-700 ring-emerald-500/30 dark:text-emerald-200",
  "bg-amber-500/20 text-amber-700 ring-amber-500/30 dark:text-amber-200",
  "bg-violet-500/15 text-violet-700 ring-violet-500/30 dark:text-violet-200",
  "bg-rose-500/15 text-rose-700 ring-rose-500/30 dark:text-rose-200",
  "bg-cyan-500/15 text-cyan-700 ring-cyan-500/30 dark:text-cyan-200",
  "bg-fuchsia-500/15 text-fuchsia-700 ring-fuchsia-500/30 dark:text-fuchsia-200",
  "bg-teal-500/15 text-teal-700 ring-teal-500/30 dark:text-teal-200",
];

export function leadAvatarColor(id: string): string {
  let hash = 0;
  for (let i = 0; i < id.length; i++) {
    hash = (hash << 5) - hash + id.charCodeAt(i);
    hash |= 0;
  }
  return AVATAR_PALETTE[Math.abs(hash) % AVATAR_PALETTE.length];
}

export function initials(name: string | null | undefined): string {
  const n = (name ?? "").trim();
  if (!n) return "?";
  const parts = n.split(/\s+/);
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

/** Round avatar with per-id color + initials. */
export function LeadAvatar({
  id,
  name,
  size = 36,
}: {
  id: string;
  name: string | null | undefined;
  size?: number;
}) {
  return (
    <span
      className={`inline-flex items-center justify-center rounded-full font-semibold ring-1 ring-inset shrink-0 ${leadAvatarColor(
        id
      )}`}
      style={{ width: size, height: size, fontSize: Math.round(size * 0.34) }}
    >
      {initials(name)}
    </span>
  );
}

/* ---- Relative time -------------------------------------------------- */

export function relativeTime(iso: string | null | undefined): string {
  if (!iso) return "—";
  const then = new Date(iso).getTime();
  if (Number.isNaN(then)) return "—";
  const diff = Date.now() - then;
  const sec = Math.round(diff / 1000);
  if (sec < 60) return "just now";
  const min = Math.round(sec / 60);
  if (min < 60) return `${min}m ago`;
  const hr = Math.round(min / 60);
  if (hr < 24) return `${hr}h ago`;
  const day = Math.round(hr / 24);
  if (day < 7) return `${day}d ago`;
  return new Date(iso).toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

/** Absolute message timestamp, e.g. "Sep 1, 2026, 5:40 PM". */
export function formatMessageDate(iso: string | null | undefined): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

/** "repair_garage_door" / "xcat:service_area_business_garage_door_pro" → readable. */
export function humanizeService(serviceId: string | null | undefined): string | null {
  if (!serviceId) return null;
  const raw = serviceId.includes(":") ? serviceId.split(":").pop()! : serviceId;
  const cleaned = raw
    .replace(/^(service_area_business_|job_type_id_)/, "")
    .replace(/_/g, " ")
    .trim();
  if (!cleaned) return null;
  return cleaned.charAt(0).toUpperCase() + cleaned.slice(1);
}

/** Best available lead title: contact name → service → fallback. */
export function leadTitle(
  contactName: string | null | undefined,
  serviceId?: string | null
): string {
  return contactName?.trim() || humanizeService(serviceId) || "LSA lead";
}

/* ---- Premium panel (PulseCard chrome, emerald accent) --------------- */

export function LsaPanel({
  className = "",
  children,
}: {
  className?: string;
  children: ReactNode;
}) {
  return (
    <div
      className={[
        "relative isolate overflow-hidden rounded-2xl",
        "ring-1 ring-border/70 dark:ring-foreground/[0.08]",
        "bg-gradient-to-b from-emerald-500/[0.04] via-card to-card",
        "dark:from-[oklch(0.17_0.05_248)] dark:via-[oklch(0.15_0.048_248)] dark:to-[oklch(0.135_0.046_248)]",
        "shadow-[0_1px_3px_0_oklch(0_0_0_/_0.04),0_12px_30px_-14px_oklch(0_0_0_/_0.10)]",
        "dark:shadow-[0_1px_0_0_oklch(from_var(--foreground)_l_c_h_/_0.06)_inset,0_-1px_0_0_oklch(0_0_0_/_0.2)_inset,0_16px_36px_-18px_oklch(0_0_0_/_0.5)]",
        className,
      ].join(" ")}
    >
      <span
        aria-hidden
        className="pointer-events-none absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-emerald-400/50 to-transparent"
      />
      <span
        aria-hidden
        className="pointer-events-none absolute -top-20 -right-20 h-40 w-40 rounded-full bg-emerald-500/[0.07] blur-3xl"
      />
      <span
        aria-hidden
        className="pointer-events-none absolute -bottom-24 -left-24 h-44 w-44 rounded-full bg-primary/[0.05] blur-3xl"
      />
      <div className="relative">{children}</div>
    </div>
  );
}

/* ---- Stat tile ------------------------------------------------------ */

export function StatTile({
  label,
  value,
  accent = "text-foreground",
}: {
  label: string;
  value: ReactNode;
  accent?: string;
}) {
  return (
    <div className="analytics-subcard rounded-xl border border-border/60 px-4 py-3">
      <p className="text-[10.5px] font-medium uppercase tracking-[0.12em] text-muted-foreground">
        {label}
      </p>
      <p className={`mt-1 text-[26px] font-bold tabular-nums tracking-tight leading-none ${accent}`}>
        {value}
      </p>
    </div>
  );
}
