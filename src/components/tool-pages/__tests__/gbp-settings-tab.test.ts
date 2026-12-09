/**
 * @jest-environment node
 */
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { SettingsTab } from "../gbp/SettingsTab";
import type { GbpAutomationConfig } from "@prisma/client";

const config = {
  id: "cfg1", clientAccountId: "c1", enabled: true, monitorEnabled: false, replyMode: "MANUAL", autoPostMinStars: 4,
  signature: null, replyInstructions: null, alertsEnabled: true, notifyDiscord: true, notifyInApp: true, notifyEmail: false,
  notifyWhatsapp: null, negativeThreshold: 3, timezone: "America/New_York",
} as unknown as GbpAutomationConfig;
const actions = { save: jest.fn(async () => ({ ok: true as const })), learnVoice: jest.fn() };
const html = (host: "team" | "portal") => renderToStaticMarkup(createElement(SettingsTab, { clientId: "c1", config, actions, host }));

it("shows the Discord alert toggle to the team only (it posts to the platform team's Discord)", () => {
  expect(html("team")).toContain(">Discord<");
  expect(html("portal")).not.toContain("Discord");
  expect(html("portal")).toContain(">Email<");
});
