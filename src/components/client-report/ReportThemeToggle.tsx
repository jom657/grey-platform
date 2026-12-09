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
      className="report-tool report-icon-btn an-press flex h-[44px] w-[44px] shrink-0 items-center justify-center rounded-full text-foreground"
    >
      <Sun className="hidden h-[18px] w-[18px] dark:block" aria-hidden />
      <Moon className="h-[18px] w-[18px] dark:hidden" aria-hidden />
    </button>
  );
}
