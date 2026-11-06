/**
 * @jest-environment node
 */
jest.mock("@/lib/prisma", () => ({
  __esModule: true,
  default: {
    clientAccount: { findMany: jest.fn() },
    callrailLead: { findMany: jest.fn(), updateMany: jest.fn() },
  },
}));
jest.mock("@/lib/notifications/discord", () => ({ notifyDiscord: jest.fn() }));
jest.mock("@/lib/agencies/connections", () => ({
  getConnectionSecrets: jest.fn(),
  markConnectionBroken: jest.fn(),
}));
jest.mock("../client", () => ({
  ...jest.requireActual("../client"),
  listRecentCalls: jest.fn(),
}));
jest.mock("../leads", () => ({ handleCall: jest.fn(), STALE_SENDING_MS: 600_000 }));

import prisma from "@/lib/prisma";
import { getConnectionSecrets, markConnectionBroken } from "@/lib/agencies/connections";
import { notifyDiscord } from "@/lib/notifications/discord";
import { listRecentCalls } from "../client";
import { handleCall } from "../leads";
import { POLL_WINDOW_MS, tickCallrailLeads } from "../tick";

const db = prisma as unknown as Record<string, Record<string, jest.Mock>>;
const NOW = new Date("2026-11-10T20:00:00Z");
const recent = listRecentCalls as jest.Mock;

function row(id: string, agencyId: string, enabledAt = new Date("2026-01-01")) {
  return {
    id,
    agencyId,
    callrailAccountId: "ACC",
    callrailCompanyId: `COM-${id}`,
    callrailLeadsEnabledAt: enabledAt,
  };
}

beforeEach(() => {
  jest.clearAllMocks();
  db.callrailLead.findMany.mockResolvedValue([]);
  db.clientAccount.findMany.mockResolvedValue([]);
  (getConnectionSecrets as jest.Mock).mockResolvedValue({ apiKey: "k" });
  recent.mockResolvedValue([]);
});

it("a SENDING row older than 10 minutes becomes FAILED, not resent", async () => {
  db.callrailLead.findMany.mockResolvedValue([
    { id: "l1", clientAccount: { businessName: "Example Plumbing" } },
  ]);
  await tickCallrailLeads(NOW);
  const update = db.callrailLead.updateMany.mock.calls[0][0];
  expect(update.where).toMatchObject({ id: "l1", status: "SENDING" });
  expect(update.data.status).toBe("FAILED");
  expect(notifyDiscord).toHaveBeenCalled();
  expect(handleCall).not.toHaveBeenCalled();
});

it("only polls enabled, active, white-label clients with a company", async () => {
  await tickCallrailLeads(NOW);
  expect(db.clientAccount.findMany.mock.calls[0][0].where).toEqual({
    callrailLeadsEnabledAt: { not: null },
    callrailCompanyId: { not: null },
    callrailAccountId: { not: null },
    status: "ACTIVE",
    agency: { kind: "WHITE_LABEL" },
  });
});

it("polls back two hours, but never before leads were turned on", async () => {
  const justEnabled = new Date(NOW.getTime() - 60_000);
  db.clientAccount.findMany.mockResolvedValue([row("old", "a1"), row("new", "a1", justEnabled)]);
  await tickCallrailLeads(NOW);
  expect(recent.mock.calls[0][3]).toEqual(new Date(NOW.getTime() - POLL_WINDOW_MS));
  expect(recent.mock.calls[1][3]).toEqual(justEnabled);
});

it("runs each call through handleCall with its agency", async () => {
  db.clientAccount.findMany.mockResolvedValue([row("c", "a1")]);
  recent.mockResolvedValue([{ id: "CAL1" }]);
  await tickCallrailLeads(NOW);
  expect(handleCall).toHaveBeenCalledWith("a1", { id: "CAL1" }, NOW);
});

it("the tick continues to the next agency when one fails", async () => {
  db.clientAccount.findMany.mockResolvedValue([row("x", "a1"), row("y", "a2")]);
  (getConnectionSecrets as jest.Mock).mockRejectedValueOnce(new Error("no connection"));
  await tickCallrailLeads(NOW);
  expect(recent).toHaveBeenCalledTimes(1);
  expect(recent.mock.calls[0][2]).toBe("COM-y");
});

it("continues to the next client when one fails", async () => {
  db.clientAccount.findMany.mockResolvedValue([row("x", "a1"), row("y", "a1")]);
  recent.mockRejectedValueOnce(new Error("500"));
  await tickCallrailLeads(NOW);
  expect(recent).toHaveBeenCalledTimes(2);
});

it("marks the connection broken and alerts when CallRail rejects the key", async () => {
  const { CallrailApiError } = jest.requireActual("../client");
  db.clientAccount.findMany.mockResolvedValue([row("x", "a1"), row("y", "a1")]);
  recent.mockRejectedValue(new CallrailApiError(401, "x"));
  await tickCallrailLeads(NOW);
  expect(markConnectionBroken).toHaveBeenCalledWith("a1", "CALLRAIL", expect.any(String));
  expect(notifyDiscord).toHaveBeenCalled();
  expect(recent).toHaveBeenCalledTimes(1);
});

it("logs no caller details", async () => {
  const spy = jest.spyOn(console, "error").mockImplementation(() => {});
  db.clientAccount.findMany.mockResolvedValue([row("c", "a1")]);
  recent.mockResolvedValue([{ id: "CAL1", customerName: "Pat Smith", customerPhone: "+1555" }]);
  (handleCall as jest.Mock).mockRejectedValue(new Error("boom"));
  await tickCallrailLeads(NOW);
  expect(JSON.stringify(spy.mock.calls)).not.toContain("Pat Smith");
  spy.mockRestore();
});
