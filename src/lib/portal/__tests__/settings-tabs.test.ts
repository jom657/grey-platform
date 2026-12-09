import { pickSettingsTab, settingsTabHref, SETTINGS_TABS } from "../settings-tabs";

describe("settings tabs", () => {
  it("falls back to general", () => {
    expect(pickSettingsTab("bogus")).toBe("general");
    expect(pickSettingsTab(undefined)).toBe("general");
    for (const t of SETTINGS_TABS) expect(pickSettingsTab(t)).toBe(t);
  });
  it("builds hrefs", () => {
    expect(settingsTabHref("accounts", "GOOGLE_GBP")).toBe("/portal/settings?tab=accounts&focus=GOOGLE_GBP");
    expect(settingsTabHref("team")).toBe("/portal/settings?tab=team");
  });
});
