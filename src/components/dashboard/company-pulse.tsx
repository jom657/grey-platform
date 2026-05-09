"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { format } from "date-fns";
import {
  Activity,
  AlertTriangle,
  ArrowRight,
  ArrowUpRight,
  CheckCircle2,
  Flame,
  Sparkles,
  TrendingDown,
  TrendingUp,
  Users,
  Zap,
} from "lucide-react";
import {
  Avatar,
  AvatarFallback,
  AvatarImage,
} from "@/components/ui/avatar";

// ── Types ─────────────────────────────────────────────────────────────────────

export type ProjectAttentionRow = {
  id: string;
  name: string;
  ownerName: string | null;
  ownerImage: string | null;
  count: number;
  totalTasks: number;
};

export type AssigneeWorkload = {
  id: string;
  name: string;
  image: string | null;
  count: number;
  isDeactivated: boolean;
};

export type PipelineStatus = {
  status: string;
  count: number;
};

export type ThroughputBucket = {
  date: string; // ISO date
  count: number;
};

export type ThroughputData = {
  daily: ThroughputBucket[]; // 30 days
  weekly: ThroughputBucket[]; // 12 weeks
  monthly: ThroughputBucket[]; // 12 months
};

export type CompanyPulseData = {
  totalOverdue: number;
  topOverdue: ProjectAttentionRow[];
  topUrgent: ProjectAttentionRow[];
  workload: AssigneeWorkload[];
  pipeline: PipelineStatus[];
  throughput: ThroughputData;
};

// ── Helpers ───────────────────────────────────────────────────────────────────

function getInitials(name: string): string {
  return name
    .split(" ")
    .map((n) => n[0])
    .filter(Boolean)
    .slice(0, 2)
    .join("")
    .toUpperCase();
}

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

function memberColor(id: string): string {
  let hash = 0;
  for (let i = 0; i < id.length; i++) {
    hash = (hash << 5) - hash + id.charCodeAt(i);
    hash |= 0;
  }
  return AVATAR_PALETTE[Math.abs(hash) % AVATAR_PALETTE.length];
}

const STATUS_LABELS: Record<string, string> = {
  ONBOARDING: "Onboarding",
  IN_PROGRESS: "In Progress",
  IN_REVIEW: "In Review",
  COMPLETED: "Completed",
  CANCELED: "Canceled",
};

const STATUS_DOT: Record<string, string> = {
  ONBOARDING: "bg-slate-400",
  IN_PROGRESS: "bg-blue-500",
  IN_REVIEW: "bg-amber-500",
  COMPLETED: "bg-emerald-500",
  CANCELED: "bg-rose-400",
};

const PIPELINE_FILL: Record<string, string> = {
  ONBOARDING: "bg-slate-400/80",
  IN_PROGRESS: "bg-blue-500",
  IN_REVIEW: "bg-amber-500",
  COMPLETED: "bg-emerald-500",
  CANCELED: "bg-rose-400/70",
};

// ── Section header ────────────────────────────────────────────────────────────

function SectionHeader({
  icon: Icon,
  title,
  subtitle,
  iconClass = "bg-primary/12 text-primary ring-primary/20",
  action,
}: {
  icon: React.ComponentType<{ className?: string }>;
  title: string;
  subtitle?: string;
  iconClass?: string;
  action?: React.ReactNode;
}) {
  return (
    <div className="flex items-center justify-between gap-3 mb-4">
      <div className="flex items-center gap-2.5 min-w-0">
        <div
          className={`flex h-9 w-9 items-center justify-center rounded-xl ring-1 ring-inset shrink-0 ${iconClass}`}
        >
          <Icon className="h-[17px] w-[17px]" />
        </div>
        <div className="min-w-0">
          <h3 className="text-[15px] font-semibold tracking-tight">{title}</h3>
          {subtitle && (
            <p className="text-[11px] text-muted-foreground mt-0.5">
              {subtitle}
            </p>
          )}
        </div>
      </div>
      {action}
    </div>
  );
}

