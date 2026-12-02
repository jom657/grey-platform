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
// Every agency's ids, Magnet's included (B3 follow-up): 333 = agency B, ready;
// 111 = Magnet, ready; 222 = an agency whose login isn't usable, not ready.
jest.mock("../clients", () => ({
  lsaDigits: (id: string) => id.replace(/\D/g, ""),
  readyLsaCustomerIds: jest.fn(async () => new Set(["333", "111"])),
}));

import prisma from "@/lib/prisma";
import { readyLsaCustomerIds } from "../clients";
import { tickLsaFollowups } from "../scheduler";

const config = prisma.lsaAutomationConfig.findUnique as jest.Mock;

beforeEach(() => {
  jest.clearAllMocks();
  config.mockResolvedValue(null);
});

it("sends no follow-up for a lead that isn't ready", async () => {
  (prisma.lsaLead.findMany as jest.Mock).mockResolvedValue([{ id: "l1", lsaCustomerId: "222" }]);
  await tickLsaFollowups();
  expect(config).not.toHaveBeenCalled();
});

it("leaves parked leads out of the batch so ready ones still get through", async () => {
  const findMany = prisma.lsaLead.findMany as jest.Mock;
  findMany
    .mockResolvedValueOnce([{ lsaCustomerId: "222" }, { lsaCustomerId: "333" }, { lsaCustomerId: "111" }])
    .mockResolvedValueOnce([]);
  await tickLsaFollowups();
  const batch = findMany.mock.calls[1][0];
  expect(batch.where.lsaCustomerId).toEqual({ notIn: ["222"] });
  expect(batch.orderBy).toEqual({ nextFollowupAt: "asc" });
});

it("handles a follow-up for a ready agency-B lead", async () => {
  (prisma.lsaLead.findMany as jest.Mock).mockResolvedValue([{ id: "l1", lsaCustomerId: "333" }]);
  await tickLsaFollowups().catch(() => {});
  expect(config).toHaveBeenCalled();
});

it("handles a ready Magnet lead like any agency's", async () => {
  (prisma.lsaLead.findMany as jest.Mock).mockResolvedValue([{ id: "l1", lsaCustomerId: "111" }]);
  await tickLsaFollowups().catch(() => {});
  expect(config).toHaveBeenCalled();
});

it("parks a Magnet lead whose login isn't usable, like any agency's", async () => {
  (readyLsaCustomerIds as jest.Mock).mockResolvedValueOnce(new Set(["333"]));
  (prisma.lsaLead.findMany as jest.Mock).mockResolvedValue([{ id: "l1", lsaCustomerId: "111" }]);
  await tickLsaFollowups();
  expect(config).not.toHaveBeenCalled();
});
