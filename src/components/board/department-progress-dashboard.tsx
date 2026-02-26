"use client";

import { ColumnWithTasks } from "@/types";
import { getDepartmentColor } from "@/lib/department-colors";
import { BarChart3, Building2 } from "lucide-react";
import { ScrollArea } from "@/components/ui/scroll-area";

interface DepartmentProgressDashboardProps {
  columns: ColumnWithTasks[];
  projectDepartments: { id: string; name: string }[];
}

export function DepartmentProgressDashboard({
  columns,
  projectDepartments,
}: DepartmentProgressDashboardProps) {
  if (projectDepartments.length === 0) {
    return (
      <div className="flex flex-1 items-center justify-center p-12 text-center">
        <div className="space-y-2">
          <Building2 className="h-10 w-10 mx-auto text-muted-foreground/40" />
          <p className="text-muted-foreground">No departments assigned to this project.</p>
        </div>
      </div>
    );
  }

  // Compute per-department stats across all columns
  const stats = projectDepartments.map((dept) => {
    const byColumn: { id: string; name: string; color: string; count: number }[] = [];
    let total = 0;

    for (const col of columns) {
      const count = col.tasks.filter((t) =>
        t.departments.some((d) => d.id === dept.id)
      ).length;
      if (count > 0) {
        byColumn.push({ id: col.id, name: col.name, color: col.color, count });
        total += count;
      }
    }

    return { dept, byColumn, total };
  });

  const totalAllTasks = stats.reduce((sum, s) => sum + s.total, 0);

  return (
    <ScrollArea className="h-full w-full">
      <div className="p-6 space-y-5">
        {/* Header */}
        <div className="flex items-center gap-2">
          <BarChart3 className="h-5 w-5 text-muted-foreground" />
          <h2 className="text-lg font-semibold">Department Progress</h2>
          <span className="text-sm text-muted-foreground">
            — {totalAllTasks} task{totalAllTasks !== 1 ? "s" : ""} total
          </span>
        </div>

        {/* Cards grid */}
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
          {stats.map(({ dept, byColumn, total }) => {
            const color = getDepartmentColor(dept.id);

            return (
              <div
                key={dept.id}
                className="rounded-lg border bg-card shadow-sm p-4 space-y-3"
              >
                {/* Card header */}
                <div className="flex items-center justify-between">
                  <span
                    className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-semibold ${color.bg} ${color.text}`}
                  >
                    <Building2 className="h-3.5 w-3.5" />
                    {dept.name}
                  </span>
                  <span className="text-sm tabular-nums">
                    <span className="font-semibold">{total}</span>{" "}
                    <span className="text-muted-foreground">
                      task{total !== 1 ? "s" : ""}
                    </span>
                  </span>
                </div>

                {total === 0 ? (
                  <p className="text-xs text-muted-foreground italic">
                    No tasks assigned
                  </p>
                ) : (
                  <>
                    {/* Stacked progress bar */}
                    <div className="flex h-3 w-full overflow-hidden rounded-full bg-muted gap-0.5">
                      {byColumn.map(({ id, name, color: colColor, count }) => (
                        <div
                          key={id}
                          title={`${name}: ${count} task${count !== 1 ? "s" : ""}`}
                          className="transition-all first:rounded-l-full last:rounded-r-full"
                          style={{
                            width: `${(count / total) * 100}%`,
                            backgroundColor: colColor,
                          }}
                        />
                      ))}
                    </div>

                    {/* Per-column breakdown */}
                    <div className="space-y-2 pt-0.5">
                      {byColumn.map(({ id, name, color: colColor, count }) => (
                        <div key={id} className="flex items-center gap-2">
                          <div
                            className="h-2.5 w-2.5 rounded-full shrink-0"
                            style={{ backgroundColor: colColor }}
                          />
                          <span className="flex-1 text-xs text-muted-foreground truncate">
                            {name}
                          </span>
                          {/* Mini bar */}
                          <div className="h-1.5 w-16 rounded-full bg-muted overflow-hidden">
                            <div
                              className="h-full rounded-full"
                              style={{
                                width: `${(count / total) * 100}%`,
                                backgroundColor: colColor,
                              }}
                            />
                          </div>
                          <span className="text-xs font-semibold tabular-nums w-4 text-right">
                            {count}
                          </span>
                        </div>
                      ))}
                    </div>
                  </>
                )}
              </div>
            );
          })}
        </div>
      </div>
    </ScrollArea>
  );
}
