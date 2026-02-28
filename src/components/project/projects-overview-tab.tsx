"use client";

export type AssigneeCount = {
  id: string;
  name: string;
  count: number;
  isDeactivated: boolean;
};

export type OverviewStats = {
  totalTasks: number;
  openTasks: number;
  overdueTasks: number;
  completedTasks: number;
  tasksByAssignee: AssigneeCount[];
};

// ── Palette ──────────────────────────────────────────────────────────────────
const COLORS = [
  "#6366f1", "#f59e0b", "#22c55e", "#ec4899", "#8b5cf6",
  "#14b8a6", "#f97316", "#3b82f6", "#84cc16", "#ef4444",
  "#a855f7", "#0ea5e9", "#10b981", "#f43f5e", "#d97706",
  "#64748b", "#06b6d4", "#fb923c", "#a3e635", "#e11d48",
];

// ── SVG Pie Chart ─────────────────────────────────────────────────────────────
interface PieSlice {
  label: string;
  value: number;
  color: string;
}

function SvgPieChart({ data }: { data: PieSlice[] }) {
  if (data.length === 0) {
    return (
      <div className="flex items-center justify-center h-48 text-sm text-muted-foreground">
        No open tasks
      </div>
    );
  }

  const total = data.reduce((s, d) => s + d.value, 0);
  const cx = 130;
  const cy = 130;
  const r  = 100;

  let startAngle = -Math.PI / 2;

  const slices = data.map((d) => {
    const angle    = (d.value / total) * 2 * Math.PI;
    const midAngle = startAngle + angle / 2;
    const endAngle = startAngle + angle;
    const slice    = { ...d, startAngle, endAngle, midAngle, angle };
    startAngle     = endAngle;
    return slice;
  });

  return (
    <svg
      viewBox="0 0 260 260"
      className="w-full max-w-[260px]"
      aria-label="Open tasks by assignee pie chart"
    >
      {slices.map((s, i) => {
        const x1 = cx + r * Math.cos(s.startAngle);
        const y1 = cy + r * Math.sin(s.startAngle);
        const x2 = cx + r * Math.cos(s.endAngle);
        const y2 = cy + r * Math.sin(s.endAngle);
        const large = s.angle > Math.PI ? 1 : 0;
        const d = `M ${cx} ${cy} L ${x1} ${y1} A ${r} ${r} 0 ${large} 1 ${x2} ${y2} Z`;

        return (
          <path
            key={i}
            d={d}
            fill={s.color}
            stroke="white"
            strokeWidth="1.5"
            className="transition-opacity hover:opacity-80"
          />
        );
      })}

      {/* Donut hole */}
      <circle cx={cx} cy={cy} r={42} fill="white" className="dark:fill-[#09090b]" />
      <text x={cx} y={cy - 6} textAnchor="middle" fontSize="12" fill="currentColor" className="opacity-60">
        Total
      </text>
      <text x={cx} y={cy + 12} textAnchor="middle" fontSize="18" fontWeight="600" fill="currentColor">
        {total}
      </text>
    </svg>
  );
}

// ── Stat Card ─────────────────────────────────────────────────────────────────
function StatCard({
  title,
  value,
  accent,
}: {
  title: string;
  value: number;
  accent?: string;
}) {
  return (
    <div className="rounded-xl border bg-card p-5 shadow-sm">
      <p className="text-sm font-medium text-muted-foreground">{title}</p>
      <p className={`mt-2 text-4xl font-bold ${accent ?? "text-foreground"}`}>
        {value.toLocaleString()}
      </p>
    </div>
  );
}

// ── Progress Bar ──────────────────────────────────────────────────────────────
function ProgressBar({ value }: { value: number }) {
  const color =
    value === 100
      ? "bg-emerald-500"
      : value >= 60
      ? "bg-blue-500"
      : value >= 30
      ? "bg-amber-500"
      : "bg-muted-foreground/30";

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between text-sm">
        <span className="text-muted-foreground">Completion</span>
        <span className="font-semibold">{value}%</span>
      </div>
      <div className="h-3 rounded-full bg-muted overflow-hidden">
        <div
          className={`h-full rounded-full transition-all duration-500 ${color}`}
          style={{ width: `${value}%` }}
        />
      </div>
    </div>
  );
}

// ── Main Component ────────────────────────────────────────────────────────────
export function ProjectsOverviewTab({ stats }: { stats: OverviewStats }) {
  const progress =
    stats.totalTasks > 0
      ? Math.round((stats.completedTasks / stats.totalTasks) * 100)
      : 0;

  const pieData: PieSlice[] = stats.tasksByAssignee.map((a, i) => ({
    label: a.isDeactivated ? `${a.name} (Deactivated)` : a.name,
    value: a.count,
    color: COLORS[i % COLORS.length],
  }));

  return (
    <div className="space-y-6">
      {/* ── Stat cards ── */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <StatCard title="Open Tasks"    value={stats.openTasks} />
        <StatCard title="Overdue Tasks" value={stats.overdueTasks} accent="text-red-500" />
        <StatCard title="Total Tasks"   value={stats.totalTasks} />
      </div>

      {/* ── Progress ── */}
      <div className="rounded-xl border bg-card p-6 shadow-sm space-y-4">
        <h3 className="font-semibold">Overall Progress Towards Completion</h3>
        <ProgressBar value={progress} />
        <p className="text-sm text-muted-foreground">
          {stats.completedTasks.toLocaleString()} of {stats.totalTasks.toLocaleString()} tasks completed
        </p>
      </div>

      {/* ── Open tasks by assignee ── */}
      <div className="rounded-xl border bg-card p-6 shadow-sm">
        <h3 className="font-semibold mb-6">Open Tasks by Assignee</h3>

        {pieData.length === 0 ? (
          <p className="text-sm text-muted-foreground text-center py-8">
            No open tasks
          </p>
        ) : (
          <div className="flex flex-col lg:flex-row gap-8 items-start">
            {/* Pie */}
            <div className="flex-shrink-0 w-full lg:w-auto flex justify-center">
              <SvgPieChart data={pieData} />
            </div>

            {/* Legend */}
            <div className="flex-1 min-w-0">
              <div className="space-y-1 max-h-72 overflow-y-auto pr-1">
                {pieData.map((item, i) => (
                  <div
                    key={i}
                    className="flex items-center justify-between gap-3 rounded-md px-2 py-1.5 hover:bg-muted/50 transition-colors"
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <span
                        className="flex-shrink-0 h-3 w-3 rounded-full"
                        style={{ backgroundColor: item.color }}
                      />
                      <span className="text-sm truncate" title={item.label}>
                        {item.label}
                      </span>
                    </div>
                    <span className="flex-shrink-0 text-sm font-semibold tabular-nums">
                      {item.value}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
