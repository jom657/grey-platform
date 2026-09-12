import { tickLsaCallIntel } from "@/lib/lsa/scheduler";
import { processCallLeadsForCustomer } from "@/lib/lsa/call-intel";
import { listActiveLsaCustomerIds } from "@/lib/lsa/sync";
import prisma from "@/lib/prisma";

jest.mock("@/lib/lsa/call-intel", () => ({ processCallLeadsForCustomer: jest.fn() }));
jest.mock("@/lib/lsa/sync", () => ({
  ...jest.requireActual("@/lib/lsa/sync"),
  listActiveLsaCustomerIds: jest.fn(),
}));
jest.mock("@/lib/prisma", () => ({
  __esModule: true,
  default: { lsaAutomationConfig: { findMany: jest.fn() } },
}));

const mockProcess = processCallLeadsForCustomer as jest.Mock;
const mockActive = listActiveLsaCustomerIds as jest.Mock;
const mockFindMany = (prisma as unknown as {
  lsaAutomationConfig: { findMany: jest.Mock };
}).lsaAutomationConfig.findMany;

beforeEach(() => jest.clearAllMocks());

it("processes only active clients with call analysis on", async () => {
  mockFindMany.mockResolvedValue([
    { lsaCustomerId: "active1" },
    { lsaCustomerId: "cancelled2" },
  ]);
  mockActive.mockResolvedValue(new Set(["active1"]));
  mockProcess.mockResolvedValue({ transcribed: 2 });

  const r = await tickLsaCallIntel();
  expect(mockProcess).toHaveBeenCalledTimes(1);
  expect(mockProcess).toHaveBeenCalledWith("active1");
  expect(r).toEqual({ ran: 1, transcribed: 2 });
});