// ── Themed Card wrapper (matches projects-table chrome) ───────────────────────

function PulseCard({ children }: { children: React.ReactNode }) {
  return (
    <div
      className={[
        "relative isolate overflow-hidden rounded-2xl p-5",
        "ring-1 ring-border/70 dark:ring-foreground/[0.08]",
        "bg-gradient-to-b from-primary/[0.04] via-card to-card",
        "dark:bg-card dark:bg-gradient-to-b dark:from-foreground/[0.09] dark:via-foreground/[0.03] dark:to-foreground/[0.015]",
        "shadow-[0_1px_3px_0_oklch(0_0_0_/_0.04),0_12px_30px_-14px_oklch(0_0_0_/_0.10)]",
        "dark:shadow-[0_1px_0_0_oklch(from_var(--foreground)_l_c_h_/_0.06)_inset,0_-1px_0_0_oklch(0_0_0_/_0.2)_inset,0_16px_36px_-18px_oklch(0_0_0_/_0.5)]",
      ].join(" ")}
    >
      <span
        aria-hidden
        className="pointer-events-none absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-primary/50 to-transparent"
      />
      <span
        aria-hidden
        className="pointer-events-none absolute -top-20 -right-20 h-40 w-40 rounded-full bg-primary/[0.06] dark:bg-primary/[0.08] blur-3xl"
      />
      <div className="relative">{children}</div>
    </div>
  );
}

// ── Top-5 attention card (used for both overdue + urgent) ─────────────────────

