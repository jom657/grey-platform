"use client";

import { Moon, Sun } from "lucide-react";
import { useTheme } from "next-themes";

export function ReportThemeToggle() {
  const { resolvedTheme, setTheme } = useTheme();
  return (
    <button
      type="button"
      aria-label="Switch light or dark"
      onClick={() => setTheme(resolvedTheme === "dark" ? "light" : "dark")}
      className="report-tool flex h-11 w-11 items-center justify-center rounded-full border border-border text-foreground hover:bg-muted"
    >
      <Sun className="hidden h-[18px] w-[18px] dark:block" aria-hidden />
      <Moon className="h-[18px] w-[18px] dark:hidden" aria-hidden />
    </button>
  );
}
