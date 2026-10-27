"use client";

import { BarChart3 } from "lucide-react";
import type { ResultsByType } from "@/actions/seo-fixes";
import { TypeChip, fmtSigned } from "./fix-shared";

/* Which kinds of fixes actually move clicks — the evidence for one-click apply later. */
export function ResultsTab({ byType }: { byType: ResultsByType[] }) {
  const measured = byType.reduce((s, t) => s + t.measured, 0);
  if (measured === 0) {
    return (
      <div className="rounded-2xl border border-dashed border-border/60 bg-card/20 px-6 py-16 text-center">
        <span className="mx-auto grid h-12 w-12 place-items-center rounded-2xl bg-primary/10 ring-1 ring-inset ring-primary/20">
          <BarChart3 className="h-5 w-5 text-primary" />
        </span>
        <p className="mt-3 text-[14px] font-semibold">No results yet</p>
        <p className="mt-1 text-[12.5px] text-muted-foreground">Results appear 34 days after the first fix is marked done.</p>
      </div>
    );
  }
  return (
    <div className="overflow-auto rounded-2xl border border-border/60">
      <table className="w-full min-w-[640px] text-[12.5px]">
        <thead className="bg-card">
          <tr className="text-left text-[10.5px] uppercase tracking-wide text-muted-foreground">
            <th className="p-2.5">Fix type</th>
            <th className="p-2.5 text-center">Done</th>
            <th className="p-2.5 text-center">Measured</th>
            <th className="p-2.5">Median CTR change</th>
            <th className="p-2.5">Total click change</th>
          </tr>
        </thead>
        <tbody>
          {byType.map((t) => (
            <tr key={t.type} className="border-t border-border/50">
              <td className="p-2.5">
                <TypeChip type={t.type} />
              </td>
              <td className="p-2.5 text-center tabular-nums">{t.count}</td>
              <td className="p-2.5 text-center tabular-nums">{t.measured}</td>
              <td className="p-2.5 tabular-nums">{t.medianCtrDelta == null ? "—" : `${fmtSigned(t.medianCtrDelta * 100, 2)} pts`}</td>
              <td
                className={`p-2.5 tabular-nums ${t.totalClickDelta > 0 ? "text-emerald-600 dark:text-emerald-400" : t.totalClickDelta < 0 ? "text-rose-600 dark:text-rose-300" : ""}`}
              >
                {t.measured ? fmtSigned(t.totalClickDelta) : "—"}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
