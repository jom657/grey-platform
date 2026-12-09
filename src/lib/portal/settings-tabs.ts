// The agency Settings page's tabs (the tab lives in ?tab=).
export const SETTINGS_TABS = ["general", "accounts", "team", "playbook", "intake", "features"] as const;
export type SettingsTab = (typeof SETTINGS_TABS)[number];

export const SETTINGS_TAB_LABELS: Record<SettingsTab, string> = {
  general: "General",
  accounts: "Connected accounts",
  team: "Team",
  playbook: "Playbook",
  intake: "Intake form",
  features: "Plan & features",
};

export function pickSettingsTab(raw: string | undefined): SettingsTab {
  return (SETTINGS_TABS as readonly string[]).includes(raw ?? "") ? (raw as SettingsTab) : "general";
}

export function settingsTabHref(tab: SettingsTab, focus?: string): string {
  const q = new URLSearchParams({ tab });
  if (focus) q.set("focus", focus);
  return `/portal/settings?${q.toString()}`;
}