function AttentionCard({
  rows,
  variant,
}: {
  rows: ProjectAttentionRow[];
  variant: "overdue" | "urgent";
}) {
  const config =
    variant === "overdue"
      ? {
          icon: Flame,
          title: "Top Overdue Projects",
          subtitle: "Most overdue tasks across active projects",
          iconClass: "bg-rose-500/12 text-rose-500 ring-rose-500/25",
          chipClass:
            "bg-rose-500/12 text-rose-600 dark:text-rose-300 ring-rose-500/25",
          unitLabel: "overdue",
          emptyTitle: "No overdue tasks",
          emptyText: "Everything across active projects is on schedule.",
        }
      : {
          icon: Zap,
          title: "Top Urgent Projects",
          subtitle: "Most urgent / high-priority tasks open",
          iconClass: "bg-amber-500/12 text-amber-500 ring-amber-500/25",
          chipClass:
            "bg-amber-500/12 text-amber-600 dark:text-amber-300 ring-amber-500/25",
          unitLabel: "urgent",
          emptyTitle: "No urgent tasks",
          emptyText: "No URGENT or HIGH priority tasks open.",
        };

  return (
    <PulseCard>
      <SectionHeader
        icon={config.icon}
        title={config.title}
        subtitle={config.subtitle}
        iconClass={config.iconClass}
      />

      {rows.length === 0 ? (
        <div className="flex flex-col items-center justify-center text-center py-8">
          <div className="flex h-11 w-11 items-center justify-center rounded-2xl bg-emerald-500/10 mb-3 ring-1 ring-inset ring-emerald-500/20">
            <CheckCircle2 className="h-5 w-5 text-emerald-500" />
          </div>
          <p className="text-[13px] font-semibold">{config.emptyTitle}</p>
          <p className="text-[11px] text-muted-foreground mt-1 max-w-[28ch]">
            {config.emptyText}
          </p>
        </div>
      ) : (
        <ul className="-mx-2 divide-y divide-border/30">
          {rows.map((r, idx) => (
            <li key={r.id}>
              <Link
                href={`/projects/${r.id}`}
                className="group flex items-center gap-3 px-2 py-2.5 rounded-md hover:bg-muted/40 transition-colors"
              >
                <span className="text-[10.5px] font-semibold tabular-nums text-muted-foreground w-4">
                  {idx + 1}
                </span>
                <Avatar className="h-7 w-7 shrink-0 ring-0">
                  <AvatarImage src={r.ownerImage ?? undefined} />
                  <AvatarFallback
                    className={`text-[10px] font-semibold ring-1 ring-inset ${memberColor(r.id)}`}
                  >
                    {r.ownerName ? getInitials(r.ownerName) : "?"}
                  </AvatarFallback>
                </Avatar>
                <div className="min-w-0 flex-1">
                  <p className="text-[13px] font-semibold truncate group-hover:text-primary transition-colors leading-tight">
                    {r.name}
                  </p>
                  <p className="text-[10.5px] text-muted-foreground truncate leading-tight mt-0.5">
                    {r.ownerName ?? "Unowned"} · {r.totalTasks} task
                    {r.totalTasks === 1 ? "" : "s"} total
                  </p>
                </div>
                <span
                  className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-semibold tabular-nums ring-1 ring-inset shrink-0 ${config.chipClass}`}
                >
                  {r.count}
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </PulseCard>
  );
}

// ── Throughput chart (interactive) ────────────────────────────────────────────

type Granularity = "daily" | "weekly" | "monthly";

const GRANULARITY_LABELS: Record<Granularity, string> = {
  daily: "Daily",
  weekly: "Weekly",
  monthly: "Monthly",
};

function formatBucketDate(iso: string, gran: Granularity): string {
  const d = new Date(iso);
  if (gran === "daily") return format(d, "EEE, MMM d");
  if (gran === "weekly") return `Week of ${format(d, "MMM d")}`;
  return format(d, "MMMM yyyy");
}

function formatAxisTick(iso: string, gran: Granularity): string {
  const d = new Date(iso);
  if (gran === "daily") return format(d, "MMM d");
  if (gran === "weekly") return format(d, "MMM d");
  return format(d, "MMM");
}

function ThroughputCard({ data }: { data: ThroughputData }) {
  const [granularity, setGranularity] = useState<Granularity>("weekly");
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);

  const buckets = data[granularity];
  const labels = useMemo(
    () => ({
      thisLabel:
        granularity === "daily"
          ? "today"
          : granularity === "weekly"
          ? "this week"
          : "this month",
      prevLabel:
        granularity === "daily"
          ? "yesterday"
          : granularity === "weekly"
          ? "last week"
          : "last month",
      windowLabel:
        granularity === "daily"
          ? "30d"
          : granularity === "weekly"
          ? "12w"
          : "12m",
    }),
    [granularity]
  );

  const current = buckets[buckets.length - 1]?.count ?? 0;
  const previous = buckets[buckets.length - 2]?.count ?? 0;
  const delta = current - previous;
  const deltaPct = previous > 0 ? Math.round((delta / previous) * 100) : null;
  const trending = delta >= 0;

  // Chart geometry
  const W = 480;
  const H = 90;
  const PAD_X = 8;
  const PAD_Y = 8;
  const innerW = W - PAD_X * 2;
  const innerH = H - PAD_Y * 2;

  const max = Math.max(...buckets.map((b) => b.count), 1);
  const stepX = buckets.length > 1 ? innerW / (buckets.length - 1) : 0;

  const points = buckets.map((b, i) => ({
    x: PAD_X + i * stepX,
    y: PAD_Y + innerH - (b.count / max) * innerH,
    count: b.count,
    iso: b.date,
  }));

  const linePath = points
    .map((p, i) => `${i === 0 ? "M" : "L"} ${p.x.toFixed(1)} ${p.y.toFixed(1)}`)
    .join(" ");
  const areaPath =
    points.length > 0
      ? `${linePath} L ${points[points.length - 1].x.toFixed(1)} ${H} L ${points[0].x.toFixed(1)} ${H} Z`
      : "";

  // Labels for x-axis (show 3 ticks: start, middle, end)
  const tickIndices =
    buckets.length >= 3
      ? [0, Math.floor(buckets.length / 2), buckets.length - 1]
      : [0, buckets.length - 1].filter((i) => i >= 0);

  const hovered = hoverIdx !== null ? points[hoverIdx] : null;
  const hoveredBucket = hoverIdx !== null ? buckets[hoverIdx] : null;

  return (
    <PulseCard>
      <SectionHeader
        icon={Activity}
        title="Throughput"
        subtitle="Tasks completed across all projects"
        action={
          <div className="flex items-center gap-0.5 rounded-md p-0.5 bg-muted/50 ring-1 ring-inset ring-border/40">
            {(["daily", "weekly", "monthly"] as const).map((g) => (
              <button
                key={g}
                onClick={() => {
                  setGranularity(g);
                  setHoverIdx(null);
                }}
                className={`px-2 py-0.5 text-[10.5px] font-medium rounded-sm transition-colors ${
                  granularity === g
                    ? "bg-card text-foreground shadow-sm ring-1 ring-inset ring-border/60"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                {GRANULARITY_LABELS[g]}
              </button>
            ))}
          </div>
        }
      />

      <div className="space-y-3">
        <div className="flex items-baseline gap-3">
          <span className="text-[28px] font-bold tabular-nums tracking-tight text-foreground leading-none">
            {current}
          </span>
          <span className="text-[11px] text-muted-foreground">
            {labels.thisLabel}
          </span>
          {deltaPct !== null && (
            <span
              className={`ml-auto inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10.5px] font-semibold tabular-nums ring-1 ring-inset ${
                trending
                  ? "bg-emerald-500/12 text-emerald-600 dark:text-emerald-300 ring-emerald-500/25"
                  : "bg-rose-500/12 text-rose-600 dark:text-rose-300 ring-rose-500/25"
              }`}
              title={`${previous} ${labels.prevLabel}`}
            >
              {trending ? (
                <TrendingUp className="h-3 w-3" />
              ) : (
                <TrendingDown className="h-3 w-3" />
              )}
              {trending ? "+" : ""}
              {deltaPct}% vs {labels.prevLabel}
            </span>
          )}
        </div>

        {/* Chart + tooltip */}
        <div className="relative">
          <svg
            viewBox={`0 0 ${W} ${H}`}
            preserveAspectRatio="none"
            className="w-full h-[90px] text-primary"
            onMouseLeave={() => setHoverIdx(null)}
          >
            <defs>
              <linearGradient
                id="throughput-area"
                x1="0"
                y1="0"
                x2="0"
                y2="1"
              >
                <stop
                  offset="0%"
                  stopColor="currentColor"
                  stopOpacity="0.28"
                />
                <stop
                  offset="100%"
                  stopColor="currentColor"
                  stopOpacity="0"
                />
              </linearGradient>
            </defs>

            {/* Area fill */}
            {areaPath && <path d={areaPath} fill="url(#throughput-area)" />}

            {/* Line */}
            <path
              d={linePath}
              fill="none"
              stroke="currentColor"
              strokeWidth="1.5"
              strokeLinecap="round"
              strokeLinejoin="round"
            />

            {/* Hover guideline + dot */}
            {hovered && (
              <>
                <line
                  x1={hovered.x}
                  x2={hovered.x}
                  y1={PAD_Y}
                  y2={H - PAD_Y}
                  stroke="currentColor"
                  strokeWidth="1"
                  strokeDasharray="2 3"
                  opacity="0.4"
                />
                <circle
                  cx={hovered.x}
                  cy={hovered.y}
                  r="4"
                  fill="currentColor"
                  className="drop-shadow-md"
                />
                <circle
                  cx={hovered.x}
                  cy={hovered.y}
                  r="6"
                  fill="currentColor"
                  fillOpacity="0.2"
                />
              </>
            )}

            {/* End-cap dot when not hovering */}
            {!hovered && points.length > 0 && (
              <circle
                cx={points[points.length - 1].x}
                cy={points[points.length - 1].y}
                r="2.5"
                fill="currentColor"
              />
            )}

            {/* Hit zones — invisible, one per bucket */}
            {points.map((p, i) => {
              const w =
                buckets.length > 1 ? innerW / buckets.length : innerW;
              const x = PAD_X + i * stepX - w / 2;
              return (
                <rect
                  key={p.iso}
                  x={Math.max(0, x)}
                  y={0}
                  width={w}
                  height={H}
                  fill="transparent"
                  onMouseEnter={() => setHoverIdx(i)}
                  className="cursor-crosshair"
                />
              );
            })}
          </svg>

          {/* Floating tooltip */}
          {hovered && hoveredBucket && (
            <div
              className="pointer-events-none absolute -translate-x-1/2 -translate-y-full rounded-lg bg-card/95 backdrop-blur-sm ring-1 ring-border/60 shadow-lg px-2.5 py-1.5 z-10 dark:bg-[oklch(0.235_0.020_250)/0.95]"
              style={{
                left: `${(hovered.x / W) * 100}%`,
                top: `calc(${(hovered.y / H) * 100}% - 8px)`,
              }}
            >
              <p className="text-[10px] uppercase tracking-wide text-muted-foreground font-medium">
                {formatBucketDate(hoveredBucket.date, granularity)}
              </p>
              <p className="text-[15px] font-bold tabular-nums tracking-tight text-foreground leading-tight">
                {hoveredBucket.count}{" "}
                <span className="text-[10.5px] font-medium text-muted-foreground">
                  task{hoveredBucket.count === 1 ? "" : "s"}
                </span>
              </p>
            </div>
          )}
        </div>

        {/* X-axis labels — sparse */}
        <div className="relative h-3.5 -mt-2">
          {tickIndices.map((i) => (
            <span
              key={i}
              className="absolute text-[10px] text-muted-foreground tabular-nums -translate-x-1/2"
              style={{ left: `${(points[i].x / W) * 100}%` }}
            >
              {formatAxisTick(buckets[i].date, granularity)}
            </span>
          ))}
          <span className="absolute right-0 text-[10px] text-muted-foreground uppercase tracking-wide">
            last {labels.windowLabel}
          </span>
        </div>
      </div>
    </PulseCard>
  );
}

// ── Pipeline (segmented bar + stage list) ─────────────────────────────────────

function PipelineCard({ pipeline }: { pipeline: PipelineStatus[] }) {
  const ORDER = ["ONBOARDING", "IN_PROGRESS", "IN_REVIEW", "COMPLETED"];
  const ordered = ORDER.map((status) => {
    const found = pipeline.find((p) => p.status === status);
    return { status, count: found?.count ?? 0 };
  });
  const total = ordered.reduce((sum, p) => sum + p.count, 0);

  return (
    <PulseCard>
      <SectionHeader
        icon={ArrowUpRight}
        title="Pipeline"
        subtitle={`${total} project${total === 1 ? "" : "s"} across stages`}
      />

      {total === 0 ? (
        <p className="text-[12px] text-muted-foreground py-6 text-center">
          No projects in pipeline
        </p>
      ) : (
        <div className="space-y-4">
          <div className="flex h-2 w-full rounded-full overflow-hidden bg-muted-foreground/10 ring-1 ring-inset ring-foreground/[0.03]">
            {ordered.map((p) =>
              p.count > 0 ? (
                <div
                  key={p.status}
                  className={`h-full ${PIPELINE_FILL[p.status]} transition-all`}
                  style={{ width: `${(p.count / total) * 100}%` }}
                  title={`${STATUS_LABELS[p.status]}: ${p.count}`}
                />
              ) : null
            )}
          </div>

          <ul className="space-y-2">
            {ordered.map((p) => (
              <li
                key={p.status}
                className="flex items-center justify-between gap-2"
              >
                <div className="flex items-center gap-2 min-w-0">
                  <span
                    className={`h-1.5 w-1.5 rounded-full shrink-0 ${STATUS_DOT[p.status]}`}
                  />
                  <span className="text-[12px] text-foreground/80 truncate">
                    {STATUS_LABELS[p.status]}
                  </span>
                </div>
                <span className="text-[12px] font-semibold tabular-nums text-foreground/90">
                  {p.count}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </PulseCard>
  );
}

// ── Workload distribution ─────────────────────────────────────────────────────

function WorkloadCard({ workload }: { workload: AssigneeWorkload[] }) {
  const visible = workload.slice(0, 12);
  const max = Math.max(...visible.map((w) => w.count), 1);
  const overflow = workload.length - visible.length;

  return (
    <PulseCard>
      <SectionHeader
        icon={Users}
        title="Workload"
        subtitle={`Open tasks per teammate (${workload.length} active)`}
      />

      {workload.length === 0 ? (
        <p className="text-[12px] text-muted-foreground py-6 text-center">
          No assigned tasks
        </p>
      ) : (
        <div className="grid gap-x-6 gap-y-2 sm:grid-cols-2 lg:grid-cols-2">
          {visible.map((w) => {
            const pct = (w.count / max) * 100;
            const heat =
              w.count > max * 0.75
                ? "from-amber-500/70 to-amber-400"
                : w.count > max * 0.4
                ? "from-primary/70 to-primary"
                : "from-primary/40 to-primary/70";
            return (
              <div
                key={w.id}
                className="flex items-center gap-3"
                title={`${w.name}: ${w.count} open tasks`}
              >
                <Avatar className="h-6 w-6 shrink-0 ring-0">
                  <AvatarImage src={w.image ?? undefined} />
                  <AvatarFallback
                    className={`text-[9px] font-semibold ring-1 ring-inset ${memberColor(w.id)}`}
                  >
                    {getInitials(w.name)}
                  </AvatarFallback>
                </Avatar>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center justify-between gap-2 mb-1">
                    <span
                      className={`text-[12px] truncate ${
                        w.isDeactivated
                          ? "text-muted-foreground italic"
                          : "text-foreground/85"
                      }`}
                    >
                      {w.name}
                    </span>
                    <span className="text-[11px] font-semibold tabular-nums text-foreground/90 shrink-0">
                      {w.count}
                    </span>
                  </div>
                  <div className="h-[3px] w-full rounded-full bg-muted-foreground/10 overflow-hidden">
                    <div
                      className={`h-full rounded-full bg-gradient-to-r ${heat} transition-[width] duration-500`}
                      style={{ width: `${pct}%` }}
                    />
                  </div>
                </div>
              </div>
            );
          })}
          {overflow > 0 && (
            <p className="text-[10.5px] text-muted-foreground pt-1 col-span-full">
              +{overflow} more
            </p>
          )}
        </div>
      )}
    </PulseCard>
  );
}

// ── Main exported section ─────────────────────────────────────────────────────

export function CompanyPulse({ data }: { data: CompanyPulseData }) {
  return (
    <section className="pt-2 space-y-6">
      <div className="flex items-center gap-3">
        <p className="inline-flex items-center gap-2 text-[11px] font-medium uppercase tracking-[0.14em] text-primary">
          <Sparkles className="h-3 w-3" />
          Company Pulse
        </p>
        <div className="flex-1 h-px bg-gradient-to-r from-primary/40 via-border/60 to-transparent" />
        {data.totalOverdue > 0 && (
          <span className="inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[10.5px] font-semibold bg-rose-500/12 text-rose-600 dark:text-rose-300 ring-1 ring-inset ring-rose-500/25 tabular-nums">
            <AlertTriangle className="h-3 w-3" />
            {data.totalOverdue} overdue
          </span>
        )}
      </div>

      {/* Row 1: Top-5 Overdue + Top-5 Urgent */}
      <div className="grid gap-4 grid-cols-1 lg:grid-cols-2">
        <AttentionCard rows={data.topOverdue} variant="overdue" />
        <AttentionCard rows={data.topUrgent} variant="urgent" />
      </div>

      {/* Row 2: Throughput (col-span-2) + Pipeline (col-span-1) */}
      <div className="grid gap-4 grid-cols-1 lg:grid-cols-3">
        <div className="lg:col-span-2">
          <ThroughputCard data={data.throughput} />
        </div>
        <PipelineCard pipeline={data.pipeline} />
      </div>

      {/* Row 3: Workload (full width, two-column inside) */}
      <WorkloadCard workload={data.workload} />
    </section>
  );
}
