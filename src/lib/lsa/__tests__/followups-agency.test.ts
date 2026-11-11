/**
 * @jest-environment node
 */
jest.mock("@/lib/prisma", () => ({
  __esModule: true,
  default: {
    lsaLead: { findMany: jest.fn() },
    lsaAutomationConfig: { findUnique: jest.fn() },
  },
}));
jest.mock("../ads-api", () => ({
  ...jest.requireActual("../ads-api"),
  isAdsReplyConfigured: () => true,
  appendLeadConversation: jest.fn(),
}));
jest.mock("../sync", () => ({
  syncClientLeads: jest.fn(),
  needsFirstReply: jest.fn(),
  listActiveLsaCustomerIds: jest.fn(),
}));
jest.mock("@/lib/agencies/recipients", () => ({
  whiteLabelLsaCustomerIds: jest.fn(async () => new Set(["222", "333"])),
}));
jest.mock("../clients", () => ({
  lsaDigits: (id: string) => id.replace(/\D/g, ""),
  readyWhiteLabelLsaIds: jest.fn(async () => new Set(["333"])),
}));

import prisma from "@/lib/prisma";
import { tickLsaFollowups } from "../scheduler";

const config = prisma.lsaAutomationConfig.findUnique as jest.Mock;

beforeEach(() => {
  jest.clearAllMocks();
  config.mockResolvedValue(null);
});

it("sends no follow-up for a white-label lead that isn't ready", async () => {
  (prisma.lsaLead.findMany as jest.Mock).mockResolvedValue([{ id: "l1", lsaCustomerId: "222" }]);
  await tickLsaFollowups();
  expect(config).not.toHaveBeenCalled();
});

it("leaves parked white-label leads out of the batch so house leads still get through", async () => {
  const findMany = prisma.lsaLead.findMany as jest.Mock;
  findMany
    .mockResolvedValueOnce([{ lsaCustomerId: "222" }, { lsaCustomerId: "333" }, { lsaCustomerId: "111" }])
    .mockResolvedValueOnce([]);
  await tickLsaFollowups();
  const batch = findMany.mock.calls[1][0];
  expect(batch.where.lsaCustomerId).toEqual({ notIn: ["222"] });
  expect(batch.orderBy).toEqual({ nextFollowupAt: "asc" });
});

it("handles a follow-up for a ready white-label lead", async () => {
  (prisma.lsaLead.findMany as jest.Mock).mockResolvedValue([{ id: "l1", lsaCustomerId: "333" }]);
  await tickLsaFollowups().catch(() => {});
  expect(config).toHaveBeenCalled();
});

it("handles a house lead as before", async () => {
  (prisma.lsaLead.findMany as jest.Mock).mockResolvedValue([{ id: "l1", lsaCustomerId: "111" }]);
  await tickLsaFollowups().catch(() => {});
  expect(config).toHaveBeenCalled();
});
