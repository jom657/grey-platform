// The Settings page's tab row: an underlined row of links (server-rendered, the tab lives in ?tab=).
import Link from "next/link";
import { cn } from "@/lib/utils";
import { SETTINGS_TABS, SETTINGS_TAB_LABELS, settingsTabHref, type SettingsTab } from "@/lib/portal/settings-tabs";

export function SettingsTabs({ active }: { active: SettingsTab }) {
  return (
    <nav aria-label="Settings" className="flex gap-1 overflow-x-auto border-b border-border [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
      {SETTINGS_TABS.map((t) => {
        const on = t === active;
        return (
          <Link
            key={t}
            href={settingsTabHref(t)}
            aria-current={on ? "page" : undefined}
            className={cn(
              "-mb-px flex min-h-[44px] items-center whitespace-nowrap border-b-2 px-3.5 font-medium",
              on ? "border-primary font-semibold text-foreground" : "border-transparent text-muted-foreground hover:text-foreground",
            )}
          >
            {SETTINGS_TAB_LABELS[t]}
          </Link>
        );
      })}
    </nav>
  );
}
