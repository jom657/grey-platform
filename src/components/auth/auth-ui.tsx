import type { ReactNode } from "react";
import { AlertCircle, CheckCircle2 } from "lucide-react";

// Shared pieces of the team sign-in forms (/login, /forgot-password,
// /reset-password, /register), so the four pages read as one.

export const authInputClass =
  "h-12 rounded-xl border-border bg-card px-4 text-[15px] caret-primary shadow-none transition-[border-color,box-shadow] placeholder:text-muted-foreground/80 focus-visible:border-primary focus-visible:ring-4 focus-visible:ring-primary/15";

export const authTitleClass =
  "text-[2.5rem] font-extrabold leading-none tracking-[-0.035em] text-foreground";

export const authLabelClass = "text-sm font-medium text-foreground";

export const authSubmitClass =
  "h-12 w-full rounded-full bg-primary text-[15px] font-bold text-primary-foreground shadow-[0_10px_24px_-12px_oklch(from_var(--primary)_l_c_h_/_0.8)] transition-[transform,background-color] hover:bg-primary/90 active:scale-[0.98] disabled:opacity-70";

export function AuthHeading({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="space-y-3">
      <h1 className={authTitleClass}>{title}</h1>
      {children && <p className="text-[15px] leading-relaxed text-muted-foreground">{children}</p>}
    </div>
  );
}

export function AuthAlert({ tone = "error", children }: { tone?: "error" | "success"; children: ReactNode }) {
  const Icon = tone === "error" ? AlertCircle : CheckCircle2;
  return (
    <div
      role={tone === "error" ? "alert" : "status"}
      className={
        tone === "error"
          ? "flex gap-3 rounded-xl border border-destructive/30 bg-destructive/[0.07] px-4 py-3 text-sm leading-relaxed text-foreground"
          : "flex gap-3 rounded-xl border border-emerald-500/30 bg-emerald-500/[0.08] px-4 py-3 text-sm leading-relaxed text-foreground"
      }
    >
      <Icon
        className={tone === "error" ? "mt-0.5 h-4 w-4 shrink-0 text-destructive" : "mt-0.5 h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400"}
      />
      <div>{children}</div>
    </div>
  );
}
