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
  whiteLabelLsaCustomerIds: jest.fn(async () => new Set(["222"])),
}));

import prisma from "@/lib/prisma";
import { tickLsaFollowups } from "../scheduler";

it("sends no follow-up for a white-label client's lead", async () => {
  (prisma.lsaLead.findMany as jest.Mock).mockResolvedValue([{ id: "l1", lsaCustomerId: "222" }]);
  await tickLsaFollowups();
  expect(prisma.lsaAutomationConfig.findUnique).not.toHaveBeenCalled();
});
