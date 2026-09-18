import { tickLsaAutoRate } from "@/lib/lsa/scheduler";
import { analyzeLeadsForCustomer } from "@/lib/lsa/auto-rate-run";
import { listActiveLsaCustomerIds } from "@/lib/lsa/sync";
import prisma from "@/lib/prisma";

jest.mock("@/lib/lsa/auto-rate-run", () => ({ analyzeLeadsForCustomer: jest.fn() }));
jest.mock("@/lib/lsa/sync", () => ({
  ...jest.requireActual("@/lib/lsa/sync"),
  listActiveLsaCustomerIds: jest.fn(),
}));
jest.mock("@/lib/prisma", () => ({
  __esModule: true,
  default: { lsaAutomationConfig: { findMany: jest.fn() } },
}));

const mockAnalyze = analyzeLeadsForCustomer as jest.Mock;
const mockActive = listActiveLsaCustomerIds as jest.Mock;
const mockFindMany = (prisma as unknown as {
  lsaAutomationConfig: { findMany: jest.Mock };
}).lsaAutomationConfig.findMany;

beforeEach(() => jest.clearAllMocks());

it("analyzes only enabled + active clients with message analysis on", async () => {
  mockFindMany.mockResolvedValue([
    { lsaCustomerId: "active1" },
    { lsaCustomerId: "cancelled2" },
  ]);
  mockActive.mockResolvedValue(new Set(["active1"]));
  mockAnalyze.mockResolvedValue({ proposed: 3 });

  const r = await tickLsaAutoRate();
  expect(mockAnalyze).toHaveBeenCalledTimes(1);
  expect(mockAnalyze).toHaveBeenCalledWith("active1");
  expect(r).toEqual({ ran: 1, proposed: 3 });
});
