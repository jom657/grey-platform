import { tickLsaCallIntel } from "@/lib/lsa/scheduler";
import {
  processCallLeadsForCustomer,
  archivePendingCallsForCustomer,
} from "@/lib/lsa/call-intel";
import { listActiveLsaCustomerIds } from "@/lib/lsa/sync";
import prisma from "@/lib/prisma";

jest.mock("@/lib/lsa/call-intel", () => ({
  processCallLeadsForCustomer: jest.fn(),
  archivePendingCallsForCustomer: jest.fn(),
}));
jest.mock("@/lib/lsa/sync", () => ({
  ...jest.requireActual("@/lib/lsa/sync"),
  listActiveLsaCustomerIds: jest.fn(),
}));
jest.mock("@/lib/prisma", () => ({
  __esModule: true,
  default: { lsaAutomationConfig: { findMany: jest.fn() } },
}));

const mockProcess = processCallLeadsForCustomer as jest.Mock;
const mockArchive = archivePendingCallsForCustomer as jest.Mock;
const mockActive = listActiveLsaCustomerIds as jest.Mock;
const mockFindMany = (prisma as unknown as {
  lsaAutomationConfig: { findMany: jest.Mock };
}).lsaAutomationConfig.findMany;

beforeEach(() => {
  jest.clearAllMocks();
  mockArchive.mockResolvedValue({ saved: 0 });
});

it("transcribes only active clients with call analysis on", async () => {
  mockFindMany.mockResolvedValue([
    { lsaCustomerId: "active1" },
    { lsaCustomerId: "cancelled2" },
  ]);
  mockActive.mockResolvedValue(new Set(["active1"]));
  mockProcess.mockResolvedValue({ transcribed: 2 });

  const r = await tickLsaCallIntel();
  expect(mockProcess).toHaveBeenCalledTimes(1);
  expect(mockProcess).toHaveBeenCalledWith("active1");
  expect(r).toEqual({ ran: 1, transcribed: 2, archived: 0 });
});

it("archives recordings for every active client, even without any toggle", async () => {
  // active2 has no call-analysis config, so it's absent from findMany.
  mockFindMany.mockResolvedValue([{ lsaCustomerId: "active1" }]);
  mockActive.mockResolvedValue(new Set(["active1", "active2"]));
  mockProcess.mockResolvedValue({ transcribed: 0 });
  mockArchive.mockResolvedValue({ saved: 1 });

  const r = await tickLsaCallIntel();
  // Transcription only for the opted-in client…
  expect(mockProcess).toHaveBeenCalledTimes(1);
  expect(mockProcess).toHaveBeenCalledWith("active1");
  // …but archiving runs for BOTH active clients.
  expect(mockArchive).toHaveBeenCalledWith("active1");
  expect(mockArchive).toHaveBeenCalledWith("active2");
  expect(mockArchive).toHaveBeenCalledTimes(2);
  expect(r.archived).toBe(2);
});
