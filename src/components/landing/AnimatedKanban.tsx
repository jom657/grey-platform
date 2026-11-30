"use client";

import Image from "next/image";
import { CheckCircle2, GripVertical } from "lucide-react";
import { usePlatformBrand } from "@/components/shared/brand-context";

/**
 * Kanban mockup with one card auto-dragging from "To Do" to "In Progress"
 * on a 9-second loop. Animation lives in globals.css (.kanban-drag-card).
 *
 * Mobile: 3 columns shrink gracefully; the dragged card still travels its
 * column-width via `calc(100% + 16px)`, so it works at any width.
 */
export function AnimatedKanban() {
  const brand = usePlatformBrand();
  return (
    <div className="drift-soft relative">
      {/* Glow halo */}
      <div
        className="pointer-events-none absolute -inset-8 rounded-[32px] opacity-60 blur-3xl breath-glow"
        style={{
          background:
            "linear-gradient(135deg, oklch(0.78 0.18 230 / 0.22) 0%, oklch(0.62 0.18 235 / 0.14) 100%)",
        }}
      />

      <div
        className="relative rounded-2xl bg-card/40 border border-border/60 backdrop-blur-xl p-3 sm:p-5 shadow-2xl"
        style={{
          boxShadow:
            "0 32px 80px -16px oklch(0 0 0 / 0.6), inset 0 1px 0 oklch(from var(--foreground) l c h / 0.07)",
        }}
      >
        {/* Window chrome */}
        <div className="mb-4 flex items-center justify-between pb-3 border-b border-border/40">
          <div className="flex items-center gap-1.5">
            <div className="h-2.5 w-2.5 rounded-full bg-rose-500/70" />
            <div className="h-2.5 w-2.5 rounded-full bg-amber-500/70" />
            <div className="h-2.5 w-2.5 rounded-full bg-emerald-500/70" />
          </div>
          <div className="flex items-center gap-1.5 text-[10px] sm:text-[11px] text-foreground/45">
            <div className="relative h-3.5 w-3.5">
              <Image
                src="/logo_final.png"
                alt=""
                fill
                sizes="14px"
                className="object-contain"
                style={{ mixBlendMode: "screen" }}
              />
            </div>
            <span className="font-medium">{brand.name} · Web Design Sprint</span>
          </div>
          <div className="hidden sm:block sm:w-12" />
        </div>

        {/* Columns */}
        <div className="grid grid-cols-3 gap-2 sm:gap-4">
          {/* To Do */}
          <div className="space-y-2 sm:space-y-2.5 relative">
            <ColumnHeader dot="bg-primary" label="To Do" count={3} />

            <MockTaskCard title="Design system audit" priority="HIGH" priorityColor="amber" />
            <MockTaskCard title="API integration" priority="URGENT" priorityColor="rose" />

            {/* The auto-dragging card */}
            <div className="kanban-drag-card relative z-20">
              <MockTaskCard
                title="Onboarding flow"
                priority="MEDIUM"
                priorityColor="primary"
                lifted
              />
            </div>
          </div>

          {/* In Progress */}
          <div className="space-y-2 sm:space-y-2.5">
            <ColumnHeader dot="bg-amber-500" label="In Progress" count={2} />
            <MockTaskCard
              title="Dashboard redesign"
              priority="HIGH"
              priorityColor="amber"
              avatar="JD"
            />
            <MockTaskCard
              title="Email notifications"
              priority="MEDIUM"
              priorityColor="primary"
              avatar="SK"
            />
          </div>

          {/* Done */}
          <div className="space-y-2 sm:space-y-2.5">
            <ColumnHeader dot="bg-emerald-500" label="Done" count={2} />
            <DoneCard title="Auth system" />
            <DoneCard title="Database schema" />
          </div>
        </div>
      </div>
    </div>
  );
}

/* ─── Helpers ─────────────────────────────────────────────────── */

function ColumnHeader({ dot, label, count }: { dot: string; label: string; count: number }) {
  return (
    <div className="flex items-center gap-1.5 sm:gap-2 text-[9px] sm:text-[10.5px] font-semibold uppercase tracking-[0.10em] sm:tracking-[0.12em] text-foreground/55">
      <div className={`h-1.5 w-1.5 rounded-full ${dot}`} />
      <span className="truncate">{label}</span>
      <span className="ml-auto text-foreground/30">{count}</span>
    </div>
  );
}

function MockTaskCard({
  title,
  priority,
  priorityColor,
  avatar,
  lifted = false,
}: {
  title: string;
  priority: string;
  priorityColor: "rose" | "amber" | "primary";
  avatar?: string;
  lifted?: boolean;
}) {
  const priorityStyle: Record<string, string> = {
    rose: "bg-rose-500",
    amber: "bg-amber-500",
    primary: "bg-primary",
  };
  return (
    <div
      className={`rounded-xl p-2.5 sm:p-3 bg-card/70 border border-border/60 transition-all hover:border-primary/40 ${
        lifted ? "shadow-[0_18px_32px_-8px_oklch(0_0_0_/_0.55),0_0_0_1px_oklch(from_var(--primary)_l_c_h_/_0.30)]" : ""
      }`}
    >
      <div className="flex items-start gap-1.5 sm:gap-2">
        <GripVertical className="mt-0.5 h-3 w-3 sm:h-3.5 sm:w-3.5 shrink-0 text-foreground/25" />
        <div className="min-w-0 flex-1">
          <p className="truncate text-[10px] sm:text-xs font-medium sm:text-sm text-foreground/85">
            {title}
          </p>
          <div className="mt-1 sm:mt-1.5 flex items-center justify-between gap-2">
            <div className="flex items-center gap-1 sm:gap-1.5">
              <span
                className={`inline-block h-1.5 w-1.5 rounded-full ${priorityStyle[priorityColor]}`}
              />
              <span className="text-[8px] sm:text-[9.5px] uppercase tracking-wider text-foreground/40">
                {priority}
              </span>
            </div>
            {avatar && (
              <div className="hidden sm:flex h-5 w-5 items-center justify-center rounded-full bg-primary/20 text-[8.5px] font-bold text-primary">
                {avatar}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

function DoneCard({ title }: { title: string }) {
  return (
    <div className="rounded-xl p-2.5 sm:p-3 bg-card/30 border border-border/40 opacity-60">
      <div className="flex items-start gap-1.5 sm:gap-2">
        <CheckCircle2 className="mt-0.5 h-3 w-3 sm:h-3.5 sm:w-3.5 shrink-0 text-emerald-500" />
        <p className="truncate text-[10px] sm:text-xs font-medium line-through text-muted-foreground sm:text-sm">
          {title}
        </p>
      </div>
    </div>
  );
}
