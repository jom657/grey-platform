"use client";

// ── Types ─────────────────────────────────────────────────────────────────────
export type AssigneeCount = {
  id: string;
  name: string;
  count: number;
  isDeactivated: boolean;
};

export type StatusCount = {
  status: string;
  count: number;
};

export type DashboardStatsData = {
  totalTasks: number;
  openTasks: number;
  overdueTasks: number;
  completedTasks: number;
  tasksByAssignee: AssigneeCount[];
  projectsByStatus: StatusCount[];
};

// ── Colour palettes ────────────────────────────────────────────────────────────
const ASSIGNEE_COLORS = [
  "#6366f1", "#f59e0b", "#22c55e", "#ec4899", "#8b5cf6",
  "#14b8a6", "#f97316", "#3b82f6", "#84cc16", "#ef4444",
  "#a855f7", "#0ea5e9", "#10b981", "#f43f5e", "#d97706",
  "#64748b", "#06b6d4", "#fb923c", "#a3e635", "#e11d48",
];

const STATUS_COLORS: Record<string, string> = {
  ONBOARDING:  "#94a3b8",
  IN_PROGRESS: "#3b82f6",
  IN_REVIEW:   "#f59e0b",
  COMPLETED:   "#22c55e",
  CANCELED:    "#ef4444",
};

const STATUS_LABELS: Record<string, string> = {
  ONBOARDING:  "Onboarding",
  IN_PROGRESS: "In Progress",
  IN_REVIEW:   "In Review",
  COMPLETED:   "Completed",
  CANCELED:    "Canceled",
};

// ── SVG Donut Chart ────────────────────────────────────────────────────────────
interface PieSlice {
  label: string;
  value: number;
  color: string;
}

function DonutChart({
  data,
  centerLabel,
  centerValue,
}: {
  data: PieSlice[];
  centerLabel: string;
  centerValue: number;
}) {
  if (data.length === 0) {
    return (
      <div className="flex items-center justify-center h-48 text-sm text-muted-foreground">
        No data
      </div>
    );
  }

  const total = data.reduce((s, d) => s + d.value, 0);
  const cx = 130;
  const cy = 130;
  const r  = 100;

  let startAngle = -Math.PI / 2;

  const slices = data.map((d) => {
    const angle    = total > 0 ? (d.value / total) * 2 * Math.PI : 0;
    const endAngle = startAngle + angle;
    const slice    = { ...d, startAngle, endAngle, midAngle: startAngle + angle / 2, angle };
    startAngle     = endAngle;
    return slice;
  });

  return (
    <svg viewBox="0 0 260 260" className="w-full max-w-[220px]" aria-label="Chart">
      {slices.map((s, i) => {
        if (s.angle < 0.001) return null;
        const x1 = cx + r * Math.cos(s.startAngle);
        const y1 = cy + r * Math.sin(s.startAngle);
        const x2 = cx + r * Math.cos(s.endAngle);
        const y2 = cy + r * Math.sin(s.endAngle);
        const large = s.angle > Math.PI ? 1 : 0;
        const pathD = `M ${cx} ${cy} L ${x1} ${y1} A ${r} ${r} 0 ${large} 1 ${x2} ${y2} Z`;

        return (
          <path
            key={i}
            d={pathD}
            fill={s.color}
            stroke="white"
            strokeWidth="1.5"
            className="transition-opacity hover:opacity-80"
          />
        );
      })}

      {/* Donut hole */}
      <circle cx={cx} cy={cy} r={44} fill="white" className="dark:fill-[#09090b]" />
      <text x={cx} y={cy - 7} textAnchor="middle" fontSize="11" fill="currentColor" className="opacity-50">
        {centerLabel}
      </text>
      <text x={cx} y={cy + 12} textAnchor="middle" fontSize="20" fontWeight="700" fill="currentColor">
        {centerValue}
      </text>
    </svg>
  );
}

// ── Legend List ────────────────────────────────────────────────────────────────
function Legend({ items }: { items: { label: string; value: number; color: string }[] }) {
  return (
    <div className="flex-1 min-w-0 space-y-1 max-h-60 overflow-y-auto pr-1">
      {items.map((item, i) => (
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
  );
}

// ── Progress Bar ───────────────────────────────────────────────────────────────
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

// ── Stat Card ──────────────────────────────────────────────────────────────────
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

// ── Main exported component ────────────────────────────────────────────────────
export function DashboardStats({ stats }: { stats: DashboardStatsData }) {
  const progress =
    stats.totalTasks > 0
      ? Math.round((stats.completedTasks / stats.totalTasks) * 100)
      : 0;

  const assigneePieData: PieSlice[] = stats.tasksByAssignee.map((a, i) => ({
    label: a.isDeactivated ? `${a.name} (Deactivated)` : a.name,
    value: a.count,
    color: ASSIGNEE_COLORS[i % ASSIGNEE_COLORS.length],
  }));

  const statusPieData: PieSlice[] = stats.projectsByStatus.map((s) => ({
    label: STATUS_LABELS[s.status] ?? s.status,
    value: s.count,
    color: STATUS_COLORS[s.status] ?? "#94a3b8",
  }));

  const totalProjects = stats.projectsByStatus.reduce((sum, s) => sum + s.count, 0);

  return (
    <div className="space-y-6">
      {/* ── Stat cards ── */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <StatCard title="Open Tasks"    value={stats.openTasks} />
        <StatCard title="Overdue Tasks" value={stats.overdueTasks} accent="text-red-500" />
        <StatCard title="Total Tasks"   value={stats.totalTasks} />
      </div>

      {/* ── Overall Progress ── */}
      <div className="rounded-xl border bg-card p-6 shadow-sm space-y-4">
        <h3 className="font-semibold">Overall Progress Towards Completion</h3>
        <ProgressBar value={progress} />
        <p className="text-sm text-muted-foreground">
          {stats.completedTasks.toLocaleString()} of {stats.totalTasks.toLocaleString()} tasks completed
        </p>
      </div>

      {/* ── Two charts side by side ── */}
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-6">
        {/* Projects by Status */}
        <div className="rounded-xl border bg-card p-6 shadow-sm">
          <h3 className="font-semibold mb-6">Projects by Status</h3>
          {statusPieData.length === 0 ? (
            <p className="text-sm text-muted-foreground text-center py-8">No projects</p>
          ) : (
            <div className="flex flex-col sm:flex-row gap-6 items-center">
              <div className="flex-shrink-0 flex justify-center">
                <DonutChart
                  data={statusPieData}
                  centerLabel="Total"
                  centerValue={totalProjects}
                />
              </div>
              <Legend items={statusPieData} />
            </div>
          )}
        </div>

        {/* Open Tasks by Assignee */}
        <div className="rounded-xl border bg-card p-6 shadow-sm">
          <h3 className="font-semibold mb-6">Open Tasks by Assignee</h3>
          {assigneePieData.length === 0 ? (
            <p className="text-sm text-muted-foreground text-center py-8">No open tasks</p>
          ) : (
            <div className="flex flex-col sm:flex-row gap-6 items-center">
              <div className="flex-shrink-0 flex justify-center">
                <DonutChart
                  data={assigneePieData}
                  centerLabel="Open"
                  centerValue={stats.openTasks}
                />
              </div>
              <Legend items={assigneePieData} />
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
