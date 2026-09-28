import { tickLsaAutoRate } from "@/lib/lsa/scheduler";
import { analyzeLeadsForCustomer, autoSubmitRatingsForCustomer } from "@/lib/lsa/auto-rate-run";
import { listActiveLsaCustomerIds } from "@/lib/lsa/sync";
import prisma from "@/lib/prisma";

jest.mock("@/lib/lsa/auto-rate-run", () => ({
  analyzeLeadsForCustomer: jest.fn(),
  autoSubmitRatingsForCustomer: jest.fn(),
}));
jest.mock("@/lib/lsa/sync", () => ({
  ...jest.requireActual("@/lib/lsa/sync"),
  listActiveLsaCustomerIds: jest.fn(),
}));
jest.mock("@/lib/prisma", () => ({
  __esModule: true,
  default: { lsaAutomationConfig: { findMany: jest.fn() } },
}));

const mockAnalyze = analyzeLeadsForCustomer as jest.Mock;
const mockAutoSubmit = autoSubmitRatingsForCustomer as jest.Mock;
const mockActive = listActiveLsaCustomerIds as jest.Mock;
const mockFindMany = (prisma as unknown as {
  lsaAutomationConfig: { findMany: jest.Mock };
}).lsaAutomationConfig.findMany;

beforeEach(() => jest.clearAllMocks());

it("analyzes only enabled + active clients with message analysis on", async () => {
  mockFindMany.mockResolvedValue([
    { lsaCustomerId: "active1", autoRateAutoSubmit: false },
    { lsaCustomerId: "cancelled2", autoRateAutoSubmit: false },
  ]);
  mockActive.mockResolvedValue(new Set(["active1"]));
  mockAnalyze.mockResolvedValue({ proposed: 3 });

  const r = await tickLsaAutoRate();
  expect(mockAnalyze).toHaveBeenCalledTimes(1);
  expect(mockAnalyze).toHaveBeenCalledWith("active1");
  expect(mockAutoSubmit).not.toHaveBeenCalled();
  expect(r).toEqual({ ran: 1, proposed: 3, submitted: 0 });
});

it("auto-submits when the client has autoRateAutoSubmit on", async () => {
  mockFindMany.mockResolvedValue([{ lsaCustomerId: "active1", autoRateAutoSubmit: true }]);
  mockActive.mockResolvedValue(new Set(["active1"]));
  mockAnalyze.mockResolvedValue({ proposed: 2 });
  mockAutoSubmit.mockResolvedValue({ submitted: 2, failed: 0 });

  const r = await tickLsaAutoRate();
  expect(mockAutoSubmit).toHaveBeenCalledWith("active1");
  expect(r).toEqual({ ran: 1, proposed: 2, submitted: 2 });
});
